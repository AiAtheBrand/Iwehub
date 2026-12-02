import { BookOpen, Star } from 'lucide-react';
import Link from 'next/link';
import { BookCardItem } from '../lib/api';

export function BookCard({ book }: { book: BookCardItem }) {
  const authorNames =
    book.authors.length > 0 ? book.authors.map((a) => a.name).join(', ') : 'Unknown Author';

  return (
    <Link
      href={`/books/${book.id}`}
      className="group flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs transition hover:-translate-y-0.5 hover:border-blue-300 hover:shadow-md focus:outline-none focus:ring-2 focus:ring-blue-700"
    >
      <div className="relative aspect-[2/3] w-full overflow-hidden bg-slate-100">
        {book.coverUrls?.md ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={book.coverUrls.md}
            alt={`Cover of ${book.title}`}
            className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
            loading="lazy"
          />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-blue-950 via-blue-900 to-slate-800 p-4 text-center text-white">
            <BookOpen className="h-8 w-8 opacity-75" />
            <span className="line-clamp-3 text-sm font-semibold">{book.title}</span>
          </div>
        )}

        <div className="absolute top-2 right-2 flex gap-1">
          <span className="rounded-md bg-slate-900/80 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-white backdrop-blur-xs">
            {book.format}
          </span>
        </div>
      </div>

      <div className="flex flex-1 flex-col p-3.5">
        <h3 className="line-clamp-2 text-sm font-semibold text-slate-900 group-hover:text-blue-900">
          {book.title}
        </h3>
        <p className="mt-1 line-clamp-1 text-xs text-slate-600">{authorNames}</p>

        <div className="mt-auto flex items-center justify-between pt-3 text-xs text-slate-500">
          <span className="inline-flex items-center gap-1 font-medium text-amber-600">
            <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
            {book.ratingCount > 0 ? `${book.avgRating.toFixed(1)} (${book.ratingCount})` : 'New'}
          </span>
          <span
            className={
              book.available
                ? 'font-medium text-emerald-700'
                : 'font-medium text-amber-700'
            }
          >
            {book.available ? 'Available' : 'Waitlist'}
          </span>
        </div>
      </div>
    </Link>
  );
}
