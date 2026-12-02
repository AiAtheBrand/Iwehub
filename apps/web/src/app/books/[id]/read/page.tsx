'use client';

import {
  ArrowLeft,
  Bookmark as BookmarkIcon,
  ChevronLeft,
  ChevronRight,
  Highlighter,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../../../../context/AuthContext';
import { apiFetch, BookDetail } from '../../../../lib/api';

interface BookmarkRow {
  id: string;
  location: string;
  label: string | null;
  createdAt: string;
}

interface HighlightRow {
  id: string;
  locationRange: string;
  text: string;
  note: string | null;
  color: string;
  createdAt: string;
}

export default function BookReaderPage() {
  const params = useParams<{ id: string }>();
  const bookId = params?.id ?? '';
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();

  const [book, setBook] = useState<BookDetail | null>(null);
  const [signedUrl, setSignedUrl] = useState<string | null>(null);
  const [format, setFormat] = useState<'epub' | 'pdf' | 'audio'>('pdf');
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(100);
  const [percent, setPercent] = useState(0);

  const [bookmarks, setBookmarks] = useState<BookmarkRow[]>([]);
  const [highlights, setHighlights] = useState<HighlightRow[]>([]);
  const [activeDrawer, setActiveDrawer] = useState<'bookmarks' | 'highlights' | null>(null);

  const [bookmarkLabel, setBookmarkLabel] = useState('');
  const [hlText, setHlText] = useState('');
  const [hlNote, setHlNote] = useState('');
  const [hlColor, setHlColor] = useState<'yellow' | 'green' | 'blue' | 'pink' | 'purple'>('yellow');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [syncState, setSyncState] = useState<'saved' | 'syncing' | 'retrying'>('saved');

  const pendingProgressRef = useRef<{ location: string; percent: number; clientUpdatedAt: string } | null>(null);

  useEffect(() => {
    if (!authLoading && !user) {
      router.replace(`/login?next=/books/${bookId}/read`);
    }
  }, [authLoading, user, router, bookId]);

  useEffect(() => {
    if (!user || !bookId) return;
    setLoading(true);
    setError(null);

    Promise.all([
      apiFetch<BookDetail>(`/books/${bookId}`),
      apiFetch<{ url: string; expiresAt: string; format: 'epub' | 'pdf' | 'audio' }>(
        `/books/${bookId}/read-url?disposition=inline`,
      ),
      apiFetch<{ data: BookmarkRow[] }>(`/books/${bookId}/bookmarks`),
      apiFetch<{ data: HighlightRow[] }>(`/books/${bookId}/highlights`),
      apiFetch<{ location: string; percent: number }>(`/books/${bookId}/progress`).catch(() => null),
    ])
      .then(([bookData, readRes, bmRes, hlRes, prog]) => {
        setBook(bookData);
        setSignedUrl(readRes.url);
        setFormat(readRes.format);
        const pages = bookData.pageCount && bookData.pageCount > 0 ? bookData.pageCount : 100;
        setTotalPages(pages);
        setBookmarks(bmRes.data);
        setHighlights(hlRes.data);

        if (prog) {
          setPercent(prog.percent);
          const pageMatch = prog.location.match(/^page:(\d+)$/);
          if (pageMatch) {
            setCurrentPage(Number(pageMatch[1]));
          } else {
            setCurrentPage(Math.max(1, Math.round((prog.percent / 100) * pages)));
          }
        }
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Unable to open book reader');
      })
      .finally(() => setLoading(false));
  }, [user, bookId]);

  const flushProgress = useCallback(async () => {
    const payload = pendingProgressRef.current;
    if (!payload || !bookId) return;
    setSyncState('syncing');
    try {
      await apiFetch(`/books/${bookId}/progress`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      pendingProgressRef.current = null;
      setSyncState('saved');
    } catch {
      // Retry once after 3s per reading-features skill
      setSyncState('retrying');
      window.setTimeout(() => {
        if (pendingProgressRef.current) {
          void apiFetch(`/books/${bookId}/progress`, {
            method: 'PUT',
            body: JSON.stringify(pendingProgressRef.current),
          })
            .then(() => {
              pendingProgressRef.current = null;
              setSyncState('saved');
            })
            .catch(() => undefined);
        }
      }, 3000);
    }
  }, [bookId]);

  // Debounce progress writes by 5 seconds + flush on visibilitychange / pagehide
  useEffect(() => {
    const onVisibilityOrHide = () => {
      if (document.visibilityState === 'hidden') {
        void flushProgress();
      }
    };
    window.addEventListener('visibilitychange', onVisibilityOrHide);
    window.addEventListener('pagehide', onVisibilityOrHide);
    return () => {
      window.removeEventListener('visibilitychange', onVisibilityOrHide);
      window.removeEventListener('pagehide', onVisibilityOrHide);
    };
  }, [flushProgress]);

  function updateReadingPage(nextPage: number) {
    const clamped = Math.min(Math.max(1, nextPage), totalPages);
    const nextPercent = Number(((clamped / totalPages) * 100).toFixed(1));
    setCurrentPage(clamped);
    setPercent(nextPercent);

    pendingProgressRef.current = {
      location: `page:${clamped}`,
      percent: nextPercent,
      clientUpdatedAt: new Date().toISOString(),
    };
  }

  useEffect(() => {
    if (!pendingProgressRef.current) return;
    const timer = window.setTimeout(() => {
      void flushProgress();
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [currentPage, percent, flushProgress]);

  async function handleAddBookmark(e: FormEvent) {
    e.preventDefault();
    const created = await apiFetch<BookmarkRow>(`/books/${bookId}/bookmarks`, {
      method: 'POST',
      body: JSON.stringify({
        location: `page:${currentPage}`,
        label: bookmarkLabel || `Page ${currentPage}`,
      }),
    });
    setBookmarks((prev) => [created, ...prev]);
    setBookmarkLabel('');
  }

  async function handleDeleteBookmark(id: string) {
    await apiFetch(`/books/${bookId}/bookmarks/${id}`, { method: 'DELETE' });
    setBookmarks((prev) => prev.filter((b) => b.id !== id));
  }

  async function handleAddHighlight(e: FormEvent) {
    e.preventDefault();
    if (!hlText.trim()) return;
    const created = await apiFetch<HighlightRow>(`/books/${bookId}/highlights`, {
      method: 'POST',
      body: JSON.stringify({
        locationRange: `page:${currentPage}`,
        text: hlText,
        note: hlNote || undefined,
        color: hlColor,
      }),
    });
    setHighlights((prev) => [created, ...prev]);
    setHlText('');
    setHlNote('');
  }

  async function handleDeleteHighlight(id: string) {
    await apiFetch(`/books/${bookId}/highlights/${id}`, { method: 'DELETE' });
    setHighlights((prev) => prev.filter((h) => h.id !== id));
  }

  if (loading || authLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-900 text-slate-200">
        Opening secure book stream...
      </div>
    );
  }

  if (error || !book || !signedUrl) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-slate-900 p-6 text-center text-white">
        <p className="text-base font-medium">{error || 'This book is no longer available.'}</p>
        <Link
          href={`/books/${bookId}`}
          className="rounded-xl bg-blue-700 px-4 py-2 text-sm font-semibold hover:bg-blue-600"
        >
          Back to Book Page
        </Link>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col bg-slate-900 text-slate-100">
      {/* Reader Top Bar */}
      <header className="flex items-center justify-between border-b border-slate-800 bg-slate-950 px-4 py-2.5">
        <div className="flex items-center gap-3 min-w-0">
          <Link
            href={`/books/${bookId}`}
            onClick={() => void flushProgress()}
            className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
          >
            <ArrowLeft className="h-4 w-4" />
            Exit
          </Link>
          <h1 className="truncate text-sm font-semibold text-white">{book.title}</h1>
        </div>

        <div className="flex items-center gap-2">
          <span className="hidden text-xs text-slate-400 sm:inline">
            {syncState === 'syncing'
              ? 'Saving position...'
              : syncState === 'retrying'
                ? 'Retrying sync...'
                : `${Math.round(percent)}% read`}
          </span>

          <button
            type="button"
            onClick={() => setActiveDrawer(activeDrawer === 'bookmarks' ? null : 'bookmarks')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${
              activeDrawer === 'bookmarks'
                ? 'bg-blue-700 text-white'
                : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
            }`}
          >
            <BookmarkIcon className="h-3.5 w-3.5" />
            Bookmarks ({bookmarks.length})
          </button>

          <button
            type="button"
            onClick={() => setActiveDrawer(activeDrawer === 'highlights' ? null : 'highlights')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${
              activeDrawer === 'highlights'
                ? 'bg-blue-700 text-white'
                : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
            }`}
          >
            <Highlighter className="h-3.5 w-3.5" />
            Notes ({highlights.length})
          </button>
        </div>
      </header>

      {/* Main Viewport + Optional Drawer */}
      <div className="relative flex flex-1 overflow-hidden">
        <div className="flex flex-1 flex-col overflow-hidden">
          {format === 'pdf' ? (
            <iframe
              title={book.title}
              src={`${signedUrl}#page=${currentPage}`}
              className="h-full w-full flex-1 bg-slate-800"
            />
          ) : (
            <div className="mx-auto flex h-full w-full max-w-3xl flex-1 flex-col items-center justify-center p-6 text-center">
              <iframe
                title={book.title}
                src={signedUrl}
                className="h-full w-full rounded-xl border border-slate-800 bg-white text-slate-900"
              />
            </div>
          )}

          {/* Bottom Position & Progress Bar */}
          <footer className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-800 bg-slate-950 px-4 py-2.5 text-xs">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => updateReadingPage(currentPage - 1)}
                disabled={currentPage <= 1}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 hover:bg-slate-700 disabled:opacity-40"
              >
                <ChevronLeft className="h-4 w-4" />
                Prev
              </button>
              <span className="font-medium text-slate-300">
                Page {currentPage} of {totalPages}
              </span>
              <button
                type="button"
                onClick={() => updateReadingPage(currentPage + 1)}
                disabled={currentPage >= totalPages}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 hover:bg-slate-700 disabled:opacity-40"
              >
                Next
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>

            <div className="flex flex-1 items-center gap-3 max-w-md">
              <label htmlFor="reader-scrubber" className="sr-only">
                Reading progress
              </label>
              <input
                id="reader-scrubber"
                type="range"
                min={1}
                max={totalPages}
                value={currentPage}
                onChange={(e) => updateReadingPage(Number(e.target.value))}
                className="w-full accent-blue-500"
              />
              <span className="w-10 text-right font-semibold">{Math.round(percent)}%</span>
            </div>
          </footer>
        </div>

        {/* Side Drawer for Bookmarks or Highlights */}
        {activeDrawer && (
          <aside className="w-full max-w-sm overflow-y-auto border-l border-slate-800 bg-slate-950 p-4 sm:w-80">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h2 className="text-sm font-bold text-white">
                {activeDrawer === 'bookmarks' ? 'Bookmarks' : 'Highlights & Notes'}
              </h2>
              <button
                type="button"
                onClick={() => setActiveDrawer(null)}
                aria-label="Close panel"
                className="rounded p-1 text-slate-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {activeDrawer === 'bookmarks' ? (
              <div className="mt-4 space-y-4">
                <form onSubmit={handleAddBookmark} className="flex gap-2">
                  <input
                    type="text"
                    value={bookmarkLabel}
                    onChange={(e) => setBookmarkLabel(e.target.value)}
                    placeholder={`Bookmark page ${currentPage}...`}
                    maxLength={500}
                    className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-white"
                  />
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1 rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-600"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add
                  </button>
                </form>

                <ul className="space-y-2">
                  {bookmarks.map((bm) => (
                    <li
                      key={bm.id}
                      className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-900 p-2.5 text-xs"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          const m = bm.location.match(/^page:(\d+)$/);
                          if (m) updateReadingPage(Number(m[1]));
                        }}
                        className="text-left font-medium text-blue-300 hover:underline"
                      >
                        {bm.label || bm.location}
                        <span className="block text-[11px] text-slate-500">{bm.location}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteBookmark(bm.id)}
                        aria-label="Delete bookmark"
                        className="text-slate-500 hover:text-red-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <div className="mt-4 space-y-4">
                <form onSubmit={handleAddHighlight} className="space-y-2.5">
                  <textarea
                    rows={2}
                    required
                    maxLength={5000}
                    value={hlText}
                    onChange={(e) => setHlText(e.target.value)}
                    placeholder="Quoted passage..."
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 p-2.5 text-xs text-white"
                  />
                  <input
                    type="text"
                    maxLength={5000}
                    value={hlNote}
                    onChange={(e) => setHlNote(e.target.value)}
                    placeholder="Optional personal note..."
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-white"
                  />
                  <div className="flex items-center justify-between">
                    <div className="flex gap-1.5">
                      {(['yellow', 'green', 'blue', 'pink', 'purple'] as const).map((c) => (
                        <button
                          key={c}
                          type="button"
                          onClick={() => setHlColor(c)}
                          aria-label={`Highlight color ${c}`}
                          className={`h-5 w-5 rounded-full border-2 ${
                            hlColor === c ? 'border-white' : 'border-transparent'
                          }`}
                          style={{ backgroundColor: c === 'pink' ? '#f472b6' : c }}
                        />
                      ))}
                    </div>
                    <button
                      type="submit"
                      className="rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-600"
                    >
                      Save Note
                    </button>
                  </div>
                </form>

                <ul className="space-y-2.5">
                  {highlights.map((hl) => (
                    <li
                      key={hl.id}
                      className="rounded-lg border border-slate-800 bg-slate-900 p-3 text-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <blockquote className="border-l-2 border-amber-400 pl-2 italic text-slate-200">
                          “{hl.text}”
                        </blockquote>
                        <button
                          type="button"
                          onClick={() => handleDeleteHighlight(hl.id)}
                          aria-label="Delete highlight"
                          className="text-slate-500 hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      {hl.note && <p className="mt-1.5 text-slate-400">{hl.note}</p>}
                      <span className="mt-1 block text-[10px] text-slate-500">
                        {hl.locationRange}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
