import {
  Body,
  Controller,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Put,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { BookStatus } from '@prisma/client';
import { IsDateString, IsNumber, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { PrismaService } from '../../common/prisma/prisma.service';
import { StorageService } from '../files/storage.service';
import { ShelfModule, ShelfService } from '../shelf/shelf.module';

const MAX_FUTURE_SKEW_MS = 3 * 60 * 1000; // Clamp timestamps > 3 minutes in the future to server time

export class UpsertProgressDto {
  @ApiProperty({ description: 'Opaque EPUB CFI or PDF page string', example: 'epubcfi(/6/4!/4/2)' })
  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  location: string;

  @ApiProperty({ minimum: 0, maximum: 100, example: 42.5 })
  @IsNumber()
  @Min(0)
  @Max(100)
  percent: number;

  @ApiProperty({ example: '2026-12-01T22:00:00.000Z' })
  @IsDateString()
  clientUpdatedAt: string;
}

@Injectable()
export class ProgressRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findPublishedBook(bookId: string) {
    return this.prisma.book.findFirst({
      where: { id: bookId, deletedAt: null, status: BookStatus.published },
    });
  }

  async findByUserAndBook(userId: string, bookId: string) {
    return this.prisma.readingProgress.findUnique({
      where: { userId_bookId: { userId, bookId } },
    });
  }

  async upsertIfNewer(params: {
    userId: string;
    bookId: string;
    location: string;
    percent: number;
    clampedClientUpdatedAt: Date;
  }) {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.readingProgress.findUnique({
        where: { userId_bookId: { userId: params.userId, bookId: params.bookId } },
      });

      // Conflict rule: newest clientUpdatedAt wins; older timestamps do not overwrite newer ones
      if (
        existing &&
        params.clampedClientUpdatedAt.getTime() < existing.clientUpdatedAt.getTime()
      ) {
        return { record: existing, applied: false };
      }

      const saved = await tx.readingProgress.upsert({
        where: { userId_bookId: { userId: params.userId, bookId: params.bookId } },
        update: {
          location: params.location,
          percent: params.percent,
          clientUpdatedAt: params.clampedClientUpdatedAt,
        },
        create: {
          userId: params.userId,
          bookId: params.bookId,
          location: params.location,
          percent: params.percent,
          clientUpdatedAt: params.clampedClientUpdatedAt,
        },
      });

      return { record: saved, applied: true };
    });
  }

  async findContinueReading(userId: string) {
    // Returns the 10 most recently updated in-progress books joined to published, non-deleted books ONLY
    return this.prisma.readingProgress.findMany({
      where: {
        userId,
        percent: { gt: 0, lt: 98 },
        book: {
          deletedAt: null,
          status: BookStatus.published,
        },
      },
      orderBy: { updatedAt: 'desc' },
      take: 10,
      include: {
        book: {
          include: {
            authors: { include: { author: true }, orderBy: { position: 'asc' } },
          },
        },
      },
    });
  }
}

@Injectable()
export class ProgressService {
  constructor(
    private readonly progressRepo: ProgressRepository,
    private readonly shelfService: ShelfService,
    private readonly storage: StorageService,
  ) {}

  async syncProgress(userId: string, bookId: string, dto: UpsertProgressDto) {
    const book = await this.progressRepo.findPublishedBook(bookId);
    if (!book) {
      throw new NotFoundException({ code: 'BOOK_NOT_FOUND', message: 'Book not found' });
    }

    const now = Date.now();
    const rawTime = new Date(dto.clientUpdatedAt).getTime();
    const clampedTime = rawTime > now + MAX_FUTURE_SKEW_MS ? now : rawTime;
    const clampedDate = new Date(clampedTime);

    const { record, applied } = await this.progressRepo.upsertIfNewer({
      userId,
      bookId,
      location: dto.location,
      percent: dto.percent,
      clampedClientUpdatedAt: clampedDate,
    });

    if (applied) {
      await this.shelfService.syncStatusFromProgress(userId, bookId, dto.percent);
    }

    return {
      bookId: record.bookId,
      location: record.location,
      percent: record.percent,
      clientUpdatedAt: record.clientUpdatedAt.toISOString(),
      updatedAt: record.updatedAt.toISOString(),
      applied,
    };
  }

  async getBookProgress(userId: string, bookId: string) {
    const record = await this.progressRepo.findByUserAndBook(userId, bookId);
    if (!record) {
      throw new NotFoundException({
        code: 'PROGRESS_NOT_FOUND',
        message: 'No reading progress recorded for this book',
      });
    }
    return {
      bookId: record.bookId,
      location: record.location,
      percent: record.percent,
      clientUpdatedAt: record.clientUpdatedAt.toISOString(),
      updatedAt: record.updatedAt.toISOString(),
    };
  }

  async getContinueReading(userId: string) {
    const rows = await this.progressRepo.findContinueReading(userId);
    return {
      data: rows.map((row) => ({
        bookId: row.bookId,
        location: row.location,
        percent: row.percent,
        updatedAt: row.updatedAt.toISOString(),
        book: {
          id: row.book.id,
          title: row.book.title,
          subtitle: row.book.subtitle,
          format: row.book.format,
          coverUrls: this.storage.buildCoverUrls(row.book.coverKey),
          authors: row.book.authors.map((ba) => ({
            id: ba.author.id,
            name: ba.author.name,
          })),
        },
      })),
    };
  }
}

@ApiTags('progress')
@ApiBearerAuth()
@Controller()
export class ProgressController {
  constructor(private readonly progressService: ProgressService) {}

  @Put('books/:id/progress')
  @ApiOperation({ summary: 'Idempotent upsert of reading position with timestamp conflict resolution' })
  async putProgress(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) bookId: string,
    @Body() dto: UpsertProgressDto,
  ) {
    return this.progressService.syncProgress(user.sub, bookId, dto);
  }

  @Get('books/:id/progress')
  @ApiOperation({ summary: 'Get current member reading position for a book' })
  async getProgress(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) bookId: string,
  ) {
    return this.progressService.getBookProgress(user.sub, bookId);
  }

  @Get('me/continue-reading')
  @ApiOperation({ summary: 'Get top 10 most recently read in-progress available books' })
  async getContinueReading(@CurrentUser() user: AuthenticatedUser) {
    return this.progressService.getContinueReading(user.sub);
  }
}

@Module({
  imports: [ShelfModule],
  controllers: [ProgressController],
  providers: [ProgressRepository, ProgressService],
  exports: [ProgressService],
})
export class ProgressModule {}
