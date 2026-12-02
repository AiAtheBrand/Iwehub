import { Injectable } from '@nestjs/common';
import { BookAccessType, BookFormat, Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';

export const SEARCH_PROVIDER = Symbol('SEARCH_PROVIDER');

export type SearchSort = 'relevance' | 'newest' | 'rating' | 'popularity';

export interface SearchQueryInput {
  q?: string;
  categorySlug?: string;
  format?: BookFormat;
  language?: string;
  yearFrom?: number;
  yearTo?: number;
  availableOnly?: boolean;
  minRating?: number;
  sort: SearchSort;
  limit: number;
  cursor?: {
    sortValue?: number | string;
    id: string;
  } | null;
}

export interface RawBookSearchRow {
  id: string;
  title: string;
  subtitle: string | null;
  description: string | null;
  format: BookFormat;
  accessType: BookAccessType;
  copiesTotal: number;
  coverKey: string | null;
  avgRating: number;
  ratingCount: number;
  readCount: number;
  publishedYear: number | null;
  language: string;
  createdAt: Date;
  rank: number;
  authorsJson: Array<{ id: string; name: string }> | null;
  categoriesJson: Array<{ id: string; name: string; slug: string }> | null;
  activeLoansCount: number;
}

export interface SuggestItem {
  type: 'book' | 'author';
  id: string;
  text: string;
  subtitle?: string | null;
}

export interface FacetCounts {
  categories: Array<{ slug: string; name: string; count: number }>;
  formats: Array<{ format: string; count: number }>;
  languages: Array<{ language: string; count: number }>;
}

export interface SearchProvider {
  searchBooks(input: SearchQueryInput): Promise<{
    rows: RawBookSearchRow[];
    usedTrigramFallback: boolean;
    didYouMean: string | null;
  }>;
  suggest(q: string): Promise<SuggestItem[]>;
  computeFacets(): Promise<FacetCounts>;
}

function normalizeIsbnCandidate(q: string): string | null {
  const stripped = q.replace(/[-\s]/g, '');
  if (/^\d{9}[\dXx]$/.test(stripped) || /^\d{13}$/.test(stripped)) {
    return stripped.toUpperCase();
  }
  return null;
}

@Injectable()
export class PostgresSearchRepository implements SearchProvider {
  constructor(private readonly prisma: PrismaService) {}

  async searchBooks(input: SearchQueryInput): Promise<{
    rows: RawBookSearchRow[];
    usedTrigramFallback: boolean;
    didYouMean: string | null;
  }> {
    if (this.prisma.isFallbackMode) {
      return this.searchFallbackStore(input);
    }

    const trimmedQ = input.q?.trim() ?? '';
    const isbnCandidate = trimmedQ ? normalizeIsbnCandidate(trimmedQ) : null;

    // 1. Primary query: ISBN exact match prioritized first, or weighted FTS websearch_to_tsquery
    const primaryRows = await this.executeParameterizedSearch(input, trimmedQ, isbnCandidate, false);

    if (!trimmedQ || isbnCandidate || primaryRows.length >= 3) {
      return {
        rows: primaryRows,
        usedTrigramFallback: false,
        didYouMean: null,
      };
    }

    // 2. Typo fallback via pg_trgm similarity when FTS yields few or no matches
    const trigramRows = await this.executeParameterizedSearch(input, trimmedQ, null, true);
    const didYouMean =
      trigramRows.length > 0 && trigramRows[0].title.toLowerCase() !== trimmedQ.toLowerCase()
        ? trigramRows[0].title
        : null;

    // Merge unique rows preserving primary matches first
    const seen = new Set(primaryRows.map((r) => r.id));
    const merged = [...primaryRows];
    for (const row of trigramRows) {
      if (!seen.has(row.id) && merged.length < input.limit + 1) {
        seen.add(row.id);
        merged.push(row);
      }
    }

    return {
      rows: merged,
      usedTrigramFallback: trigramRows.length > 0,
      didYouMean,
    };
  }

  private async executeParameterizedSearch(
    input: SearchQueryInput,
    q: string,
    isbnCandidate: string | null,
    useTrigram: boolean,
  ): Promise<RawBookSearchRow[]> {
    // Strictly parameterized Prisma.sql fragments — zero string interpolation of user input
    const conditions: Prisma.Sql[] = [
      Prisma.sql`b.deleted_at IS NULL`,
      Prisma.sql`b.status = 'published'::book_status`,
    ];

    let rankExpr = Prisma.sql`0::float8`;

    if (isbnCandidate) {
      conditions.push(
        Prisma.sql`(
          b.isbn = ${isbnCandidate}
          OR b.search_vector @@ (
            websearch_to_tsquery('english', unaccent(${q})) ||
            websearch_to_tsquery('simple', unaccent(${q}))
          )
        )`,
      );
      rankExpr = Prisma.sql`(CASE WHEN b.isbn = ${isbnCandidate} THEN 1000.0 ELSE ts_rank_cd(
        b.search_vector,
        websearch_to_tsquery('english', unaccent(${q})) || websearch_to_tsquery('simple', unaccent(${q}))
      ) END)::float8`;
    } else if (q && !useTrigram) {
      conditions.push(
        Prisma.sql`b.search_vector @@ (
          websearch_to_tsquery('english', unaccent(${q})) ||
          websearch_to_tsquery('simple', unaccent(${q}))
        )`,
      );
      rankExpr = Prisma.sql`ts_rank_cd(
        b.search_vector,
        websearch_to_tsquery('english', unaccent(${q})) || websearch_to_tsquery('simple', unaccent(${q}))
      )::float8`;
    } else if (q && useTrigram) {
      conditions.push(
        Prisma.sql`(
          similarity(unaccent(b.title), unaccent(${q})) > 0.22
          OR EXISTS (
            SELECT 1 FROM book_authors ba_trgm
            JOIN authors a_trgm ON a_trgm.id = ba_trgm.author_id
            WHERE ba_trgm.book_id = b.id
              AND similarity(unaccent(a_trgm.name), unaccent(${q})) > 0.28
          )
        )`,
      );
      rankExpr = Prisma.sql`similarity(unaccent(b.title), unaccent(${q}))::float8`;
    }

    if (input.categorySlug) {
      conditions.push(
        Prisma.sql`EXISTS (
          SELECT 1 FROM book_categories bc_f
          JOIN categories c_f ON c_f.id = bc_f.category_id
          LEFT JOIN categories p_f ON p_f.id = c_f.parent_id
          WHERE bc_f.book_id = b.id
            AND (c_f.slug = ${input.categorySlug} OR p_f.slug = ${input.categorySlug})
        )`,
      );
    }

    if (input.format) {
      conditions.push(Prisma.sql`b.format = ${input.format}::book_format`);
    }

    if (input.language) {
      conditions.push(Prisma.sql`b.language = ${input.language}`);
    }

    if (input.yearFrom !== undefined) {
      conditions.push(Prisma.sql`b.published_year >= ${input.yearFrom}`);
    }

    if (input.yearTo !== undefined) {
      conditions.push(Prisma.sql`b.published_year <= ${input.yearTo}`);
    }

    if (input.minRating !== undefined) {
      conditions.push(Prisma.sql`b.avg_rating >= ${input.minRating}`);
    }

    if (input.availableOnly) {
      conditions.push(
        Prisma.sql`(
          b.access_type <> 'borrow'::book_access_type
          OR (
            SELECT COUNT(*)::int FROM loans l_av
            WHERE l_av.book_id = b.id
              AND l_av.returned_at IS NULL
              AND l_av.due_at > NOW()
          ) < b.copies_total
        )`,
      );
    }

    // Cursor pagination with stable tie-breaker on b.id
    if (input.cursor?.id) {
      const cursorId = input.cursor.id;
      const sv = input.cursor.sortValue;
      if (input.sort === 'newest' && typeof sv === 'string') {
        conditions.push(
          Prisma.sql`(b.created_at < ${new Date(sv)} OR (b.created_at = ${new Date(sv)} AND b.id < ${cursorId}::uuid))`,
        );
      } else if (input.sort === 'rating' && typeof sv === 'number') {
        conditions.push(
          Prisma.sql`(b.avg_rating < ${sv} OR (b.avg_rating = ${sv} AND b.id < ${cursorId}::uuid))`,
        );
      } else if (input.sort === 'popularity' && typeof sv === 'number') {
        conditions.push(
          Prisma.sql`(b.read_count < ${sv} OR (b.read_count = ${sv} AND b.id < ${cursorId}::uuid))`,
        );
      } else {
        conditions.push(Prisma.sql`b.id < ${cursorId}::uuid`);
      }
    }

    let orderBySql: Prisma.Sql;
    if (input.sort === 'newest' || (!q && input.sort === 'relevance')) {
      orderBySql = Prisma.sql`b.created_at DESC, b.id DESC`;
    } else if (input.sort === 'rating') {
      orderBySql = Prisma.sql`b.avg_rating DESC, b.rating_count DESC, b.id DESC`;
    } else if (input.sort === 'popularity') {
      orderBySql = Prisma.sql`b.read_count DESC, b.id DESC`;
    } else {
      orderBySql = Prisma.sql`rank DESC, b.id DESC`;
    }

    const whereSql = Prisma.join(conditions, ' AND ');
    const takeLimit = input.limit + 1;

    return this.prisma.$queryRaw<RawBookSearchRow[]>`
      SELECT
        b.id::text AS "id",
        b.title AS "title",
        b.subtitle AS "subtitle",
        b.description AS "description",
        b.format::text AS "format",
        b.access_type::text AS "accessType",
        b.copies_total AS "copiesTotal",
        b.cover_key AS "coverKey",
        b.avg_rating AS "avgRating",
        b.rating_count AS "ratingCount",
        b.read_count AS "readCount",
        b.published_year AS "publishedYear",
        b.language AS "language",
        b.created_at AS "createdAt",
        ${rankExpr} AS "rank",
        (
          SELECT COALESCE(
            json_agg(json_build_object('id', a.id, 'name', a.name) ORDER BY ba.position ASC),
            '[]'::json
          )
          FROM book_authors ba
          JOIN authors a ON a.id = ba.author_id
          WHERE ba.book_id = b.id
        ) AS "authorsJson",
        (
          SELECT COALESCE(
            json_agg(json_build_object('id', c.id, 'name', c.name, 'slug', c.slug)),
            '[]'::json
          )
          FROM book_categories bc
          JOIN categories c ON c.id = bc.category_id
          WHERE bc.book_id = b.id
        ) AS "categoriesJson",
        (
          SELECT COUNT(*)::int
          FROM loans l
          WHERE l.book_id = b.id
            AND l.returned_at IS NULL
            AND l.due_at > NOW()
        ) AS "activeLoansCount"
      FROM books b
      WHERE ${whereSql}
      ORDER BY ${orderBySql}
      LIMIT ${takeLimit}
    `;
  }

  async suggest(q: string): Promise<SuggestItem[]> {
    const trimmed = q.trim();
    if (!trimmed) return [];

    if (this.prisma.isFallbackMode) {
      const lower = trimmed.toLowerCase();
      const store = this.prisma.fallbackStore;
      const books = store.books
        .filter(
          (b) =>
            b.deletedAt === null &&
            b.status === 'published' &&
            b.title.toLowerCase().includes(lower),
        )
        .slice(0, 5)
        .map((b) => ({
          type: 'book' as const,
          id: b.id,
          text: b.title,
          subtitle: b.subtitle,
        }));
      const authors = store.authors
        .filter((a) => a.name.toLowerCase().includes(lower))
        .slice(0, 3)
        .map((a) => ({
          type: 'author' as const,
          id: a.id,
          text: a.name,
        }));
      return [...books, ...authors].slice(0, 8);
    }

    const prefixPattern = `${trimmed}%`;

    const bookRows = await this.prisma.$queryRaw<
      Array<{ id: string; title: string; subtitle: string | null; score: number }>
    >`
      SELECT
        b.id::text AS "id",
        b.title AS "title",
        b.subtitle AS "subtitle",
        (
          CASE WHEN b.title ILIKE ${prefixPattern} THEN 1.0 ELSE 0.0 END +
          similarity(unaccent(b.title), unaccent(${trimmed}))
        )::float8 AS "score"
      FROM books b
      WHERE b.deleted_at IS NULL
        AND b.status = 'published'::book_status
        AND (
          b.title ILIKE ${prefixPattern}
          OR similarity(unaccent(b.title), unaccent(${trimmed})) > 0.22
        )
      ORDER BY "score" DESC, b.read_count DESC
      LIMIT 5
    `;

    const authorRows = await this.prisma.$queryRaw<
      Array<{ id: string; name: string; score: number }>
    >`
      SELECT
        a.id::text AS "id",
        a.name AS "name",
        (
          CASE WHEN a.name ILIKE ${prefixPattern} THEN 1.0 ELSE 0.0 END +
          similarity(unaccent(a.name), unaccent(${trimmed}))
        )::float8 AS "score"
      FROM authors a
      WHERE EXISTS (
        SELECT 1 FROM book_authors ba
        JOIN books b ON b.id = ba.book_id
        WHERE ba.author_id = a.id
          AND b.deleted_at IS NULL
          AND b.status = 'published'::book_status
      )
      AND (
        a.name ILIKE ${prefixPattern}
        OR similarity(unaccent(a.name), unaccent(${trimmed})) > 0.25
      )
      ORDER BY "score" DESC
      LIMIT 3
    `;

    return [
      ...bookRows.map((b) => ({
        type: 'book' as const,
        id: b.id,
        text: b.title,
        subtitle: b.subtitle,
      })),
      ...authorRows.map((a) => ({
        type: 'author' as const,
        id: a.id,
        text: a.name,
      })),
    ].slice(0, 8);
  }

  async computeFacets(): Promise<FacetCounts> {
    if (this.prisma.isFallbackMode) {
      const store = this.prisma.fallbackStore;
      const pubBooks = store.books.filter(
        (b) => b.deletedAt === null && b.status === 'published',
      );
      const categories = store.categories.map((c) => ({
        slug: c.slug,
        name: c.name,
        count: store.bookCategories.filter(
          (bc) => bc.categoryId === c.id && pubBooks.some((b) => b.id === bc.bookId),
        ).length,
      }));
      const formatMap = new Map<string, number>();
      const langMap = new Map<string, number>();
      for (const b of pubBooks) {
        formatMap.set(b.format, (formatMap.get(b.format) ?? 0) + 1);
        langMap.set(b.language, (langMap.get(b.language) ?? 0) + 1);
      }
      return {
        categories,
        formats: Array.from(formatMap.entries()).map(([format, count]) => ({ format, count })),
        languages: Array.from(langMap.entries()).map(([language, count]) => ({
          language,
          count,
        })),
      };
    }

    const [categories, formats, languages] = await Promise.all([
      this.prisma.$queryRaw<Array<{ slug: string; name: string; count: number }>>`
        SELECT c.slug AS "slug", c.name AS "name", COUNT(b.id)::int AS "count"
        FROM categories c
        JOIN book_categories bc ON bc.category_id = c.id
        JOIN books b ON b.id = bc.book_id
        WHERE b.deleted_at IS NULL AND b.status = 'published'::book_status
        GROUP BY c.id, c.slug, c.name
        ORDER BY "count" DESC, c.name ASC
      `,
      this.prisma.$queryRaw<Array<{ format: string; count: number }>>`
        SELECT b.format::text AS "format", COUNT(*)::int AS "count"
        FROM books b
        WHERE b.deleted_at IS NULL AND b.status = 'published'::book_status
        GROUP BY b.format
        ORDER BY "count" DESC
      `,
      this.prisma.$queryRaw<Array<{ language: string; count: number }>>`
        SELECT b.language AS "language", COUNT(*)::int AS "count"
        FROM books b
        WHERE b.deleted_at IS NULL AND b.status = 'published'::book_status
        GROUP BY b.language
        ORDER BY "count" DESC
      `,
    ]);

    return { categories, formats, languages };
  }

  private async searchFallbackStore(input: SearchQueryInput): Promise<{
    rows: RawBookSearchRow[];
    usedTrigramFallback: boolean;
    didYouMean: string | null;
  }> {
    const store = this.prisma.fallbackStore;
    const now = new Date();
    const q = (input.q ?? '').trim().toLowerCase();
    const isbnCandidate = q ? normalizeIsbnCandidate(q) : null;

    const hydrated: RawBookSearchRow[] = store.books
      .filter((b) => b.deletedAt === null && b.status === 'published')
      .map((b) => {
        const authorsJson = store.bookAuthors
          .filter((ba) => ba.bookId === b.id)
          .sort((x, y) => x.position - y.position)
          .map((ba) => {
            const a = store.authors.find((au) => au.id === ba.authorId)!;
            return { id: a.id, name: a.name };
          });
        const categoriesJson = store.bookCategories
          .filter((bc) => bc.bookId === b.id)
          .map((bc) => {
            const c = store.categories.find((ct) => ct.id === bc.categoryId)!;
            return { id: c.id, name: c.name, slug: c.slug };
          });
        const activeLoansCount = store.loans.filter(
          (l) => l.bookId === b.id && l.returnedAt === null && l.dueAt > now,
        ).length;

        let rank = 0;
        if (isbnCandidate && b.isbn === isbnCandidate) {
          rank = 1000;
        } else if (q) {
          if (b.title.toLowerCase().includes(q)) rank += 10;
          if ((b.subtitle ?? '').toLowerCase().includes(q)) rank += 6;
          if (authorsJson.some((a) => a.name.toLowerCase().includes(q))) rank += 5;
          if (categoriesJson.some((c) => c.name.toLowerCase().includes(q))) rank += 3;
          if ((b.description ?? '').toLowerCase().includes(q)) rank += 1;
        }

        return {
          id: b.id,
          title: b.title,
          subtitle: b.subtitle,
          description: b.description,
          format: b.format,
          accessType: b.accessType,
          copiesTotal: b.copiesTotal,
          coverKey: b.coverKey,
          avgRating: b.avgRating,
          ratingCount: b.ratingCount,
          readCount: b.readCount,
          publishedYear: b.publishedYear,
          language: b.language,
          createdAt: b.createdAt,
          rank,
          authorsJson,
          categoriesJson,
          activeLoansCount,
        };
      })
      .filter((row) => {
        if (q && row.rank <= 0) return false;
        if (input.categorySlug && !row.categoriesJson?.some((c) => c.slug === input.categorySlug))
          return false;
        if (input.format && row.format !== input.format) return false;
        if (input.language && row.language !== input.language) return false;
        if (input.yearFrom !== undefined && (row.publishedYear ?? 0) < input.yearFrom) return false;
        if (input.yearTo !== undefined && (row.publishedYear ?? 9999) > input.yearTo) return false;
        if (input.minRating !== undefined && row.avgRating < input.minRating) return false;
        return true;
      });

    hydrated.sort((a, b) => {
      if (input.sort === 'rating') return b.avgRating - a.avgRating || b.id.localeCompare(a.id);
      if (input.sort === 'popularity') return b.readCount - a.readCount || b.id.localeCompare(a.id);
      if (input.sort === 'newest' || !q)
        return b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id);
      return b.rank - a.rank || b.id.localeCompare(a.id);
    });

    return {
      rows: hydrated.slice(0, input.limit + 1),
      usedTrigramFallback: false,
      didYouMean: null,
    };
  }
}
