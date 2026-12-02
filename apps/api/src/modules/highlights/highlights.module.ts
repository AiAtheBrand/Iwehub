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
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { PrismaService } from '../../common/prisma/prisma.service';

const MAX_HIGHLIGHTS_PER_BOOK = 2000;
const ALLOWED_COLORS = ['yellow', 'green', 'blue', 'pink', 'purple'] as const;

export class CreateHighlightDto {
  @ApiProperty({ example: 'epubcfi(/6/4!/4/2,/1:0,/1:42)' })
  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  locationRange: string;

  @ApiProperty({ maxLength: 5000 })
  @IsString()
  @MinLength(1)
  @MaxLength(5000)
  text: string;

  @ApiPropertyOptional({ maxLength: 5000 })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  note?: string;

  @ApiProperty({ enum: ALLOWED_COLORS, default: 'yellow' })
  @IsIn(ALLOWED_COLORS)
  color: string;
}

export class UpdateHighlightDto {
  @ApiPropertyOptional({ maxLength: 5000 })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  note?: string;

  @ApiPropertyOptional({ enum: ALLOWED_COLORS })
  @IsOptional()
  @IsIn(ALLOWED_COLORS)
  color?: string;
}

@Injectable()
export class HighlightsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findPublishedBook(bookId: string) {
    return this.prisma.book.findFirst({
      where: { id: bookId, deletedAt: null, status: BookStatus.published },
    });
  }

  async countForUserAndBook(userId: string, bookId: string): Promise<number> {
    return this.prisma.highlight.count({ where: { userId, bookId } });
  }

  async findAllForUserAndBook(userId: string, bookId: string) {
    return this.prisma.highlight.findMany({
      where: { userId, bookId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOwnedById(userId: string, bookId: string, highlightId: string) {
    return this.prisma.highlight.findFirst({
      where: { id: highlightId, userId, bookId },
    });
  }

  async create(data: {
    userId: string;
    bookId: string;
    locationRange: string;
    text: string;
    note?: string;
    color: string;
  }) {
    return this.prisma.highlight.create({
      data: {
        userId: data.userId,
        bookId: data.bookId,
        locationRange: data.locationRange,
        text: data.text,
        note: data.note?.trim() || null,
        color: data.color,
      },
    });
  }

  async update(highlightId: string, data: { note?: string; color?: string }) {
    return this.prisma.highlight.update({
      where: { id: highlightId },
      data: {
        ...(data.note !== undefined ? { note: data.note.trim() || null } : {}),
        ...(data.color !== undefined ? { color: data.color } : {}),
      },
    });
  }

  async deleteById(highlightId: string): Promise<void> {
    await this.prisma.highlight.delete({ where: { id: highlightId } });
  }
}

@Injectable()
export class HighlightsService {
  constructor(private readonly highlightsRepo: HighlightsRepository) {}

  private formatHighlight(h: {
    id: string;
    bookId: string;
    locationRange: string;
    text: string;
    note: string | null;
    color: string;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      id: h.id,
      bookId: h.bookId,
      locationRange: h.locationRange,
      text: h.text,
      note: h.note,
      color: h.color,
      createdAt: h.createdAt.toISOString(),
      updatedAt: h.updatedAt.toISOString(),
    };
  }

  async list(userId: string, bookId: string) {
    const rows = await this.highlightsRepo.findAllForUserAndBook(userId, bookId);
    return { data: rows.map((r) => this.formatHighlight(r)) };
  }

  async create(userId: string, bookId: string, dto: CreateHighlightDto) {
    const book = await this.highlightsRepo.findPublishedBook(bookId);
    if (!book) {
      throw new NotFoundException({ code: 'BOOK_NOT_FOUND', message: 'Book not found' });
    }

    const count = await this.highlightsRepo.countForUserAndBook(userId, bookId);
    if (count >= MAX_HIGHLIGHTS_PER_BOOK) {
      throw new BadRequestException({
        code: 'HIGHLIGHT_LIMIT_REACHED',
        message: `Maximum of ${MAX_HIGHLIGHTS_PER_BOOK} highlights reached for this book`,
      });
    }

    const created = await this.highlightsRepo.create({
      userId,
      bookId,
      locationRange: dto.locationRange,
      text: dto.text,
      note: dto.note,
      color: dto.color,
    });
    return this.formatHighlight(created);
  }

  async update(
    userId: string,
    bookId: string,
    highlightId: string,
    dto: UpdateHighlightDto,
  ) {
    const owned = await this.highlightsRepo.findOwnedById(userId, bookId, highlightId);
    if (!owned) {
      throw new NotFoundException({ code: 'HIGHLIGHT_NOT_FOUND', message: 'Highlight not found' });
    }
    const updated = await this.highlightsRepo.update(owned.id, dto);
    return this.formatHighlight(updated);
  }

  async remove(userId: string, bookId: string, highlightId: string): Promise<void> {
    const owned = await this.highlightsRepo.findOwnedById(userId, bookId, highlightId);
    if (!owned) {
      throw new NotFoundException({ code: 'HIGHLIGHT_NOT_FOUND', message: 'Highlight not found' });
    }
    await this.highlightsRepo.deleteById(owned.id);
  }
}

@ApiTags('highlights')
@ApiBearerAuth()
@Controller('books/:bookId/highlights')
export class HighlightsController {
  constructor(private readonly highlightsService: HighlightsService) {}

  @Get()
  @ApiOperation({ summary: 'List current member highlights and notes for a book' })
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookId', ParseUUIDPipe) bookId: string,
  ) {
    return this.highlightsService.list(user.sub, bookId);
  }

  @Post()
  @ApiOperation({ summary: 'Create a highlight and optional note for a book' })
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookId', ParseUUIDPipe) bookId: string,
    @Body() dto: CreateHighlightDto,
  ) {
    return this.highlightsService.create(user.sub, bookId, dto);
  }

  @Patch(':highlightId')
  @ApiOperation({ summary: 'Update a highlight note or color' })
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookId', ParseUUIDPipe) bookId: string,
    @Param('highlightId', ParseUUIDPipe) highlightId: string,
    @Body() dto: UpdateHighlightDto,
  ) {
    return this.highlightsService.update(user.sub, bookId, highlightId, dto);
  }

  @Delete(':highlightId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a highlight' })
  async remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookId', ParseUUIDPipe) bookId: string,
    @Param('highlightId', ParseUUIDPipe) highlightId: string,
  ) {
    await this.highlightsService.remove(user.sub, bookId, highlightId);
  }
}

@Module({
  controllers: [HighlightsController],
  providers: [HighlightsRepository, HighlightsService],
})
export class HighlightsModule {}
