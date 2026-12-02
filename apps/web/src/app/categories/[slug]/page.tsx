'use client';

import { ArrowLeft, BookOpen } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { BookCard } from '../../../components/BookCard';
import { apiFetch, BookCardItem } from '../../../lib/api';

export default function CategoryBrowsePage() {
  const params = useParams<{ slug: string }>();
  const slug = params?.slug ?? '';
  const [categoryName, setCategoryName] = useState(slug);
  const [books, setBooks] = useState<BookCardItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!slug) return;
    setLoading(true);
    apiFetch<{
      category: { id: string; name: string; slug: string };
      data: BookCardItem[];
    }>(`/categories/${encodeURIComponent(slug)}/books`)
      .then((res) => {
        setCategoryName(res.category.name);
        setBooks(res.data);
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Category not found');
      })
      .finally(() => setLoading(false));
  }, [slug]);

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <Link
        href="/"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to Catalog
      </Link>

      <h1 className="mt-4 text-2xl font-bold text-slate-900">{categoryName}</h1>

      {error && (
        <div role="alert" className="mt-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          {error}
        </div>
      )}

      {loading ? (
        <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="aspect-[2/3] animate-pulse rounded-xl bg-slate-100" />
          ))}
        </div>
      ) : books.length === 0 ? (
        <div className="mt-8 rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center">
          <BookOpen className="mx-auto h-10 w-10 text-slate-400" />
          <p className="mt-3 text-sm text-slate-600">No published books in this category yet.</p>
        </div>
      ) : (
        <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
          {books.map((book) => (
            <BookCard key={book.id} book={book} />
          ))}
        </div>
      )}
    </div>
  );
}
