import {
  BadRequestException,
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
  Patch,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { BookStatus } from '@prisma/client';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { PrismaService } from '../../common/prisma/prisma.service';

const MAX_BOOKMARKS_PER_BOOK = 2000;

export class CreateBookmarkDto {
  @ApiProperty({ example: 'page:12' })
  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  location: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  label?: string;
}

export class UpdateBookmarkDto {
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  label?: string;
}

@Injectable()
export class BookmarksRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findPublishedBook(bookId: string) {
    return this.prisma.book.findFirst({
      where: { id: bookId, deletedAt: null, status: BookStatus.published },
    });
  }

  async countForUserAndBook(userId: string, bookId: string): Promise<number> {
    return this.prisma.bookmark.count({ where: { userId, bookId } });
  }

  async findAllForUserAndBook(userId: string, bookId: string) {
    return this.prisma.bookmark.findMany({
      where: { userId, bookId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOwnedById(userId: string, bookId: string, bookmarkId: string) {
    // Filter strictly by userId + bookId + id so another user's bookmark yields null -> 404
    return this.prisma.bookmark.findFirst({
      where: { id: bookmarkId, userId, bookId },
    });
  }

  async create(data: { userId: string; bookId: string; location: string; label?: string }) {
    return this.prisma.bookmark.create({
      data: {
        userId: data.userId,
        bookId: data.bookId,
        location: data.location,
        label: data.label?.trim() || null,
      },
    });
  }

  async updateLabel(bookmarkId: string, label?: string) {
    return this.prisma.bookmark.update({
      where: { id: bookmarkId },
      data: { label: label?.trim() || null },
    });
  }

  async deleteById(bookmarkId: string): Promise<void> {
    await this.prisma.bookmark.delete({ where: { id: bookmarkId } });
  }
}

@Injectable()
export class BookmarksService {
  constructor(private readonly bookmarksRepo: BookmarksRepository) {}

  private formatBookmark(b: {
    id: string;
    bookId: string;
    location: string;
    label: string | null;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      id: b.id,
      bookId: b.bookId,
      location: b.location,
      label: b.label,
      createdAt: b.createdAt.toISOString(),
      updatedAt: b.updatedAt.toISOString(),
    };
  }

  async list(userId: string, bookId: string) {
    const rows = await this.bookmarksRepo.findAllForUserAndBook(userId, bookId);
    return { data: rows.map((r) => this.formatBookmark(r)) };
  }

  async create(userId: string, bookId: string, dto: CreateBookmarkDto) {
    const book = await this.bookmarksRepo.findPublishedBook(bookId);
    if (!book) {
      throw new NotFoundException({ code: 'BOOK_NOT_FOUND', message: 'Book not found' });
    }

    const count = await this.bookmarksRepo.countForUserAndBook(userId, bookId);
    if (count >= MAX_BOOKMARKS_PER_BOOK) {
      throw new BadRequestException({
        code: 'BOOKMARK_LIMIT_REACHED',
        message: `Maximum of ${MAX_BOOKMARKS_PER_BOOK} bookmarks reached for this book`,
      });
    }

    const created = await this.bookmarksRepo.create({
      userId,
      bookId,
      location: dto.location,
      label: dto.label,
    });
    return this.formatBookmark(created);
  }

  async update(
    userId: string,
    bookId: string,
    bookmarkId: string,
    dto: UpdateBookmarkDto,
  ) {
    const owned = await this.bookmarksRepo.findOwnedById(userId, bookId, bookmarkId);
    if (!owned) {
      throw new NotFoundException({ code: 'BOOKMARK_NOT_FOUND', message: 'Bookmark not found' });
    }
    const updated = await this.bookmarksRepo.updateLabel(owned.id, dto.label);
    return this.formatBookmark(updated);
  }

  async remove(userId: string, bookId: string, bookmarkId: string): Promise<void> {
    const owned = await this.bookmarksRepo.findOwnedById(userId, bookId, bookmarkId);
    if (!owned) {
      throw new NotFoundException({ code: 'BOOKMARK_NOT_FOUND', message: 'Bookmark not found' });
    }
    await this.bookmarksRepo.deleteById(owned.id);
  }
}

@ApiTags('bookmarks')
@ApiBearerAuth()
@Controller('books/:bookId/bookmarks')
export class BookmarksController {
  constructor(private readonly bookmarksService: BookmarksService) {}

  @Get()
  @ApiOperation({ summary: 'List current member bookmarks for a book' })
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookId', ParseUUIDPipe) bookId: string,
  ) {
    return this.bookmarksService.list(user.sub, bookId);
  }

  @Post()
  @ApiOperation({ summary: 'Create a bookmark for a book' })
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookId', ParseUUIDPipe) bookId: string,
    @Body() dto: CreateBookmarkDto,
  ) {
    return this.bookmarksService.create(user.sub, bookId, dto);
  }

  @Patch(':bookmarkId')
  @ApiOperation({ summary: 'Update a bookmark label' })
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookId', ParseUUIDPipe) bookId: string,
    @Param('bookmarkId', ParseUUIDPipe) bookmarkId: string,
    @Body() dto: UpdateBookmarkDto,
  ) {
    return this.bookmarksService.update(user.sub, bookId, bookmarkId, dto);
  }

  @Delete(':bookmarkId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a bookmark' })
  async remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookId', ParseUUIDPipe) bookId: string,
    @Param('bookmarkId', ParseUUIDPipe) bookmarkId: string,
  ) {
    await this.bookmarksService.remove(user.sub, bookId, bookmarkId);
  }
}

@Module({
  controllers: [BookmarksController],
  providers: [BookmarksRepository, BookmarksService],
})
export class BookmarksModule {}
