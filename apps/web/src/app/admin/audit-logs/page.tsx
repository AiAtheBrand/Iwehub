'use client';

import { Fragment, useCallback, useEffect, useState } from 'react';
import { apiFetch } from '../../../lib/api';

interface AuditRow {
  id: string;
  actor: { id: string; email: string; displayName: string } | null;
  action: string;
  entityType: string;
  entityId: string;
  before: unknown;
  after: unknown;
  ip: string | null;
  createdAt: string;
}

export default function AdminAuditLogsPage() {
  const [logs, setLogs] = useState<AuditRow[]>([]);
  const [action, setAction] = useState('');
  const [entityType, setEntityType] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadLogs = useCallback(async () => {
    setError(null);
    try {
      const params = new URLSearchParams();
      if (action.trim()) params.set('action', action.trim());
      if (entityType) params.set('entityType', entityType);
      if (from) params.set('from', new Date(from).toISOString());
      if (to) params.set('to', new Date(to).toISOString());

      const res = await apiFetch<{
        data: AuditRow[];
        meta: { nextCursor: string | null };
      }>(`/admin/audit-logs?${params.toString()}`);

      setLogs(res.data);
      setNextCursor(res.meta.nextCursor);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load audit logs');
    }
  }, [action, entityType, from, to]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Audit Log</h1>
        <p className="text-sm text-slate-600">
          Immutable, read-only record of every administrative action across books, categories, users, and moderation.
        </p>
      </div>

      {/* Filters */}
      <div className="grid grid-cols-1 gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:grid-cols-4">
        <div>
          <label htmlFor="audit-action" className="block text-xs font-semibold text-slate-600">
            Action
          </label>
          <input
            id="audit-action"
            type="text"
            value={action}
            onChange={(e) => setAction(e.target.value)}
            placeholder="e.g. book.publish"
            className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-1.5 text-sm"
          />
        </div>

        <div>
          <label htmlFor="audit-entity" className="block text-xs font-semibold text-slate-600">
            Entity Type
          </label>
          <select
            id="audit-entity"
            value={entityType}
            onChange={(e) => setEntityType(e.target.value)}
            className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-1.5 text-sm"
          >
            <option value="">All Entities</option>
            <option value="book">Book</option>
            <option value="category">Category</option>
            <option value="author">Author</option>
            <option value="user">User</option>
            <option value="review">Review</option>
          </select>
        </div>

        <div>
          <label htmlFor="audit-from" className="block text-xs font-semibold text-slate-600">
            From Date
          </label>
          <input
            id="audit-from"
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-1.5 text-sm"
          />
        </div>

        <div>
          <label htmlFor="audit-to" className="block text-xs font-semibold text-slate-600">
            To Date
          </label>
          <input
            id="audit-to"
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-1.5 text-sm"
          />
        </div>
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
              <th scope="col" className="px-4 py-3">Timestamp</th>
              <th scope="col" className="px-4 py-3">Actor</th>
              <th scope="col" className="px-4 py-3">Action</th>
              <th scope="col" className="px-4 py-3">Entity</th>
              <th scope="col" className="px-4 py-3">IP</th>
              <th scope="col" className="px-4 py-3 text-right">Diff</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {logs.map((log) => (
              <Fragment key={log.id}>
                <tr className="hover:bg-slate-50/70">
                  <td className="px-4 py-3 text-xs text-slate-500">
                    {new Date(log.createdAt).toLocaleString()}
                  </td>
                  <td className="px-4 py-3 text-xs">
                    <span className="font-semibold text-slate-900">
                      {log.actor?.displayName ?? 'System'}
                    </span>
                    {log.actor?.email && (
                      <span className="block text-slate-500">{log.actor.email}</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <code className="rounded bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-800">
                      {log.action}
                    </code>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600">
                    {log.entityType}: <span className="font-mono">{log.entityId.slice(0, 8)}</span>
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-slate-500">{log.ip ?? '—'}</td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => setExpandedId(expandedId === log.id ? null : log.id)}
                      className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                    >
                      {expandedId === log.id ? 'Hide' : 'Inspect'}
                    </button>
                  </td>
                </tr>
                {expandedId === log.id && (
                  <tr key={`${log.id}-diff`} className="bg-slate-50">
                    <td colSpan={6} className="px-4 py-3">
                      <div className="grid grid-cols-1 gap-3 text-xs md:grid-cols-2">
                        <div>
                          <span className="font-semibold text-slate-600">Before:</span>
                          <pre className="mt-1 max-h-48 overflow-auto rounded-lg bg-slate-900 p-3 text-slate-100">
                            {JSON.stringify(log.before, null, 2)}
                          </pre>
                        </div>
                        <div>
                          <span className="font-semibold text-slate-600">After:</span>
                          <pre className="mt-1 max-h-48 overflow-auto rounded-lg bg-slate-900 p-3 text-slate-100">
                            {JSON.stringify(log.after, null, 2)}
                          </pre>
                        </div>
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>

      {nextCursor && (
        <div className="flex justify-center">
          <button
            type="button"
            onClick={async () => {
              const res = await apiFetch<{
                data: AuditRow[];
                meta: { nextCursor: string | null };
              }>(`/admin/audit-logs?cursor=${encodeURIComponent(nextCursor)}`);
              setLogs((prev) => [...prev, ...res.data]);
              setNextCursor(res.meta.nextCursor);
            }}
            className="rounded-xl border border-slate-300 bg-white px-5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            Load older logs
          </button>
        </div>
      )}
    </div>
  );
}
