import { Global, Injectable, Module, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { AppConfigService } from '../../config/config.module';
import { FallbackPrismaStore } from './fallback-store';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  public isFallbackMode = false;
  public readonly fallbackStore = new FallbackPrismaStore();

  constructor(private readonly config?: AppConfigService) {
    super();
  }

  async onModuleInit(): Promise<void> {
    if (process.env.NODE_ENV === 'test') {
      return;
    }

    try {
      await this.$connect();
      await super.$queryRaw`SELECT 1`;
    } catch (err) {
      if (!this.config?.env.ALLOW_MEMORY_DB_FALLBACK) {
        throw err;
      }
      this.activateFallbackMode();
    }
  }

  public activateFallbackMode(): void {
    if (this.isFallbackMode) return;
    this.isFallbackMode = true;

    // Bind Prisma model delegates to the stateful fallback store when Postgres is offline
    Object.assign(this, {
      user: this.fallbackStore.user,
      refreshToken: this.fallbackStore.refreshToken,
      book: this.fallbackStore.book,
      author: this.fallbackStore.author,
      bookAuthor: this.fallbackStore.bookAuthor,
      category: this.fallbackStore.category,
      bookCategory: this.fallbackStore.bookCategory,
      shelfItem: this.fallbackStore.shelfItem,
      readingProgress: this.fallbackStore.readingProgress,
      bookmark: this.fallbackStore.bookmark,
      highlight: this.fallbackStore.highlight,
      review: this.fallbackStore.review,
      loan: this.fallbackStore.loan,
      readAccessLog: this.fallbackStore.readAccessLog,
      auditLog: this.fallbackStore.auditLog,
      $transaction: this.fallbackStore.$transaction.bind(this.fallbackStore),
      $queryRaw: this.fallbackStore.$queryRaw.bind(this.fallbackStore),
    });

    process.stdout.write(
      `${JSON.stringify({
        timestamp: new Date().toISOString(),
        level: 'warn',
        message:
          'PostgreSQL unreachable — running with stateful development store (start Docker Postgres or update DATABASE_URL for persistent PostgreSQL).',
      })}\n`,
    );
  }

  async onModuleDestroy(): Promise<void> {
    if (!this.isFallbackMode) {
      await this.$disconnect().catch(() => undefined);
    }
  }
}

@Global()
@Module({
  providers: [PrismaService],
  exports: [PrismaService],
})
export class PrismaModule {}
