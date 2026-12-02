import { BookAccessType, BookFormat } from '@prisma/client';
import { SearchService } from './search.module';
import { RawBookSearchRow, SearchProvider } from './search.repository';

describe('SearchService — Ranking, ISBN, Typo Fallback & Safe Card Fields', () => {
  const samplePublishedRow = (overrides: Partial<RawBookSearchRow> = {}): RawBookSearchRow => ({
    id: '22222222-2222-4222-8222-222222222222',
    title: 'Les Misérables',
    subtitle: 'Translated Edition',
    description: 'Victor Hugo epic novel of justice and redemption in nineteenth-century France.',
    format: BookFormat.epub,
    accessType: BookAccessType.open,
    copiesTotal: 1,
    coverKey: 'covers/22222222-2222-4222-8222-222222222222',
    avgRating: 4.85,
    ratingCount: 42,
    readCount: 310,
    publishedYear: 1862,
    language: 'fr',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    rank: 0.95,
    authorsJson: [{ id: 'a1', name: 'Victor Hugo' }],
    categoriesJson: [{ id: 'c1', name: 'Classic Literature', slug: 'classic-literature' }],
    activeLoansCount: 0,
    ...overrides,
  });

  const makeService = (providerOverrides: Partial<SearchProvider> = {}) => {
    const provider: SearchProvider = {
      searchBooks: jest.fn().mockResolvedValue({
        rows: [samplePublishedRow()],
        usedTrigramFallback: false,
        didYouMean: null,
      }),
      suggest: jest.fn().mockResolvedValue([
        { type: 'book', id: '22222222-2222-4222-8222-222222222222', text: 'Les Misérables' },
      ]),
      computeFacets: jest.fn().mockResolvedValue({
        categories: [{ slug: 'classic-literature', name: 'Classic Literature', count: 1 }],
        formats: [{ format: 'epub', count: 1 }],
        languages: [{ language: 'fr', count: 1 }],
      }),
      ...providerOverrides,
    };

    const storage = {
      buildCoverUrls: (key: string | null) =>
        key ? { sm: `http://cdn/${key}/200.webp`, md: `http://cdn/${key}/400.webp`, lg: `http://cdn/${key}/800.webp` } : null,
    };

    const cache = {
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue(undefined),
      incrWithTtl: jest.fn().mockResolvedValue(1),
    };

    const config = {
      env: { LENDING_ENABLED: false },
    };

    const service = new SearchService(
      provider,
      storage as never,
      cache as never,
      config as never,
    );

    return { service, provider };
  };

  it('returns only safe card fields and never leaks coverKey, fileKey, or checksum', async () => {
    const { service } = makeService();
    const res = await service.search({ q: 'Miserables', limit: 20 });

    expect(res.data).toHaveLength(1);
    const card = res.data[0] as Record<string, unknown>;
    expect(card.title).toBe('Les Misérables');
    expect(card.coverUrls).toBeDefined();
    expect(card.coverKey).toBeUndefined();
    expect(card.fileKey).toBeUndefined();
    expect(card.fileChecksum).toBeUndefined();
  });

  it('surfaces trigram typo fallback and didYouMean suggestion when FTS has few matches', async () => {
    const { service } = makeService({
      searchBooks: jest.fn().mockResolvedValue({
        rows: [samplePublishedRow({ title: 'Frankenstein' })],
        usedTrigramFallback: true,
        didYouMean: 'Frankenstein',
      }),
    });

    const res = await service.search({ q: 'Frankenstien', limit: 10 });
    expect(res.meta.usedTrigramFallback).toBe(true);
    expect(res.meta.didYouMean).toBe('Frankenstein');
    expect(res.data[0].title).toBe('Frankenstein');
  });

  it('preserves ranking order and produces a stable nextCursor when more items exist', async () => {
    const { service } = makeService({
      searchBooks: jest.fn().mockResolvedValue({
        rows: [
          samplePublishedRow({ id: '11111111-1111-4111-8111-111111111111', title: 'Exact Title Match', rank: 0.99 }),
          samplePublishedRow({ id: '22222222-2222-4222-8222-222222222222', title: 'Description Match', rank: 0.35 }),
        ],
        usedTrigramFallback: false,
        didYouMean: null,
      }),
    });

    const res = await service.search({ q: 'Match', limit: 1 });
    expect(res.data).toHaveLength(1);
    expect(res.data[0].title).toBe('Exact Title Match');
    expect(res.meta.nextCursor).toEqual(expect.any(String));
  });
});
