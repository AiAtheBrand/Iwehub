import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Injectable,
  Module,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { BookStatus, Prisma, ShelfStatus } from '@prisma/client';
import { IsEnum, IsOptional } from 'class-validator';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { CursorPaginationDto, decodeCursor, encodeCursor } from '../../common/dto/pagination.dto';
import { PrismaService } from '../../common/prisma/prisma.service';
import { StorageService } from '../files/storage.service';

export class ListShelfQueryDto extends CursorPaginationDto {
  @ApiPropertyOptional({ enum: ShelfStatus })
  @IsOptional()
  @IsEnum(ShelfStatus)
  status?: ShelfStatus;
}

export class UpsertShelfItemDto {
  @ApiProperty({ enum: ShelfStatus })
  @IsEnum(ShelfStatus)
  status: ShelfStatus;
}

@Injectable()
export class ShelfRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findPublishedBook(bookId: string) {
    return this.prisma.book.findFirst({
      where: {
        id: bookId,
        deletedAt: null,
        status: BookStatus.published,
      },
    });
  }

  async findShelfItem(userId: string, bookId: string) {
    return this.prisma.shelfItem.findUnique({
      where: { userId_bookId: { userId, bookId } },
    });
  }

  async upsert(userId: string, bookId: string, status: ShelfStatus) {
    return this.prisma.shelfItem.upsert({
      where: { userId_bookId: { userId, bookId } },
      update: { status },
      create: { userId, bookId, status },
      include: {
        book: {
          include: {
            authors: { include: { author: true }, orderBy: { position: 'asc' } },
          },
        },
      },
    });
  }

  async delete(userId: string, bookId: string): Promise<boolean> {
    const existing = await this.prisma.shelfItem.findUnique({
      where: { userId_bookId: { userId, bookId } },
    });
    if (!existing) return false;
    await this.prisma.shelfItem.delete({
      where: { id: existing.id },
    });
    return true;
  }

  async listForUser(params: {
    userId: string;
    status?: ShelfStatus;
    limit: number;
    cursorUpdatedAt?: Date;
    cursorId?: string;
  }) {
    const where: Prisma.ShelfItemWhereInput = {
      userId: params.userId,
      ...(params.status ? { status: params.status } : {}),
    };

    if (params.cursorUpdatedAt && params.cursorId) {
      where.AND = [
        {
          OR: [
            { updatedAt: { lt: params.cursorUpdatedAt } },
            { updatedAt: params.cursorUpdatedAt, id: { lt: params.cursorId } },
          ],
        },
      ];
    }

    return this.prisma.shelfItem.findMany({
      where,
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: params.limit + 1,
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
export class ShelfService {
  constructor(
    private readonly shelfRepo: ShelfRepository,
    private readonly storage: StorageService,
  ) {}

  private formatShelfItem(row: Awaited<ReturnType<ShelfRepository['upsert']>>) {
    const isBookAvailable =
      row.book.deletedAt === null && row.book.status === BookStatus.published;

    return {
      id: row.id,
      bookId: row.bookId,
      status: row.status,
      addedAt: row.addedAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      available: isBookAvailable,
      unavailableMessage: isBookAvailable ? null : 'This book is no longer available',
      book: {
        id: row.book.id,
        title: row.book.title,
        subtitle: row.book.subtitle,
        format: row.book.format,
        coverUrls: isBookAvailable ? this.storage.buildCoverUrls(row.book.coverKey) : null,
        authors: row.book.authors.map((ba) => ({
          id: ba.author.id,
          name: ba.author.name,
        })),
      },
    };
  }

  async listMyShelf(userId: string, query: ListShelfQueryDto) {
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);
    const decoded = decodeCursor<{ updatedAt: string; id: string }>(query.cursor);

    const rows = await this.shelfRepo.listForUser({
      userId,
      status: query.status,
      limit,
      cursorUpdatedAt: decoded?.updatedAt ? new Date(decoded.updatedAt) : undefined,
      cursorId: decoded?.id,
    });

    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const last = items[items.length - 1];

    return {
      data: items.map((r) => this.formatShelfItem(r)),
      meta: {
        nextCursor:
          hasMore && last
            ? encodeCursor({ updatedAt: last.updatedAt.toISOString(), id: last.id })
            : null,
      },
    };
  }

  async putOnShelf(userId: string, bookId: string, dto: UpsertShelfItemDto) {
    const existingItem = await this.shelfRepo.findShelfItem(userId, bookId);
    if (!existingItem) {
      const publishedBook = await this.shelfRepo.findPublishedBook(bookId);
      if (!publishedBook) {
        throw new NotFoundException({ code: 'BOOK_NOT_FOUND', message: 'Book not found' });
      }
    }

    const saved = await this.shelfRepo.upsert(userId, bookId, dto.status);
    return this.formatShelfItem(saved);
  }

  async removeFromShelf(userId: string, bookId: string): Promise<void> {
    const removed = await this.shelfRepo.delete(userId, bookId);
    if (!removed) {
      throw new NotFoundException({
        code: 'SHELF_ITEM_NOT_FOUND',
        message: 'Book is not on your shelf',
      });
    }
  }

  /**
   * Cross-module helper called by ProgressService:
   * - Reaching percent >= 98 marks the shelf item `finished`
   * - Starting/reading sets it to `reading`
   */
  async syncStatusFromProgress(userId: string, bookId: string, percent: number): Promise<void> {
    if (percent >= 98) {
      await this.shelfRepo.upsert(userId, bookId, ShelfStatus.finished);
      return;
    }

    if (percent > 0) {
      const existing = await this.shelfRepo.findShelfItem(userId, bookId);
      if (!existing || existing.status === ShelfStatus.saved) {
        await this.shelfRepo.upsert(userId, bookId, ShelfStatus.reading);
      }
    }
  }
}

@ApiTags('shelf')
@ApiBearerAuth()
@Controller('me/shelf')
export class ShelfController {
  constructor(private readonly shelfService: ShelfService) {}

  @Get()
  @ApiOperation({ summary: 'List personal shelf items filtered by reading status' })
  async list(@CurrentUser() user: AuthenticatedUser, @Query() query: ListShelfQueryDto) {
    return this.shelfService.listMyShelf(user.sub, query);
  }

  @Put(':bookId')
  @ApiOperation({ summary: 'Add or update a book status on personal shelf' })
  async upsert(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookId', ParseUUIDPipe) bookId: string,
    @Body() dto: UpsertShelfItemDto,
  ) {
    return this.shelfService.putOnShelf(user.sub, bookId, dto);
  }

  @Delete(':bookId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Remove a book from personal shelf' })
  async remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookId', ParseUUIDPipe) bookId: string,
  ) {
    await this.shelfService.removeFromShelf(user.sub, bookId);
  }
}

@Module({
  controllers: [ShelfController],
  providers: [ShelfRepository, ShelfService],
  exports: [ShelfService],
})
export class ShelfModule {}
