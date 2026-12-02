'use client';

import { RotateCcw, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ConfirmDialog } from '../../../components/admin/ConfirmDialog';
import { apiFetch } from '../../../lib/api';

interface TrashedBook {
  id: string;
  title: string;
  format: string;
  deletedAt: string;
  daysLeftInTrash: number;
  authors: Array<{ id: string; name: string }>;
}

export default function AdminTrashPage() {
  const [items, setItems] = useState<TrashedBook[]>([]);
  const [purgeTarget, setPurgeTarget] = useState<TrashedBook | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadTrash = useCallback(async () => {
    setError(null);
    try {
      const res = await apiFetch<{ data: TrashedBook[] }>('/admin/trash');
      setItems(res.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Trash');
    }
  }, []);

  useEffect(() => {
    void loadTrash();
  }, [loadTrash]);

  async function handleRestore(bookId: string) {
    setError(null);
    try {
      await apiFetch(`/admin/books/${bookId}/restore`, { method: 'POST' });
      await loadTrash();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Restore failed');
    }
  }

  async function handleConfirmPurge() {
    if (!purgeTarget) return;
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/admin/books/${purgeTarget.id}/purge`, { method: 'DELETE' });
      setPurgeTarget(null);
      await loadTrash();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Purge failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Trash (30-Day Retention)</h1>
        <p className="text-sm text-slate-600">
          Soft-deleted books remain restorable for 30 days before the scheduled background job permanently purges their files and covers.
        </p>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-800">
          Error: {error}
        </div>
      )}

      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
          <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-600">
            <tr>
              <th scope="col" className="px-4 py-3">Book</th>
              <th scope="col" className="px-4 py-3">Deleted Date</th>
              <th scope="col" className="px-4 py-3">Auto-Purge In</th>
              <th scope="col" className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {items.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-4 py-10 text-center text-slate-500">
                  Trash is empty.
                </td>
              </tr>
            ) : (
              items.map((item) => (
                <tr key={item.id}>
                  <td className="px-4 py-3">
                    <p className="font-semibold text-slate-900">{item.title}</p>
                    <p className="text-xs text-slate-500">
                      {item.authors.map((a) => a.name).join(', ') || 'Unknown Author'}
                    </p>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600">
                    {new Date(item.deletedAt).toLocaleDateString()}
                  </td>
                  <td className="px-4 py-3">
                    <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                      {item.daysLeftInTrash} day(s) left
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleRestore(item.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-blue-900 hover:bg-blue-50"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Restore
                      </button>
                      <button
                        type="button"
                        onClick={() => setPurgeTarget(item)}
                        className="inline-flex items-center gap-1 rounded-lg bg-red-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-800"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Purge Now
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <ConfirmDialog
        open={Boolean(purgeTarget)}
        title={purgeTarget ? `Permanently purge '${purgeTarget.title}'?` : 'Purge book?'}
        description={
          purgeTarget
            ? `Permanently delete '${purgeTarget.title}' and its book/cover files from object storage? This cannot be undone.`
            : ''
        }
        confirmLabel="Purge Permanently"
        busy={busy}
        onCancel={() => setPurgeTarget(null)}
        onConfirm={handleConfirmPurge}
      />
    </div>
  );
}
