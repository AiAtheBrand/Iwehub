'use client';

import { BookOpen, CheckCircle2, FileEdit, Plus, TrendingUp, Users } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { apiFetch } from '../../lib/api';

interface AdminStatsResponse {
  books: {
    total: number;
    published: number;
    draft: number;
    trashed: number;
  };
  members: {
    total: number;
    newThisWeek: number;
  };
  topBooksThisWeek: Array<{
    id: string;
    title: string;
    readsThisWeek: number;
  }>;
  recentActivity: Array<{
    id: string;
    action: string;
    entityType: string;
    entityId: string;
    createdAt: string;
    actor: { displayName: string; email: string } | null;
  }>;
}

export default function AdminDashboardPage() {
  const [stats, setStats] = useState<AdminStatsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<AdminStatsResponse>('/admin/stats')
      .then(setStats)
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Unable to load dashboard stats');
      });
  }, []);

  if (error) {
    return (
      <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
        {error}
      </div>
    );
  }

  if (!stats) {
    return <div className="h-72 animate-pulse rounded-2xl bg-slate-100" />;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Library Overview</h1>
          <p className="text-sm text-slate-600">
            Catalog metrics, reader demand, and recent administrative activity.
          </p>
        </div>
        <Link
          href="/admin/books/new"
          className="inline-flex items-center gap-1.5 rounded-xl bg-blue-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800"
        >
          <Plus className="h-4 w-4" />
          Add New Book
        </Link>
      </div>

      {/* Stat Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold uppercase">Total Books</span>
            <BookOpen className="h-4 w-4 text-blue-800" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900">{stats.books.total}</p>
          <p className="mt-1 text-xs text-slate-500">{stats.books.trashed} in Trash</p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold uppercase">Published</span>
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-emerald-700">{stats.books.published}</p>
          <p className="mt-1 text-xs text-slate-500">Live in member catalog</p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold uppercase">Drafts</span>
            <FileEdit className="h-4 w-4 text-amber-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-amber-700">{stats.books.draft}</p>
          <p className="mt-1 text-xs text-slate-500">Awaiting file or review</p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold uppercase">New Members (7d)</span>
            <Users className="h-4 w-4 text-indigo-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900">+{stats.members.newThisWeek}</p>
          <p className="mt-1 text-xs text-slate-500">{stats.members.total} total accounts</p>
        </div>
      </div>

      {/* Top Books & Recent Audit Activity */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="rounded-2xl border border-slate-200 bg-white p-6">
          <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
            <TrendingUp className="h-4 w-4 text-blue-800" />
            Top Books This Week
          </h2>
          {stats.topBooksThisWeek.length === 0 ? (
            <p className="mt-4 text-sm text-slate-500">No reading sessions recorded yet this week.</p>
          ) : (
            <ul className="mt-4 divide-y divide-slate-100">
              {stats.topBooksThisWeek.map((book) => (
                <li key={book.id} className="flex items-center justify-between py-2.5 text-sm">
                  <Link
                    href={`/admin/books/${book.id}`}
                    className="font-medium text-slate-900 hover:text-blue-800 hover:underline"
                  >
                    {book.title}
                  </Link>
                  <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-blue-900">
                    {book.readsThisWeek} reads
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-6">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-slate-900">Recent Admin Activity</h2>
            <Link href="/admin/audit-logs" className="text-xs font-semibold text-blue-800 hover:underline">
              Full audit log
            </Link>
          </div>
          {stats.recentActivity.length === 0 ? (
            <p className="mt-4 text-sm text-slate-500">No admin actions recorded yet.</p>
          ) : (
            <ul className="mt-4 divide-y divide-slate-100 text-xs">
              {stats.recentActivity.map((log) => (
                <li key={log.id} className="flex items-center justify-between gap-2 py-2.5">
                  <div>
                    <span className="font-semibold text-slate-900">
                      {log.actor?.displayName ?? 'System'}
                    </span>{' '}
                    performed <code className="rounded bg-slate-100 px-1.5 py-0.5">{log.action}</code> on{' '}
                    <span className="text-slate-600">{log.entityType}</span>
                  </div>
                  <time className="shrink-0 text-slate-400">
                    {new Date(log.createdAt).toLocaleString()}
                  </time>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
