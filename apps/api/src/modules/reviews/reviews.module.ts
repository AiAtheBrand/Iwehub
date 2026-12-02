import {
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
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
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { BookStatus, Prisma } from '@prisma/client';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { CursorPaginationDto, decodeCursor, encodeCursor } from '../../common/dto/pagination.dto';
import { PrismaService } from '../../common/prisma/prisma.service';
import { UsersService } from '../users/users.service';

export class CreateReviewDto {
  @ApiProperty({ minimum: 1, maximum: 5 })
  @IsInt()
  @Min(1)
  @Max(5)
  rating: number;

  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  body?: string;
}

export class UpdateReviewDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 5 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  rating?: number;

  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  body?: string;
}

@Injectable()
export class ReviewsRepository {
  constructor(private readonly prisma: PrismaService) {}

  private async recomputeBookRating(tx: Prisma.TransactionClient, bookId: string): Promise<void> {
    const agg = await tx.review.aggregate({
      where: { bookId, isHidden: false },
      _avg: { rating: true },
      _count: { rating: true },
    });

    await tx.book.update({
      where: { id: bookId },
      data: {
        avgRating: agg._avg.rating ?? 0,
        ratingCount: agg._count.rating,
      },
    });
  }

  async findPublishedBook(bookId: string) {
    return this.prisma.book.findFirst({
      where: { id: bookId, deletedAt: null, status: BookStatus.published },
    });
  }

  async listVisibleForBook(params: {
    bookId: string;
    limit: number;
    cursorCreatedAt?: Date;
    cursorId?: string;
  }) {
    const where: Prisma.ReviewWhereInput = {
      bookId: params.bookId,
      isHidden: false,
    };

    if (params.cursorCreatedAt && params.cursorId) {
      where.AND = [
        {
          OR: [
            { createdAt: { lt: params.cursorCreatedAt } },
            { createdAt: params.cursorCreatedAt, id: { lt: params.cursorId } },
          ],
        },
      ];
    }

    return this.prisma.review.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: params.limit + 1,
      include: {
        user: {
          select: { id: true, displayName: true },
        },
      },
    });
  }

  async createWithAggregate(data: {
    userId: string;
    bookId: string;
    rating: number;
    body?: string;
  }) {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.review.findUnique({
        where: { userId_bookId: { userId: data.userId, bookId: data.bookId } },
      });
      if (existing) {
        throw new ConflictException({
          code: 'REVIEW_ALREADY_EXISTS',
          message: 'You have already reviewed this book',
        });
      }

      const created = await tx.review.create({
        data: {
          userId: data.userId,
          bookId: data.bookId,
          rating: data.rating,
          body: data.body?.trim() || null,
        },
        include: {
          user: { select: { id: true, displayName: true } },
        },
      });

      await this.recomputeBookRating(tx, data.bookId);
      return created;
    });
  }

  async updateOwnedWithAggregate(params: {
    userId: string;
    bookId: string;
    reviewId: string;
    rating?: number;
    body?: string;
  }) {
    return this.prisma.$transaction(async (tx) => {
      const owned = await tx.review.findFirst({
        where: { id: params.reviewId, userId: params.userId, bookId: params.bookId },
      });
      if (!owned) {
        throw new NotFoundException({ code: 'REVIEW_NOT_FOUND', message: 'Review not found' });
      }

      const updated = await tx.review.update({
        where: { id: owned.id },
        data: {
          ...(params.rating !== undefined ? { rating: params.rating } : {}),
          ...(params.body !== undefined ? { body: params.body.trim() || null } : {}),
        },
        include: {
          user: { select: { id: true, displayName: true } },
        },
      });

      await this.recomputeBookRating(tx, params.bookId);
      return updated;
    });
  }

  async deleteOwnedWithAggregate(params: {
    userId: string;
    bookId: string;
    reviewId: string;
  }): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const owned = await tx.review.findFirst({
        where: { id: params.reviewId, userId: params.userId, bookId: params.bookId },
      });
      if (!owned) {
        throw new NotFoundException({ code: 'REVIEW_NOT_FOUND', message: 'Review not found' });
      }

      await tx.review.delete({ where: { id: owned.id } });
      await this.recomputeBookRating(tx, params.bookId);
    });
  }

  async setHiddenByAdmin(reviewId: string, isHidden: boolean) {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.review.findUnique({ where: { id: reviewId } });
      if (!existing) {
        throw new NotFoundException({ code: 'REVIEW_NOT_FOUND', message: 'Review not found' });
      }

      const updated = await tx.review.update({
        where: { id: reviewId },
        data: { isHidden },
      });
      await this.recomputeBookRating(tx, existing.bookId);
      return { before: existing, after: updated };
    });
  }
}

@Injectable()
export class ReviewsService {
  constructor(
    private readonly reviewsRepo: ReviewsRepository,
    private readonly usersService: UsersService,
  ) {}

  private formatReview(r: {
    id: string;
    bookId: string;
    rating: number;
    body: string | null;
    createdAt: Date;
    updatedAt: Date;
    user: { id: string; displayName: string };
  }) {
    return {
      id: r.id,
      bookId: r.bookId,
      rating: r.rating,
      body: r.body,
      author: {
        id: r.user.id,
        displayName: r.user.displayName,
      },
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  }

  async listForBook(bookId: string, query: CursorPaginationDto) {
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);
    const decoded = decodeCursor<{ createdAt: string; id: string }>(query.cursor);

    const rows = await this.reviewsRepo.listVisibleForBook({
      bookId,
      limit,
      cursorCreatedAt: decoded?.createdAt ? new Date(decoded.createdAt) : undefined,
      cursorId: decoded?.id,
    });

    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const last = items[items.length - 1];

    return {
      data: items.map((r) => this.formatReview(r)),
      meta: {
        nextCursor:
          hasMore && last
            ? encodeCursor({ createdAt: last.createdAt.toISOString(), id: last.id })
            : null,
      },
    };
  }

  async create(userId: string, bookId: string, dto: CreateReviewDto) {
    // Email verification required before leaving reviews per auth-rbac skill
    const member = await this.usersService.findEntityById(userId);
    if (!member?.emailVerifiedAt) {
      throw new ForbiddenException({
        code: 'EMAIL_VERIFICATION_REQUIRED',
        message: 'Please verify your email address before posting a review',
      });
    }

    const book = await this.reviewsRepo.findPublishedBook(bookId);
    if (!book) {
      throw new NotFoundException({ code: 'BOOK_NOT_FOUND', message: 'Book not found' });
    }

    const created = await this.reviewsRepo.createWithAggregate({
      userId,
      bookId,
      rating: dto.rating,
      body: dto.body,
    });
    return this.formatReview(created);
  }

  async update(userId: string, bookId: string, reviewId: string, dto: UpdateReviewDto) {
    const updated = await this.reviewsRepo.updateOwnedWithAggregate({
      userId,
      bookId,
      reviewId,
      rating: dto.rating,
      body: dto.body,
    });
    return this.formatReview(updated);
  }

  async remove(userId: string, bookId: string, reviewId: string): Promise<void> {
    await this.reviewsRepo.deleteOwnedWithAggregate({ userId, bookId, reviewId });
  }

  async setReviewHiddenForAdmin(reviewId: string, isHidden: boolean) {
    return this.reviewsRepo.setHiddenByAdmin(reviewId, isHidden);
  }
}

@ApiTags('reviews')
@Controller('books/:bookId/reviews')
export class ReviewsController {
  constructor(private readonly reviewsService: ReviewsService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'List visible member reviews for a book' })
  async list(
    @Param('bookId', ParseUUIDPipe) bookId: string,
    @Query() query: CursorPaginationDto,
  ) {
    return this.reviewsService.listForBook(bookId, query);
  }

  @Post()
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Submit a rating and review for a book (verified email required)' })
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookId', ParseUUIDPipe) bookId: string,
    @Body() dto: CreateReviewDto,
  ) {
    return this.reviewsService.create(user.sub, bookId, dto);
  }

  @Patch(':reviewId')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Edit own review' })
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookId', ParseUUIDPipe) bookId: string,
    @Param('reviewId', ParseUUIDPipe) reviewId: string,
    @Body() dto: UpdateReviewDto,
  ) {
    return this.reviewsService.update(user.sub, bookId, reviewId, dto);
  }

  @Delete(':reviewId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Delete own review' })
  async remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookId', ParseUUIDPipe) bookId: string,
    @Param('reviewId', ParseUUIDPipe) reviewId: string,
  ) {
    await this.reviewsService.remove(user.sub, bookId, reviewId);
  }
}

@Module({
  controllers: [ReviewsController],
  providers: [ReviewsRepository, ReviewsService],
  exports: [ReviewsService],
})
export class ReviewsModule {}
