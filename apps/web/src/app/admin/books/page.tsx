'use client';

import { BookOpen, Edit3, Plus, Search, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { ConfirmDialog } from '../../../components/admin/ConfirmDialog';
import { apiFetch, CategoryNode, CoverUrls } from '../../../lib/api';

interface AdminBookListItem {
  id: string;
  title: string;
  format: 'epub' | 'pdf' | 'audio';
  status: 'draft' | 'published';
  fileStatus: 'pending' | 'uploading' | 'scanning' | 'ready' | 'failed';
  coverUrls: CoverUrls | null;
  authors: Array<{ id: string; name: string }>;
  categories: Array<{ id: string; name: string }>;
  createdAt: string;
}

export default function AdminBooksListPage() {
  const [books, setBooks] = useState<AdminBookListItem[]>([]);
  const [categories, setCategories] = useState<CategoryNode[]>([]);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [format, setFormat] = useState('');
  const [sort, setSort] = useState<'newest' | 'updated' | 'title'>('newest');
  const [nextCursor, setNextCursor] = useState<string | null>(null);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkCategory, setBulkCategory] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<AdminBookListItem | null>(null);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadBooks = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set('q', q.trim());
      if (status) params.set('status', status);
      if (categoryId) params.set('categoryId', categoryId);
      if (format) params.set('format', format);
      params.set('sort', sort);

      const res = await apiFetch<{
        data: AdminBookListItem[];
        meta: { nextCursor: string | null };
      }>(`/admin/books?${params.toString()}`);

      setBooks(res.data);
      setNextCursor(res.meta.nextCursor);
      setSelectedIds(new Set());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load books');
    } finally {
      setLoading(false);
    }
  }, [q, status, categoryId, format, sort]);

  useEffect(() => {
    void loadBooks();
  }, [loadBooks]);

  useEffect(() => {
    apiFetch<{ data: CategoryNode[] }>('/admin/categories')
      .then((res) => setCategories(res.data))
      .catch(() => undefined);
  }, []);

  async function handleTogglePublish(book: AdminBookListItem) {
    setError(null);
    try {
      const action = book.status === 'published' ? 'unpublish' : 'publish';
      await apiFetch(`/admin/books/${book.id}/${action}`, { method: 'POST' });
      await loadBooks();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to change publication state');
    }
  }

  async function handleConfirmSingleDelete() {
    if (!deleteTarget) return;
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/admin/books/${deleteTarget.id}`, { method: 'DELETE' });
      setDeleteTarget(null);
      await loadBooks();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setBusy(false);
    }
  }

  async function runBulkAction(action: 'publish' | 'unpublish' | 'change_category' | 'delete') {
    if (selectedIds.size === 0) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch<{ results: Array<{ bookId: string; success: boolean; error?: string }> }>(
        '/admin/books/bulk',
        {
          method: 'POST',
          body: JSON.stringify({
            bookIds: Array.from(selectedIds),
            action,
            ...(action === 'change_category' ? { categoryId: bulkCategory } : {}),
          }),
        },
      );
      const failures = res.results.filter((r) => !r.success);
      if (failures.length > 0) {
        setError(`${failures.length} book(s) could not be updated: ${failures[0].error}`);
      }
      setConfirmBulkDelete(false);
      await loadBooks();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk action failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Catalog Books</h1>
          <p className="text-sm text-slate-600">
            Manage metadata, upload book files, publish ready titles, or move items to Trash.
          </p>
        </div>
        <Link
          href="/admin/books/new"
          className="inline-flex items-center gap-1.5 rounded-xl bg-blue-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800"
        >
          <Plus className="h-4 w-4" />
          New Book
        </Link>
      </div>

      {/* Search & Filters */}
      <div className="grid grid-cols-1 gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-5">
        <div className="relative lg:col-span-2">
          <label htmlFor="admin-book-q" className="sr-only">
            Search books
          </label>
          <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
          <input
            id="admin-book-q"
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search title, author, ISBN..."
            className="w-full rounded-xl border border-slate-300 py-2 pr-3 pl-9 text-sm"
          />
        </div>

        <div>
          <label htmlFor="admin-filter-status" className="sr-only">
            Status
          </label>
          <select
            id="admin-filter-status"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
          >
            <option value="">All Statuses</option>
            <option value="published">Published</option>
            <option value="draft">Draft</option>
          </select>
        </div>

        <div>
          <label htmlFor="admin-filter-cat" className="sr-only">
            Category
          </label>
          <select
            id="admin-filter-cat"
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
          >
            <option value="">All Categories</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex gap-2">
          <label htmlFor="admin-filter-format" className="sr-only">
            Format
          </label>
          <select
            id="admin-filter-format"
            value={format}
            onChange={(e) => setFormat(e.target.value)}
            className="w-1/2 rounded-xl border border-slate-300 px-2.5 py-2 text-sm"
          >
            <option value="">Format</option>
            <option value="epub">EPUB</option>
            <option value="pdf">PDF</option>
          </select>

          <label htmlFor="admin-sort" className="sr-only">
            Sort
          </label>
          <select
            id="admin-sort"
            value={sort}
            onChange={(e) => setSort(e.target.value as 'newest' | 'updated' | 'title')}
            className="w-1/2 rounded-xl border border-slate-300 px-2.5 py-2 text-sm"
          >
            <option value="newest">Newest</option>
            <option value="updated">Updated</option>
            <option value="title">Title A-Z</option>
          </select>
        </div>
      </div>

      {/* Bulk Actions Bar */}
      {selectedIds.size > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm">
          <span className="font-semibold text-blue-950">{selectedIds.size} selected</span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void runBulkAction('publish')}
              className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
            >
              Publish
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void runBulkAction('unpublish')}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800"
            >
              Unpublish
            </button>
            <div className="flex items-center gap-1">
              <select
                aria-label="Bulk target category"
                value={bulkCategory}
                onChange={(e) => setBulkCategory(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
              >
                <option value="">Set category...</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={!bulkCategory || busy}
                onClick={() => void runBulkAction('change_category')}
                className="rounded-lg bg-blue-900 px-2.5 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
              >
                Apply
              </button>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmBulkDelete(true)}
              className="rounded-lg bg-red-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-800"
            >
              Delete
            </button>
          </div>
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-800">
          Error: {error}
        </div>
      )}

      {/* Horizontal-scrolling accessible table */}
      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
          <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-600">
            <tr>
              <th scope="col" className="px-4 py-3">
                <input
                  type="checkbox"
                  aria-label="Select all books on page"
                  checked={books.length > 0 && selectedIds.size === books.length}
                  onChange={(e) => {
                    if (e.target.checked) {
                      setSelectedIds(new Set(books.map((b) => b.id)));
                    } else {
                      setSelectedIds(new Set());
                    }
                  }}
                />
              </th>
              <th scope="col" className="px-4 py-3">Book</th>
              <th scope="col" className="px-4 py-3">Categories</th>
              <th scope="col" className="px-4 py-3">Status</th>
              <th scope="col" className="px-4 py-3">File</th>
              <th scope="col" className="px-4 py-3">Added</th>
              <th scope="col" className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                  Loading catalog...
                </td>
              </tr>
            ) : books.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                  No books match your current filters.
                </td>
              </tr>
            ) : (
              books.map((book) => (
                <tr key={book.id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3">
                    <input
                      type="checkbox"
                      aria-label={`Select ${book.title}`}
                      checked={selectedIds.has(book.id)}
                      onChange={(e) => {
                        const next = new Set(selectedIds);
                        if (e.target.checked) next.add(book.id);
                        else next.delete(book.id);
                        setSelectedIds(next);
                      }}
                    />
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <div className="flex h-12 w-9 shrink-0 items-center justify-center overflow-hidden rounded bg-blue-950 text-white">
                        {book.coverUrls?.sm ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={book.coverUrls.sm} alt="" className="h-full w-full object-cover" />
                        ) : (
                          <BookOpen className="h-4 w-4 opacity-75" />
                        )}
                      </div>
                      <div>
                        <Link
                          href={`/admin/books/${book.id}`}
                          className="font-semibold text-slate-900 hover:text-blue-800 hover:underline"
                        >
                          {book.title}
                        </Link>
                        <p className="text-xs text-slate-500">
                          {book.authors.map((a) => a.name).join(', ') || 'No author'}
                        </p>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600">
                    {book.categories.map((c) => c.name).join(', ') || '—'}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                        book.status === 'published'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {book.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs">
                    <span className="uppercase font-medium text-slate-700">{book.format}</span>
                    <span className="ml-1.5 text-slate-500">({book.fileStatus})</span>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-500">
                    {new Date(book.createdAt).toLocaleDateString()}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-2">
                      <Link
                        href={`/admin/books/${book.id}`}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        Edit
                      </Link>
                      <button
                        type="button"
                        onClick={() => void handleTogglePublish(book)}
                        className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-blue-800 hover:bg-blue-50"
                      >
                        {book.status === 'published' ? 'Unpublish' : 'Publish'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(book)}
                        aria-label={`Delete ${book.title}`}
                        className="rounded-lg p-1 text-red-700 hover:bg-red-50"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {nextCursor && (
        <div className="flex justify-center">
          <button
            type="button"
            onClick={async () => {
              const res = await apiFetch<{
                data: AdminBookListItem[];
                meta: { nextCursor: string | null };
              }>(`/admin/books?cursor=${encodeURIComponent(nextCursor)}&sort=${sort}`);
              setBooks((prev) => [...prev, ...res.data]);
              setNextCursor(res.meta.nextCursor);
            }}
            className="rounded-xl border border-slate-300 bg-white px-5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            Load more
          </button>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={deleteTarget ? `Delete '${deleteTarget.title}'?` : 'Delete book?'}
        description={
          deleteTarget
            ? `Delete '${deleteTarget.title}'? It moves to Trash for 30 days and can be restored before permanent purge.`
            : ''
        }
        confirmLabel="Move to Trash"
        busy={busy}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleConfirmSingleDelete}
      />

      <ConfirmDialog
        open={confirmBulkDelete}
        title={`Delete ${selectedIds.size} selected book(s)?`}
        description="Selected books will move to Trash for 30 days and become hidden from the public catalog."
        confirmLabel="Move Selected to Trash"
        busy={busy}
        onCancel={() => setConfirmBulkDelete(false)}
        onConfirm={() => void runBulkAction('delete')}
      />
    </div>
  );
}
