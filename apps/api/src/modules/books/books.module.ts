import {
  Controller,
  ForbiddenException,
  Get,
  HttpException,
  HttpStatus,
  Injectable,
  Ip,
  Module,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { BookAccessType, BookStatus, FileStatus } from '@prisma/client';
import { IsIn, IsOptional } from 'class-validator';
import { CacheService } from '../../common/cache/cache.service';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AppConfigService } from '../../config/config.module';
import { StorageService } from '../files/storage.service';
import { LoansModule, LoansService } from '../loans/loans.module';
import { SearchCatalogQueryDto, SearchModule, SearchService } from '../search/search.module';

export class ReadUrlQueryDto {
  @ApiPropertyOptional({ enum: ['inline', 'attachment'], default: 'inline' })
  @IsOptional()
  @IsIn(['inline', 'attachment'])
  disposition?: 'inline' | 'attachment' = 'inline';
}

@Injectable()
export class BooksRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findPublishedById(id: string) {
    return this.prisma.book.findFirst({
      where: {
        id,
        deletedAt: null,
        status: BookStatus.published,
      },
      include: {
        authors: {
          include: { author: true },
          orderBy: { position: 'asc' },
        },
        categories: {
          include: { category: true },
        },
        _count: {
          select: {
            loans: {
              where: {
                returnedAt: null,
                dueAt: { gt: new Date() },
              },
            },
          },
        },
      },
    });
  }

  async logReadAccess(userId: string, bookId: string): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.readAccessLog.create({
        data: { userId, bookId },
      }),
      this.prisma.book.update({
        where: { id: bookId },
        data: { readCount: { increment: 1 } },
      }),
    ]);
  }
}

@Injectable()
export class BooksService {
  constructor(
    private readonly booksRepo: BooksRepository,
    private readonly searchService: SearchService,
    private readonly storage: StorageService,
    private readonly loansService: LoansService,
    private readonly cache: CacheService,
    private readonly config: AppConfigService,
  ) {}

  async listPublicBooks(query: SearchCatalogQueryDto, ip: string) {
    return this.searchService.search(query, ip);
  }

  async getPublicBookById(id: string) {
    const book = await this.booksRepo.findPublishedById(id);
    if (!book) {
      throw new NotFoundException({
        code: 'BOOK_NOT_FOUND',
        message: 'Book not found',
      });
    }

    const isBorrow = book.accessType === BookAccessType.borrow && this.config.env.LENDING_ENABLED;
    const copiesAvailable = isBorrow
      ? Math.max(0, book.copiesTotal - book._count.loans)
      : null;

    // Never expose fileKey, coverKey, fileChecksum, or bucket names in any API response
    return {
      id: book.id,
      title: book.title,
      subtitle: book.subtitle,
      description: book.description,
      isbn: book.isbn,
      publisher: book.publisher,
      publishedYear: book.publishedYear,
      language: book.language,
      pageCount: book.pageCount,
      format: book.format,
      accessType: book.accessType,
      available: isBorrow ? (copiesAvailable ?? 0) > 0 : true,
      ...(isBorrow ? { copiesAvailable, copiesTotal: book.copiesTotal } : {}),
      coverUrls: this.storage.buildCoverUrls(book.coverKey),
      avgRating: Number(book.avgRating.toFixed(2)),
      ratingCount: book.ratingCount,
      authors: book.authors.map((ba) => ({
        id: ba.author.id,
        name: ba.author.name,
        bio: ba.author.bio,
      })),
      categories: book.categories.map((bc) => ({
        id: bc.category.id,
        name: bc.category.name,
        slug: bc.category.slug,
      })),
      createdAt: book.createdAt.toISOString(),
    };
  }

  async getSignedReadUrl(params: {
    userId: string;
    bookId: string;
    disposition: 'inline' | 'attachment';
  }) {
    const rlCount = await this.cache.incrWithTtl(`rl:readurl:${params.userId}`, 60);
    if (rlCount > 30) {
      throw new HttpException(
        { code: 'RATE_LIMITED', message: 'Too many read URL requests; please wait a moment.' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const book = await this.booksRepo.findPublishedById(params.bookId);
    if (!book || book.fileStatus !== FileStatus.ready || !book.fileKey) {
      throw new NotFoundException({
        code: 'BOOK_NOT_AVAILABLE',
        message: 'Book is not available for reading',
      });
    }

    if (params.disposition === 'attachment' && book.accessType !== BookAccessType.download) {
      throw new ForbiddenException({
        code: 'DOWNLOAD_NOT_ALLOWED',
        message: 'This book can only be read in the browser and is not available for download',
      });
    }

    if (book.accessType === BookAccessType.borrow && this.config.env.LENDING_ENABLED) {
      const hasLoan = await this.loansService.hasActiveLoan(params.userId, book.id);
      if (!hasLoan) {
        throw new ForbiddenException({
          code: 'ACTIVE_LOAN_REQUIRED',
          message: 'An active non-expired loan is required to read this book',
        });
      }
    }

    const signed = await this.storage.createSignedReadUrl({
      fileKey: book.fileKey,
      disposition: params.disposition,
      downloadFilename: `${book.title}.${book.format}`,
    });

    await this.booksRepo.logReadAccess(params.userId, book.id);

    // Response strictly excludes storage key and bucket name per book-files-storage skill
    return {
      url: signed.url,
      expiresAt: signed.expiresAt,
      format: book.format,
      disposition: params.disposition,
    };
  }
}

@ApiTags('books')
@Controller('books')
export class BooksController {
  constructor(private readonly booksService: BooksService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'List published catalog books with cursor pagination' })
  async list(@Query() query: SearchCatalogQueryDto, @Ip() ip: string) {
    return this.booksService.listPublicBooks(query, ip || 'unknown');
  }

  @Public()
  @Get(':id')
  @ApiOperation({ summary: 'Get public book details' })
  async getOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.booksService.getPublicBookById(id);
  }

  @Get(':id/read-url')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Generate a short-lived signed read/download URL for a published book' })
  async getReadUrl(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ReadUrlQueryDto,
  ) {
    return this.booksService.getSignedReadUrl({
      userId: user.sub,
      bookId: id,
      disposition: query.disposition ?? 'inline',
    });
  }
}

@Module({
  imports: [SearchModule, LoansModule],
  controllers: [BooksController],
  providers: [BooksRepository, BooksService],
  exports: [BooksService],
})
export class BooksModule {}
