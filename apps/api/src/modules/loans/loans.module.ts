import {
  BadRequestException,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Injectable,
  Module,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { BookAccessType, BookStatus } from '@prisma/client';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AppConfigService } from '../../config/config.module';
import { StorageService } from '../files/storage.service';

@Injectable()
export class LoansRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findActiveLoanForUserBook(userId: string, bookId: string) {
    return this.prisma.loan.findFirst({
      where: {
        userId,
        bookId,
        returnedAt: null,
        dueAt: { gt: new Date() },
      },
    });
  }

  async listActiveLoansForUser(userId: string) {
    return this.prisma.loan.findMany({
      where: {
        userId,
        returnedAt: null,
        dueAt: { gt: new Date() },
      },
      orderBy: { dueAt: 'asc' },
      include: {
        book: {
          include: {
            authors: { include: { author: true }, orderBy: { position: 'asc' } },
          },
        },
      },
    });
  }

  /**
   * Acquires a PostgreSQL row lock (`FOR UPDATE`) on the book row inside a transaction
   * so concurrent borrows of the last copy never overbook `copies_total`.
   */
  async borrowWithRowLock(params: { userId: string; bookId: string; durationDays: number }) {
    return this.prisma.$transaction(async (tx) => {
      const lockedBooks = await tx.$queryRaw<
        Array<{
          id: string;
          access_type: string;
          copies_total: number;
          status: string;
          deleted_at: Date | null;
        }>
      >`
        SELECT id::text, access_type::text, copies_total, status::text, deleted_at
        FROM books
        WHERE id = ${params.bookId}::uuid
        FOR UPDATE
      `;

      const book = lockedBooks[0];
      if (!book || book.deleted_at !== null || book.status !== BookStatus.published) {
        throw new NotFoundException({ code: 'BOOK_NOT_FOUND', message: 'Book not found' });
      }

      if (book.access_type !== BookAccessType.borrow) {
        throw new BadRequestException({
          code: 'LOAN_NOT_REQUIRED',
          message: 'This book is open-access and does not require borrowing',
        });
      }

      const existingUserLoan = await tx.loan.findFirst({
        where: {
          userId: params.userId,
          bookId: params.bookId,
          returnedAt: null,
          dueAt: { gt: new Date() },
        },
      });
      if (existingUserLoan) {
        throw new ConflictException({
          code: 'ALREADY_BORROWED',
          message: 'You already have an active loan for this book',
        });
      }

      const activeLoansCount = await tx.loan.count({
        where: {
          bookId: params.bookId,
          returnedAt: null,
          dueAt: { gt: new Date() },
        },
      });

      if (activeLoansCount >= book.copies_total) {
        throw new ConflictException({
          code: 'NO_COPIES_AVAILABLE',
          message: 'All copies of this book are currently borrowed',
        });
      }

      const dueAt = new Date(Date.now() + params.durationDays * 24 * 60 * 60 * 1000);
      return tx.loan.create({
        data: {
          userId: params.userId,
          bookId: params.bookId,
          dueAt,
        },
      });
    });
  }

  async returnLoan(userId: string, loanId: string) {
    const loan = await this.prisma.loan.findUnique({ where: { id: loanId } });
    // Return 404 (not 403) when asking for another user's private loan
    if (!loan || loan.userId !== userId) {
      throw new NotFoundException({ code: 'LOAN_NOT_FOUND', message: 'Loan not found' });
    }
    if (loan.returnedAt) {
      return loan;
    }
    return this.prisma.loan.update({
      where: { id: loanId },
      data: { returnedAt: new Date() },
    });
  }

  async expireOverdueLoans(): Promise<number> {
    const now = new Date();
    const res = await this.prisma.loan.updateMany({
      where: {
        returnedAt: null,
        dueAt: { lte: now },
      },
      data: {
        returnedAt: now,
      },
    });
    return res.count;
  }
}

@Injectable()
export class LoansService {
  constructor(
    private readonly loansRepo: LoansRepository,
    private readonly config: AppConfigService,
    private readonly storage: StorageService,
  ) {}

  async hasActiveLoan(userId: string, bookId: string): Promise<boolean> {
    const loan = await this.loansRepo.findActiveLoanForUserBook(userId, bookId);
    return Boolean(loan);
  }

  async borrowBook(userId: string, bookId: string) {
    if (!this.config.env.LENDING_ENABLED) {
      throw new BadRequestException({
        code: 'LENDING_DISABLED',
        message: 'Book lending is not enabled on this library instance',
      });
    }

    const loan = await this.loansRepo.borrowWithRowLock({
      userId,
      bookId,
      durationDays: this.config.env.LOAN_DURATION_DAYS,
    });

    return {
      id: loan.id,
      bookId: loan.bookId,
      borrowedAt: loan.borrowedAt.toISOString(),
      dueAt: loan.dueAt.toISOString(),
      returnedAt: loan.returnedAt ? loan.returnedAt.toISOString() : null,
    };
  }

  async returnLoan(userId: string, loanId: string) {
    const loan = await this.loansRepo.returnLoan(userId, loanId);
    return {
      id: loan.id,
      bookId: loan.bookId,
      borrowedAt: loan.borrowedAt.toISOString(),
      dueAt: loan.dueAt.toISOString(),
      returnedAt: loan.returnedAt ? loan.returnedAt.toISOString() : null,
    };
  }

  async listMyLoans(userId: string) {
    const rows = await this.loansRepo.listActiveLoansForUser(userId);
    return {
      data: rows.map((row) => ({
        id: row.id,
        borrowedAt: row.borrowedAt.toISOString(),
        dueAt: row.dueAt.toISOString(),
        book: {
          id: row.book.id,
          title: row.book.title,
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

  @Cron(CronExpression.EVERY_10_MINUTES)
  async handleExpiredLoans(): Promise<number> {
    if (!this.config.env.LENDING_ENABLED) return 0;
    return this.loansRepo.expireOverdueLoans();
  }
}

@ApiTags('loans')
@ApiBearerAuth()
@Controller()
export class LoansController {
  constructor(private readonly loansService: LoansService) {}

  @Post('books/:id/loans')
  @ApiOperation({ summary: 'Borrow a copy of a lending-enabled book' })
  async borrow(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) bookId: string,
  ) {
    return this.loansService.borrowBook(user.sub, bookId);
  }

  @Post('loans/:id/return')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Return an active loan early' })
  async returnBook(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) loanId: string,
  ) {
    return this.loansService.returnLoan(user.sub, loanId);
  }

  @Get('me/loans')
  @ApiOperation({ summary: 'List current member active loans' })
  async listMine(@CurrentUser() user: AuthenticatedUser) {
    return this.loansService.listMyLoans(user.sub);
  }
}

@Module({
  controllers: [LoansController],
  providers: [LoansRepository, LoansService],
  exports: [LoansService],
})
export class LoansModule {}
