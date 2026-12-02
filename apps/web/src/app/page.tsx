'use client';

import { BookOpen, Clock, Search, SlidersHorizontal, Sparkles, X } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { BookCard } from '../components/BookCard';
import { useAuth } from '../context/AuthContext';
import { apiFetch, BookCardItem, CategoryNode } from '../lib/api';

interface SuggestItem {
  type: 'book' | 'author';
  id: string;
  text: string;
  subtitle?: string | null;
}

interface ContinueReadingItem {
  bookId: string;
  location: string;
  percent: number;
  updatedAt: string;
  book: {
    id: string;
    title: string;
    format: string;
    coverUrls: { sm: string; md: string; lg: string } | null;
    authors: Array<{ id: string; name: string }>;
  };
}

export default function CatalogHomePage() {
  const { user } = useAuth();
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [category, setCategory] = useState('');
  const [format, setFormat] = useState('');
  const [minRating, setMinRating] = useState('');
  const [sort, setSort] = useState<'relevance' | 'newest' | 'rating' | 'popularity'>('newest');

  const [books, setBooks] = useState<BookCardItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [didYouMean, setDidYouMean] = useState<string | null>(null);
  const [categories, setCategories] = useState<CategoryNode[]>([]);
  const [continueReading, setContinueReading] = useState<ContinueReadingItem[]>([]);
  const [suggestions, setSuggestions] = useState<SuggestItem[]>([]);
  const [showSuggest, setShowSuggest] = useState(false);

  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const searchAbortRef = useRef<AbortController | null>(null);
  const suggestAbortRef = useRef<AbortController | null>(null);

  // Debounce search text by 250ms per catalog-search skill
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const trimmed = query.trim();
      setDebouncedQuery(trimmed);
      if (trimmed) {
        setSort((prev) => (prev === 'newest' ? 'relevance' : prev));
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [query]);

  // Autocomplete suggestions (<100ms endpoint, cancelling stale requests)
  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setSuggestions([]);
      return;
    }

    suggestAbortRef.current?.abort();
    const controller = new AbortController();
    suggestAbortRef.current = controller;

    apiFetch<{ data: SuggestItem[] }>(`/search/suggest?q=${encodeURIComponent(trimmed)}`, {
      signal: controller.signal,
    })
      .then((res) => setSuggestions(res.data))
      .catch(() => {
        // Ignore aborted or transient suggest errors
      });

    return () => controller.abort();
  }, [query]);

  // Load categories once
  useEffect(() => {
    apiFetch<{ data: CategoryNode[] }>('/categories')
      .then((res) => setCategories(res.data))
      .catch(() => undefined);
  }, []);

  // Load Continue Reading strip when signed in
  useEffect(() => {
    if (!user) {
      setContinueReading([]);
      return;
    }
    apiFetch<{ data: ContinueReadingItem[] }>('/me/continue-reading')
      .then((res) => setContinueReading(res.data))
      .catch(() => undefined);
  }, [user]);

  // Main catalog search cancelling stale requests
  useEffect(() => {
    searchAbortRef.current?.abort();
    const controller = new AbortController();
    searchAbortRef.current = controller;

    setLoading(true);
    setError(null);

    const params = new URLSearchParams();
    if (debouncedQuery) params.set('q', debouncedQuery);
    if (category) params.set('category', category);
    if (format) params.set('format', format);
    if (minRating) params.set('minRating', minRating);
    params.set('sort', sort);
    params.set('limit', '20');

    apiFetch<{
      data: BookCardItem[];
      meta: { nextCursor: string | null; didYouMean?: string | null };
    }>(`/search?${params.toString()}`, { signal: controller.signal })
      .then((res) => {
        setBooks(res.data);
        setNextCursor(res.meta.nextCursor);
        setDidYouMean(res.meta.didYouMean ?? null);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setError(err instanceof Error ? err.message : 'Unable to load catalog');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [debouncedQuery, category, format, minRating, sort]);

  async function handleLoadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const params = new URLSearchParams();
      if (debouncedQuery) params.set('q', debouncedQuery);
      if (category) params.set('category', category);
      if (format) params.set('format', format);
      if (minRating) params.set('minRating', minRating);
      params.set('sort', sort);
      params.set('limit', '20');
      params.set('cursor', nextCursor);

      const res = await apiFetch<{
        data: BookCardItem[];
        meta: { nextCursor: string | null };
      }>(`/search?${params.toString()}`);

      setBooks((prev) => [...prev, ...res.data]);
      setNextCursor(res.meta.nextCursor);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load more books');
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
      {/* Hero & Search */}
      <section className="rounded-2xl bg-gradient-to-br from-blue-950 via-blue-900 to-slate-900 p-6 text-white shadow-sm sm:p-8">
        <div className="max-w-2xl">
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
            Read freely, anywhere on any device
          </h1>
          <p className="mt-2 text-sm text-blue-100 sm:text-base">
            Explore curated books by title, author, subject, or ISBN — and pick up right where you left off.
          </p>
        </div>

        <div className="relative mt-5 max-w-2xl">
          <label htmlFor="catalog-search" className="sr-only">
            Search books by title, author, subject, or ISBN
          </label>
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-3.5 h-5 w-5 text-slate-400" />
            <input
              id="catalog-search"
              type="search"
              value={query}
              onFocus={() => setShowSuggest(true)}
              onBlur={() => window.setTimeout(() => setShowSuggest(false), 180)}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search title, author, subject, or ISBN..."
              maxLength={200}
              className="w-full rounded-xl bg-white py-3 pr-10 pl-11 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-400"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="absolute right-3 rounded-md p-1 text-slate-400 hover:text-slate-700"
                aria-label="Clear search"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          {showSuggest && suggestions.length > 0 && (
            <ul
              role="listbox"
              className="absolute z-20 mt-1.5 w-full overflow-hidden rounded-xl border border-slate-200 bg-white py-1 text-slate-900 shadow-lg"
            >
              {suggestions.map((item) => (
                <li key={`${item.type}-${item.id}`}>
                  {item.type === 'book' ? (
                    <Link
                      href={`/books/${item.id}`}
                      className="flex items-center justify-between px-4 py-2.5 text-sm hover:bg-slate-50"
                    >
                      <span className="font-medium text-slate-900">{item.text}</span>
                      <span className="rounded bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-800">
                        Book
                      </span>
                    </Link>
                  ) : (
                    <button
                      type="button"
                      onMouseDown={() => {
                        setQuery(item.text);
                        setShowSuggest(false);
                      }}
                      className="flex w-full items-center justify-between px-4 py-2.5 text-left text-sm hover:bg-slate-50"
                    >
                      <span className="font-medium text-slate-900">{item.text}</span>
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                        Author
                      </span>
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {/* Continue Reading Section */}
      {continueReading.length > 0 && !debouncedQuery && (
        <section aria-labelledby="continue-reading-heading" className="mt-8">
          <div className="flex items-center justify-between">
            <h2
              id="continue-reading-heading"
              className="flex items-center gap-2 text-lg font-semibold text-slate-900"
            >
              <Clock className="h-5 w-5 text-blue-800" />
              Continue Reading
            </h2>
            <Link href="/shelf" className="text-sm font-medium text-blue-800 hover:underline">
              View shelf
            </Link>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {continueReading.slice(0, 3).map((item) => (
              <Link
                key={item.bookId}
                href={`/books/${item.bookId}/read`}
                className="flex items-center gap-3.5 rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs transition hover:border-blue-300 hover:shadow-sm"
              >
                <div className="flex h-16 w-12 shrink-0 items-center justify-center overflow-hidden rounded-md bg-blue-950 text-white">
                  {item.book.coverUrls?.sm ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={item.book.coverUrls.sm}
                      alt=""
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <BookOpen className="h-5 w-5 opacity-80" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-slate-900">{item.book.title}</p>
                  <p className="truncate text-xs text-slate-500">
                    {item.book.authors.map((a) => a.name).join(', ') || 'Unknown Author'}
                  </p>
                  <div className="mt-2 flex items-center gap-2">
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full rounded-full bg-blue-800"
                        style={{ width: `${Math.min(100, Math.round(item.percent))}%` }}
                      />
                    </div>
                    <span className="text-xs font-medium text-slate-600">
                      {Math.round(item.percent)}%
                    </span>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Category Pills & Filter Controls */}
      <section aria-label="Catalog filters" className="mt-8 space-y-4">
        {categories.length > 0 && (
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            <button
              type="button"
              onClick={() => setCategory('')}
              className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                category === ''
                  ? 'bg-blue-900 text-white'
                  : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
              }`}
            >
              All Categories
            </button>
            {categories.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setCategory(cat.slug === category ? '' : cat.slug)}
                className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                  category === cat.slug
                    ? 'bg-blue-900 text-white'
                    : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                }`}
              >
                {cat.name}
              </button>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3">
          <div className="flex flex-wrap items-center gap-2.5 text-xs sm:text-sm">
            <span className="inline-flex items-center gap-1.5 font-medium text-slate-600">
              <SlidersHorizontal className="h-4 w-4" />
              Filters:
            </span>

            <label className="sr-only" htmlFor="filter-format">
              Format
            </label>
            <select
              id="filter-format"
              value={format}
              onChange={(e) => setFormat(e.target.value)}
              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-slate-700"
            >
              <option value="">All Formats</option>
              <option value="epub">EPUB</option>
              <option value="pdf">PDF</option>
            </select>

            <label className="sr-only" htmlFor="filter-rating">
              Minimum Rating
            </label>
            <select
              id="filter-rating"
              value={minRating}
              onChange={(e) => setMinRating(e.target.value)}
              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-slate-700"
            >
              <option value="">Any Rating</option>
              <option value="4">4+ Stars</option>
              <option value="3">3+ Stars</option>
            </select>
          </div>

          <div className="flex items-center gap-2 text-xs sm:text-sm">
            <label htmlFor="sort-select" className="font-medium text-slate-600">
              Sort:
            </label>
            <select
              id="sort-select"
              value={sort}
              onChange={(e) =>
                setSort(e.target.value as 'relevance' | 'newest' | 'rating' | 'popularity')
              }
              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-slate-700"
            >
              <option value="relevance">Relevance</option>
              <option value="newest">Newest</option>
              <option value="rating">Highest Rated</option>
              <option value="popularity">Most Read</option>
            </select>
          </div>
        </div>
      </section>

      {/* Typo Fallback Banner */}
      {didYouMean && (
        <div className="mt-4 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900">
          <Sparkles className="h-4 w-4 shrink-0 text-amber-600" />
          <span>
            Did you mean{' '}
            <button
              type="button"
              onClick={() => setQuery(didYouMean)}
              className="font-semibold underline hover:text-amber-950"
            >
              {didYouMean}
            </button>
            ?
          </span>
        </div>
      )}

      {/* Error Message */}
      {error && (
        <div
          role="alert"
          className="mt-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800"
        >
          {error}
        </div>
      )}

      {/* Results Grid */}
      <section aria-label="Books catalog" className="mt-6">
        {loading ? (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
            {Array.from({ length: 10 }).map((_, idx) => (
              <div
                key={idx}
                className="aspect-[2/3] animate-pulse rounded-xl border border-slate-200 bg-slate-100"
              />
            ))}
          </div>
        ) : books.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center">
            <BookOpen className="mx-auto h-10 w-10 text-slate-400" />
            <h3 className="mt-3 text-base font-semibold text-slate-900">No matching books found</h3>
            <p className="mt-1 text-sm text-slate-500">
              Try adjusting your search keywords or clearing active filters.
            </p>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
              {books.map((book) => (
                <BookCard key={book.id} book={book} />
              ))}
            </div>

            {nextCursor && (
              <div className="mt-8 flex justify-center">
                <button
                  type="button"
                  onClick={handleLoadMore}
                  disabled={loadingMore}
                  className="rounded-xl border border-slate-300 bg-white px-6 py-2.5 text-sm font-semibold text-slate-800 shadow-xs hover:bg-slate-50 disabled:opacity-50"
                >
                  {loadingMore ? 'Loading...' : 'Load more books'}
                </button>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
