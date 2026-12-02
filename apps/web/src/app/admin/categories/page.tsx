'use client';

import { ArrowUpDown, GitMerge, Plus, Trash2 } from 'lucide-react';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { ConfirmDialog } from '../../../components/admin/ConfirmDialog';
import { apiFetch, CategoryNode } from '../../../lib/api';

function flattenTree(nodes: CategoryNode[], depth = 0): Array<CategoryNode & { depth: number }> {
  const out: Array<CategoryNode & { depth: number }> = [];
  for (const node of nodes) {
    out.push({ ...node, depth });
    if (node.children?.length) {
      out.push(...flattenTree(node.children, depth + 1));
    }
  }
  return out;
}

export default function AdminCategoriesPage() {
  const [tree, setTree] = useState<CategoryNode[]>([]);
  const [name, setName] = useState('');
  const [parentId, setParentId] = useState('');
  const [sortOrder, setSortOrder] = useState('0');

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editOrder, setEditOrder] = useState('0');

  const [mergeSource, setMergeSource] = useState<CategoryNode | null>(null);
  const [mergeTargetId, setMergeTargetId] = useState('');

  const [deleteTarget, setDeleteTarget] = useState<CategoryNode | null>(null);
  const [moveBooksToId, setMoveBooksToId] = useState('');

  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadCategories = useCallback(async () => {
    try {
      const res = await apiFetch<{ data: CategoryNode[] }>('/admin/categories');
      setTree(res.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load categories');
    }
  }, []);

  useEffect(() => {
    void loadCategories();
  }, [loadCategories]);

  const flatCategories = flattenTree(tree);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch('/admin/categories', {
        method: 'POST',
        body: JSON.stringify({
          name,
          parentId: parentId || null,
          sortOrder: Number(sortOrder) || 0,
        }),
      });
      setName('');
      setParentId('');
      setSortOrder('0');
      await loadCategories();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create category');
    }
  }

  async function handleSaveEdit(id: string) {
    setError(null);
    try {
      await apiFetch(`/admin/categories/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: editName, sortOrder: Number(editOrder) || 0 }),
      });
      setEditingId(null);
      await loadCategories();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update category');
    }
  }

  async function handleMerge() {
    if (!mergeSource || !mergeTargetId) return;
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/admin/categories/${mergeSource.id}/merge`, {
        method: 'POST',
        body: JSON.stringify({ targetCategoryId: mergeTargetId }),
      });
      setMergeSource(null);
      setMergeTargetId('');
      await loadCategories();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Merge failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    setBusy(true);
    setError(null);
    try {
      const qs = moveBooksToId ? `?moveToCategoryId=${encodeURIComponent(moveBooksToId)}` : '';
      await apiFetch(`/admin/categories/${deleteTarget.id}${qs}`, { method: 'DELETE' });
      setDeleteTarget(null);
      setMoveBooksToId('');
      await loadCategories();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cannot delete category');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Categories</h1>
        <p className="text-sm text-slate-600">
          Organize the catalog hierarchy, rename, reorder, merge, or safely reassign books before removal.
        </p>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-800">
          Error: {error}
        </div>
      )}

      {/* Add Category Form */}
      <form
        onSubmit={handleCreate}
        className="grid grid-cols-1 gap-3 rounded-2xl border border-slate-200 bg-white p-5 sm:grid-cols-4"
      >
        <div>
          <label htmlFor="cat-name" className="block text-xs font-semibold text-slate-700">
            Category Name *
          </label>
          <input
            id="cat-name"
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. African Literature"
            className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
          />
        </div>

        <div>
          <label htmlFor="cat-parent" className="block text-xs font-semibold text-slate-700">
            Parent Category
          </label>
          <select
            id="cat-parent"
            value={parentId}
            onChange={(e) => setParentId(e.target.value)}
            className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
          >
            <option value="">None (Top Level)</option>
            {flatCategories.map((c) => (
              <option key={c.id} value={c.id}>
                {'— '.repeat(c.depth)}
                {c.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="cat-order" className="block text-xs font-semibold text-slate-700">
            Sort Order
          </label>
          <input
            id="cat-order"
            type="number"
            value={sortOrder}
            onChange={(e) => setSortOrder(e.target.value)}
            className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
          />
        </div>

        <div className="flex items-end">
          <button
            type="submit"
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-blue-900 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800"
          >
            <Plus className="h-4 w-4" />
            Add Category
          </button>
        </div>
      </form>

      {/* Tree Table */}
      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
          <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-600">
            <tr>
              <th scope="col" className="px-4 py-3">Category</th>
              <th scope="col" className="px-4 py-3">Slug</th>
              <th scope="col" className="px-4 py-3">Order</th>
              <th scope="col" className="px-4 py-3">Books</th>
              <th scope="col" className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {flatCategories.map((cat) => (
              <tr key={cat.id}>
                <td className="px-4 py-3">
                  {editingId === cat.id ? (
                    <input
                      type="text"
                      aria-label="Edit category name"
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      className="rounded-lg border border-slate-300 px-2.5 py-1 text-sm"
                    />
                  ) : (
                    <span className="font-semibold text-slate-900" style={{ paddingLeft: `${cat.depth * 20}px` }}>
                      {cat.depth > 0 ? '↳ ' : ''}
                      {cat.name}
                    </span>
                  )}
                </td>
                <td className="px-4 py-3 text-xs text-slate-500">{cat.slug}</td>
                <td className="px-4 py-3 text-xs">
                  {editingId === cat.id ? (
                    <input
                      type="number"
                      aria-label="Edit sort order"
                      value={editOrder}
                      onChange={(e) => setEditOrder(e.target.value)}
                      className="w-20 rounded-lg border border-slate-300 px-2 py-1 text-sm"
                    />
                  ) : (
                    cat.sortOrder
                  )}
                </td>
                <td className="px-4 py-3 text-xs font-medium text-slate-700">{cat.bookCount}</td>
                <td className="px-4 py-3 text-right">
                  {editingId === cat.id ? (
                    <div className="inline-flex gap-2">
                      <button
                        type="button"
                        onClick={() => void handleSaveEdit(cat.id)}
                        className="rounded-lg bg-blue-900 px-2.5 py-1 text-xs font-semibold text-white"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-semibold"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(cat.id);
                          setEditName(cat.name);
                          setEditOrder(String(cat.sortOrder));
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                      >
                        <ArrowUpDown className="h-3 w-3" />
                        Rename / Order
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMergeSource(cat);
                          setMergeTargetId('');
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                      >
                        <GitMerge className="h-3 w-3" />
                        Merge
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDeleteTarget(cat);
                          setMoveBooksToId('');
                        }}
                        aria-label={`Delete category ${cat.name}`}
                        className="rounded-lg p-1 text-red-700 hover:bg-red-50"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Merge Modal */}
      {mergeSource && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
            <h2 className="text-base font-bold text-slate-900">
              Merge ‘{mergeSource.name}’ into another category
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              All books in ‘{mergeSource.name}’ will be reassigned to the target category, and ‘{mergeSource.name}’ will be removed.
            </p>
            <select
              aria-label="Target category for merge"
              value={mergeTargetId}
              onChange={(e) => setMergeTargetId(e.target.value)}
              className="mt-4 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="">Select destination category...</option>
              {flatCategories
                .filter((c) => c.id !== mergeSource.id)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </select>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setMergeSource(null)}
                className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!mergeTargetId || busy}
                onClick={handleMerge}
                className="rounded-xl bg-blue-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              >
                Merge Category
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Modal with Move-Books Protection */}
      {deleteTarget && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
            <h2 className="text-base font-bold text-slate-900">
              Delete category ‘{deleteTarget.name}’?
            </h2>
            {deleteTarget.bookCount > 0 ? (
              <div className="mt-2 space-y-3">
                <p className="text-xs font-medium text-amber-900">
                  ‘{deleteTarget.name}’ still contains {deleteTarget.bookCount} book(s). Deleting is blocked until you choose a destination category to move them into:
                </p>
                <select
                  aria-label="Move books to category"
                  value={moveBooksToId}
                  onChange={(e) => setMoveBooksToId(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="">Choose category to move books into...</option>
                  {flatCategories
                    .filter((c) => c.id !== deleteTarget.id)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                </select>
              </div>
            ) : (
              <p className="mt-1.5 text-sm text-slate-600">
                This category has 0 books and can be safely deleted.
              </p>
            )}

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={(deleteTarget.bookCount > 0 && !moveBooksToId) || busy}
                onClick={handleConfirmDelete}
                className="rounded-xl bg-red-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-45"
              >
                {deleteTarget.bookCount > 0 ? 'Move Books & Delete' : 'Delete Category'}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={false}
        title=""
        description=""
        confirmLabel=""
        onCancel={() => undefined}
        onConfirm={() => undefined}
      />
    </div>
  );
}
