import { BullModule } from '@nestjs/bullmq';
import { DynamicModule, MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerModule } from '@nestjs/throttler';
import { CacheModule } from './common/cache/cache.service';
import { ApiExceptionFilter } from './common/filters/api-exception.filter';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { HealthModule } from './common/health/health.module';
import { RequestLoggerMiddleware } from './common/middleware/request-logger.middleware';
import { PrismaModule } from './common/prisma/prisma.service';
import { AppConfigModule, AppConfigService } from './config/config.module';
import { AdminModule } from './modules/admin/admin.module';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { AuthorsModule } from './modules/authors/authors.module';
import { BookmarksModule } from './modules/bookmarks/bookmarks.module';
import { BooksModule } from './modules/books/books.module';
import { CategoriesModule } from './modules/categories/categories.module';
import { FilesModule } from './modules/files/files.module';
import { HighlightsModule } from './modules/highlights/highlights.module';
import { LoansModule } from './modules/loans/loans.module';
import { ProgressModule } from './modules/progress/progress.module';
import { ReviewsModule } from './modules/reviews/reviews.module';
import { SearchModule } from './modules/search/search.module';
import { ShelfModule } from './modules/shelf/shelf.module';
import { UsersModule } from './modules/users/users.service';

@Module({})
export class AppModule implements NestModule {
  static register(options?: { enableBackgroundWorkers?: boolean }): DynamicModule {
    const redisEnabled =
      process.env.REDIS_ENABLED !== undefined
        ? process.env.REDIS_ENABLED === 'true'
        : process.env.NODE_ENV !== 'test';
    const enableWorkers = options?.enableBackgroundWorkers ?? (process.env.NODE_ENV !== 'test' && redisEnabled);

    const workerImports = enableWorkers
      ? [
          ScheduleModule.forRoot(),
          BullModule.forRootAsync({
            inject: [AppConfigService],
            useFactory: (config: AppConfigService) => ({
              connection: {
                host: config.env.REDIS_HOST,
                port: config.env.REDIS_PORT,
                password: config.env.REDIS_PASSWORD || undefined,
              },
            }),
          }),
        ]
      : [];

    return {
      module: AppModule,
      imports: [
        AppConfigModule,
        PrismaModule,
        CacheModule,
        ThrottlerModule.forRoot([{ ttl: 60000, limit: 120 }]),
        ...workerImports,
        FilesModule.register(enableWorkers),
        HealthModule,
        AuditModule,
        UsersModule,
        AuthModule,
        AuthorsModule,
        CategoriesModule,
        SearchModule,
        LoansModule,
        BooksModule,
        ShelfModule,
        ProgressModule,
        BookmarksModule,
        HighlightsModule,
        ReviewsModule,
        AdminModule,
      ],
      providers: [
        {
          provide: APP_GUARD,
          useClass: JwtAuthGuard,
        },
        {
          provide: APP_GUARD,
          useClass: RolesGuard,
        },
        {
          provide: APP_FILTER,
          useClass: ApiExceptionFilter,
        },
      ],
    };
  }

  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestLoggerMiddleware).forRoutes('*');
  }
}
