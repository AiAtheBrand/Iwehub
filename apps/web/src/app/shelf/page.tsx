'use client';

import { AlertCircle, BookMarked, BookOpen, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { apiFetch, CoverUrls } from '../../lib/api';

interface ShelfRow {
  id: string;
  bookId: string;
  status: 'saved' | 'reading' | 'finished';
  available: boolean;
  unavailableMessage: string | null;
  book: {
    id: string;
    title: string;
    subtitle: string | null;
    format: string;
    coverUrls: CoverUrls | null;
    authors: Array<{ id: string; name: string }>;
  };
}

export default function PersonalShelfPage() {
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();
  const [statusFilter, setStatusFilter] = useState<'' | 'reading' | 'saved' | 'finished'>('');
  const [items, setItems] = useState<ShelfRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!authLoading && !user) {
      router.replace('/login?next=/shelf');
    }
  }, [authLoading, user, router]);

  useEffect(() => {
    if (!user) return;
    setLoading(true);
    const qs = statusFilter ? `?status=${statusFilter}` : '';
    apiFetch<{ data: ShelfRow[] }>(`/me/shelf${qs}`)
      .then((res) => setItems(res.data))
      .catch(() => undefined)
      .finally(() => setLoading(false));
  }, [user, statusFilter]);

  async function handleRemove(bookId: string) {
    await apiFetch(`/me/shelf/${bookId}`, { method: 'DELETE' });
    setItems((prev) => prev.filter((item) => item.bookId !== bookId));
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-slate-900">
            <BookMarked className="h-6 w-6 text-blue-800" />
            My Personal Shelf
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Books you have saved, started reading, or finished.
          </p>
        </div>

        <div className="flex gap-1.5 rounded-xl border border-slate-200 bg-white p-1">
          {(
            [
              { value: '', label: 'All' },
              { value: 'reading', label: 'Reading' },
              { value: 'saved', label: 'Saved' },
              { value: 'finished', label: 'Finished' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.label}
              type="button"
              onClick={() => setStatusFilter(tab.value)}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                statusFilter === tab.value
                  ? 'bg-blue-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-32 animate-pulse rounded-xl bg-slate-100" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="mt-10 rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center">
          <BookOpen className="mx-auto h-10 w-10 text-slate-400" />
          <p className="mt-3 text-sm font-medium text-slate-700">Your shelf is currently empty.</p>
          <Link
            href="/"
            className="mt-4 inline-block rounded-xl bg-blue-900 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800"
          >
            Browse Catalog
          </Link>
        </div>
      ) : (
        <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((item) => (
            <div
              key={item.id}
              className={`flex gap-4 rounded-xl border p-4 shadow-xs ${
                item.available
                  ? 'border-slate-200 bg-white'
                  : 'border-slate-200 bg-slate-100/80 opacity-85'
              }`}
            >
              <div className="flex h-24 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-blue-950 text-white">
                {item.available && item.book.coverUrls?.sm ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={item.book.coverUrls.sm} alt="" className="h-full w-full object-cover" />
                ) : (
                  <BookOpen className="h-6 w-6 opacity-70" />
                )}
              </div>

              <div className="flex min-w-0 flex-1 flex-col">
                <span className="w-fit rounded bg-slate-100 px-2 py-0.5 text-[11px] font-semibold capitalize text-slate-700">
                  {item.status}
                </span>
                <h2 className="mt-1 truncate text-sm font-bold text-slate-900">
                  {item.book.title}
                </h2>
                <p className="truncate text-xs text-slate-600">
                  {item.book.authors.map((a) => a.name).join(', ') || 'Unknown Author'}
                </p>

                {!item.available ? (
                  <p className="mt-auto flex items-center gap-1 pt-2 text-xs font-medium text-amber-800">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    {item.unavailableMessage || 'This book is no longer available'}
                  </p>
                ) : (
                  <div className="mt-auto flex items-center gap-3 pt-2">
                    <Link
                      href={`/books/${item.bookId}/read`}
                      className="text-xs font-semibold text-blue-800 hover:underline"
                    >
                      Read now
                    </Link>
                    <Link
                      href={`/books/${item.bookId}`}
                      className="text-xs font-medium text-slate-600 hover:underline"
                    >
                      Details
                    </Link>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => handleRemove(item.bookId)}
                aria-label={`Remove ${item.book.title} from shelf`}
                className="self-start rounded p-1.5 text-slate-400 hover:bg-slate-200 hover:text-red-700"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
