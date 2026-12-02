'use client';

import {
  ArrowLeft,
  BookMarked,
  BookOpen,
  Check,
  Download,
  Star,
  Trash2,
} from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { FormEvent, useEffect, useState } from 'react';
import { useAuth } from '../../../context/AuthContext';
import { apiFetch, BookDetail } from '../../../lib/api';

interface ReviewItem {
  id: string;
  bookId: string;
  rating: number;
  body: string | null;
  author: { id: string; displayName: string };
  createdAt: string;
}

export default function BookDetailPage() {
  const params = useParams<{ id: string }>();
  const bookId = params?.id ?? '';
  const router = useRouter();
  const { user } = useAuth();

  const [book, setBook] = useState<BookDetail | null>(null);
  const [reviews, setReviews] = useState<ReviewItem[]>([]);
  const [shelfStatus, setShelfStatus] = useState<'saved' | 'reading' | 'finished' | ''>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  const [rating, setRating] = useState(5);
  const [reviewBody, setReviewBody] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);

  useEffect(() => {
    if (!bookId) return;
    setLoading(true);
    Promise.all([
      apiFetch<BookDetail>(`/books/${bookId}`),
      apiFetch<{ data: ReviewItem[] }>(`/books/${bookId}/reviews`),
    ])
      .then(([b, r]) => {
        setBook(b);
        setReviews(r.data);
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Book not found');
      })
      .finally(() => setLoading(false));
  }, [bookId]);

  useEffect(() => {
    if (!user || !bookId) return;
    apiFetch<{ data: Array<{ bookId: string; status: 'saved' | 'reading' | 'finished' }> }>(
      '/me/shelf?limit=50',
    )
      .then((res) => {
        const match = res.data.find((i) => i.bookId === bookId);
        if (match) setShelfStatus(match.status);
      })
      .catch(() => undefined);
  }, [user, bookId]);

  async function handleShelfChange(nextStatus: 'saved' | 'reading' | 'finished' | 'remove') {
    if (!user) {
      router.push('/login');
      return;
    }
    setActionMessage(null);
    try {
      if (nextStatus === 'remove') {
        await apiFetch(`/me/shelf/${bookId}`, { method: 'DELETE' });
        setShelfStatus('');
        setActionMessage('Removed from your shelf.');
      } else {
        await apiFetch(`/me/shelf/${bookId}`, {
          method: 'PUT',
          body: JSON.stringify({ status: nextStatus }),
        });
        setShelfStatus(nextStatus);
        setActionMessage(`Saved on your shelf as "${nextStatus}".`);
      }
    } catch (err) {
      setActionMessage(err instanceof Error ? err.message : 'Could not update shelf');
    }
  }

  async function handleDownload() {
    if (!user) {
      router.push('/login');
      return;
    }
    try {
      const signed = await apiFetch<{ url: string }>(
        `/books/${bookId}/read-url?disposition=attachment`,
      );
      window.open(signed.url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      setActionMessage(err instanceof Error ? err.message : 'Download unavailable');
    }
  }

  async function handleSubmitReview(e: FormEvent) {
    e.preventDefault();
    if (!user) return;
    setSubmittingReview(true);
    setActionMessage(null);
    try {
      const created = await apiFetch<ReviewItem>(`/books/${bookId}/reviews`, {
        method: 'POST',
        body: JSON.stringify({ rating, body: reviewBody }),
      });
      setReviews((prev) => [created, ...prev]);
      setReviewBody('');
      const updatedBook = await apiFetch<BookDetail>(`/books/${bookId}`);
      setBook(updatedBook);
    } catch (err) {
      setActionMessage(err instanceof Error ? err.message : 'Could not submit review');
    } finally {
      setSubmittingReview(false);
    }
  }

  async function handleDeleteOwnReview(reviewId: string) {
    try {
      await apiFetch(`/books/${bookId}/reviews/${reviewId}`, { method: 'DELETE' });
      setReviews((prev) => prev.filter((r) => r.id !== reviewId));
      const updatedBook = await apiFetch<BookDetail>(`/books/${bookId}`);
      setBook(updatedBook);
    } catch (err) {
      setActionMessage(err instanceof Error ? err.message : 'Could not delete review');
    }
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
        <div className="h-80 animate-pulse rounded-2xl bg-slate-100" />
      </div>
    );
  }

  if (error || !book) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-12 text-center">
        <p className="text-base font-medium text-slate-700">
          {error || 'This book is no longer available.'}
        </p>
        <Link href="/" className="mt-4 inline-block text-sm font-semibold text-blue-800 underline">
          Return to Catalog
        </Link>
      </div>
    );
  }

  const myExistingReview = user ? reviews.find((r) => r.author.id === user.id) : undefined;

  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 sm:py-10">
      <Link
        href="/"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to Catalog
      </Link>

      <div className="mt-6 grid grid-cols-1 gap-8 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs md:grid-cols-[240px_1fr] sm:p-8">
        <div className="mx-auto w-48 overflow-hidden rounded-xl border border-slate-200 bg-slate-100 md:w-full">
          {book.coverUrls?.lg ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={book.coverUrls.lg}
              alt={`Cover of ${book.title}`}
              className="aspect-[2/3] w-full object-cover"
            />
          ) : (
            <div className="flex aspect-[2/3] flex-col items-center justify-center gap-2 bg-gradient-to-br from-blue-950 to-slate-800 p-4 text-center text-white">
              <BookOpen className="h-10 w-10 opacity-80" />
              <span className="text-sm font-semibold">{book.title}</span>
            </div>
          )}
        </div>

        <div className="flex flex-col">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md bg-blue-50 px-2.5 py-0.5 text-xs font-semibold uppercase text-blue-900">
              {book.format}
            </span>
            {book.categories.map((cat) => (
              <Link
                key={cat.id}
                href={`/categories/${cat.slug}`}
                className="rounded-full border border-slate-200 px-2.5 py-0.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
              >
                {cat.name}
              </Link>
            ))}
          </div>

          <h1 className="mt-3 text-2xl font-bold text-slate-900 sm:text-3xl">{book.title}</h1>
          {book.subtitle && <p className="mt-1 text-base text-slate-600">{book.subtitle}</p>}

          <p className="mt-2 text-sm font-medium text-slate-700">
            By{' '}
            {book.authors.length > 0
              ? book.authors.map((a) => a.name).join(', ')
              : 'Unknown Author'}
          </p>

          <div className="mt-3 flex flex-wrap items-center gap-4 text-sm text-slate-600">
            <span className="inline-flex items-center gap-1 font-semibold text-amber-600">
              <Star className="h-4 w-4 fill-amber-400 text-amber-400" />
              {book.ratingCount > 0
                ? `${book.avgRating.toFixed(1)} (${book.ratingCount} reviews)`
                : 'No ratings yet'}
            </span>
            {book.publishedYear && <span>Published {book.publishedYear}</span>}
            {book.pageCount && <span>{book.pageCount} pages</span>}
            {book.isbn && <span>ISBN {book.isbn}</span>}
          </div>

          {book.description && (
            <p className="mt-5 whitespace-pre-line text-sm leading-relaxed text-slate-700">
              {book.description}
            </p>
          )}

          {/* Actions */}
          <div className="mt-6 flex flex-wrap items-center gap-3 pt-2">
            <Link
              href={user ? `/books/${book.id}/read` : `/login?next=/books/${book.id}/read`}
              className="inline-flex items-center gap-2 rounded-xl bg-blue-900 px-5 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-blue-800"
            >
              <BookOpen className="h-4 w-4" />
              Read in Browser
            </Link>

            {book.accessType === 'download' && (
              <button
                type="button"
                onClick={handleDownload}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50"
              >
                <Download className="h-4 w-4" />
                Download
              </button>
            )}

            <div className="flex items-center gap-2">
              <BookMarked className="h-4 w-4 text-slate-500" />
              <label htmlFor="shelf-status" className="sr-only">
                Shelf status
              </label>
              <select
                id="shelf-status"
                value={shelfStatus}
                onChange={(e) => {
                  const val = e.target.value;
                  if (!val && shelfStatus) {
                    void handleShelfChange('remove');
                  } else if (val) {
                    void handleShelfChange(val as 'saved' | 'reading' | 'finished');
                  }
                }}
                className="rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-800"
              >
                <option value="">+ Add to My Shelf</option>
                <option value="saved">Saved for Later</option>
                <option value="reading">Currently Reading</option>
                <option value="finished">Finished</option>
              </select>
            </div>
          </div>

          {actionMessage && (
            <p role="status" className="mt-3 flex items-center gap-1.5 text-xs font-medium text-blue-800">
              <Check className="h-3.5 w-3.5" />
              {actionMessage}
            </p>
          )}
        </div>
      </div>

      {/* Reviews Section */}
      <section aria-labelledby="reviews-heading" className="mt-10 rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
        <h2 id="reviews-heading" className="text-lg font-bold text-slate-900">
          Member Reviews ({reviews.length})
        </h2>

        {user && !myExistingReview && (
          <div className="mt-4 border-b border-slate-100 pb-6">
            {!user.emailVerifiedAt ? (
              <p className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-900">
                Verify your email address in{' '}
                <Link href="/settings" className="font-semibold underline">
                  Account Settings
                </Link>{' '}
                to post a book review. (You can read books immediately!)
              </p>
            ) : (
              <form onSubmit={handleSubmitReview} className="space-y-3">
                <div>
                  <label htmlFor="review-rating" className="block text-xs font-semibold text-slate-700">
                    Your Rating
                  </label>
                  <select
                    id="review-rating"
                    value={rating}
                    onChange={(e) => setRating(Number(e.target.value))}
                    className="mt-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                  >
                    <option value={5}>5 — Masterpiece</option>
                    <option value={4}>4 — Great read</option>
                    <option value={3}>3 — Good</option>
                    <option value={2}>2 — Fair</option>
                    <option value={1}>1 — Not for me</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="review-body" className="block text-xs font-semibold text-slate-700">
                    Review (optional)
                  </label>
                  <textarea
                    id="review-body"
                    rows={3}
                    maxLength={2000}
                    value={reviewBody}
                    onChange={(e) => setReviewBody(e.target.value)}
                    placeholder="Share your thoughts on this book..."
                    className="mt-1 w-full rounded-xl border border-slate-300 p-3 text-sm focus:border-blue-700 focus:outline-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submittingReview}
                  className="rounded-xl bg-blue-900 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  {submittingReview ? 'Posting...' : 'Post Review'}
                </button>
              </form>
            )}
          </div>
        )}

        <div className="mt-6 space-y-4">
          {reviews.length === 0 ? (
            <p className="text-sm text-slate-500">No reviews yet. Be the first to review this book!</p>
          ) : (
            reviews.map((rev) => (
              <article key={rev.id} className="rounded-xl border border-slate-100 bg-slate-50/70 p-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900">
                      {rev.author.displayName}
                    </span>
                    <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-amber-600">
                      <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                      {rev.rating}/5
                    </span>
                  </div>
                  {user?.id === rev.author.id && (
                    <button
                      type="button"
                      onClick={() => handleDeleteOwnReview(rev.id)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-red-700 hover:underline"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Delete
                    </button>
                  )}
                </div>
                {rev.body && <p className="mt-2 text-sm text-slate-700">{rev.body}</p>}
              </article>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
