import {
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Ip,
  Module,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { BookAccessType, BookFormat } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { CacheService } from '../../common/cache/cache.service';
import { Public } from '../../common/decorators/public.decorator';
import { CursorPaginationDto, decodeCursor, encodeCursor } from '../../common/dto/pagination.dto';
import { AppConfigService } from '../../config/config.module';
import { StorageService } from '../files/storage.service';
import {
  FacetCounts,
  PostgresSearchRepository,
  RawBookSearchRow,
  SEARCH_PROVIDER,
  SearchProvider,
  SearchSort,
} from './search.repository';

export class SearchCatalogQueryDto extends CursorPaginationDto {
  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  category?: string;

  @ApiPropertyOptional({ enum: BookFormat })
  @IsOptional()
  @IsEnum(BookFormat)
  format?: BookFormat;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(16)
  language?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  yearFrom?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  yearTo?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  available?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(5)
  minRating?: number;

  @ApiPropertyOptional({ enum: ['relevance', 'newest', 'rating', 'popularity'] })
  @IsOptional()
  @IsIn(['relevance', 'newest', 'rating', 'popularity'])
  sort?: SearchSort;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  facets?: boolean;
}

export class SuggestQueryDto {
  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}

@Injectable()
export class SearchService {
  constructor(
    @Inject(SEARCH_PROVIDER) private readonly searchProvider: SearchProvider,
    private readonly storage: StorageService,
    private readonly cache: CacheService,
    private readonly config: AppConfigService,
  ) {}

  private async enforceSearchRateLimit(bucket: string, limit: number): Promise<void> {
    const count = await this.cache.incrWithTtl(`rl:${bucket}`, 60);
    if (count > limit) {
      throw new HttpException(
        { code: 'RATE_LIMITED', message: 'Search rate limit exceeded' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  /**
   * Formats result cards strictly to catalog-search spec:
   * id, title, authors, cover URL, short description, format, availability, rating. No file info.
   */
  private toBookCard(row: RawBookSearchRow) {
    const shortDescription = row.description
      ? row.description.length > 220
        ? `${row.description.slice(0, 217)}...`
        : row.description
      : null;

    const isBorrow = row.accessType === BookAccessType.borrow && this.config.env.LENDING_ENABLED;
    const copiesAvailable = isBorrow
      ? Math.max(0, row.copiesTotal - (row.activeLoansCount ?? 0))
      : null;
    const available = isBorrow ? (copiesAvailable ?? 0) > 0 : true;

    return {
      id: row.id,
      title: row.title,
      subtitle: row.subtitle,
      authors: row.authorsJson ?? [],
      categories: row.categoriesJson ?? [],
      coverUrls: this.storage.buildCoverUrls(row.coverKey),
      shortDescription,
      format: row.format,
      accessType: row.accessType,
      available,
      ...(isBorrow ? { copiesAvailable, copiesTotal: row.copiesTotal } : {}),
      avgRating: Number(row.avgRating.toFixed(2)),
      ratingCount: row.ratingCount,
      publishedYear: row.publishedYear,
      language: row.language,
    };
  }

  async search(query: SearchCatalogQueryDto, ip = 'internal') {
    await this.enforceSearchRateLimit(`search:${ip}`, 120);

    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);
    const sort: SearchSort = query.sort ?? (query.q?.trim() ? 'relevance' : 'newest');
    const decodedCursor = decodeCursor<{ sortValue?: number | string; id: string }>(query.cursor);

    const { rows, usedTrigramFallback, didYouMean } = await this.searchProvider.searchBooks({
      q: query.q,
      categorySlug: query.category,
      format: query.format,
      language: query.language,
      yearFrom: query.yearFrom,
      yearTo: query.yearTo,
      availableOnly: query.available,
      minRating: query.minRating,
      sort,
      limit,
      cursor: decodedCursor,
    });

    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const last = items[items.length - 1];

    let nextCursor: string | null = null;
    if (hasMore && last) {
      let sortValue: number | string = last.rank;
      if (sort === 'newest' || (!query.q?.trim() && sort === 'relevance')) {
        sortValue = new Date(last.createdAt).toISOString();
      } else if (sort === 'rating') {
        sortValue = last.avgRating;
      } else if (sort === 'popularity') {
        sortValue = last.readCount;
      }
      nextCursor = encodeCursor({ sortValue, id: last.id });
    }

    let facets: FacetCounts | undefined;
    if (query.facets) {
      facets = await this.getCachedFacets();
    }

    return {
      data: items.map((r) => this.toBookCard(r)),
      meta: {
        nextCursor,
        didYouMean,
        usedTrigramFallback,
        ...(facets ? { facets } : {}),
      },
    };
  }

  async suggest(q: string | undefined, ip = 'internal') {
    await this.enforceSearchRateLimit(`suggest:${ip}`, 180);
    if (!q || q.trim().length < 2) {
      return { data: [] };
    }
    const items = await this.searchProvider.suggest(q);
    return { data: items };
  }

  private async getCachedFacets(): Promise<FacetCounts> {
    const cacheKey = 'catalog:facets:v1';
    const cached = await this.cache.get(cacheKey);
    if (cached) {
      try {
        return JSON.parse(cached) as FacetCounts;
      } catch {
        // recompute
      }
    }
    const facets = await this.searchProvider.computeFacets();
    await this.cache.set(cacheKey, JSON.stringify(facets), 60);
    return facets;
  }
}

@ApiTags('search')
@Controller('search')
export class SearchController {
  constructor(private readonly searchService: SearchService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'Full-text and filtered catalog search' })
  async search(@Query() query: SearchCatalogQueryDto, @Ip() ip: string) {
    return this.searchService.search(query, ip || 'unknown');
  }

  @Public()
  @Get('suggest')
  @ApiOperation({ summary: 'Fast prefix and trigram autocomplete suggestions (max 8)' })
  async suggest(@Query() query: SuggestQueryDto, @Ip() ip: string) {
    return this.searchService.suggest(query.q, ip || 'unknown');
  }
}

@Module({
  controllers: [SearchController],
  providers: [
    PostgresSearchRepository,
    {
      provide: SEARCH_PROVIDER,
      useExisting: PostgresSearchRepository,
    },
    SearchService,
  ],
  exports: [SearchService, SEARCH_PROVIDER],
})
export class SearchModule {}
