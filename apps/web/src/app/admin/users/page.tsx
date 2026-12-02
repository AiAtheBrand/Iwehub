'use client';

import { Search } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ConfirmDialog } from '../../../components/admin/ConfirmDialog';
import { useAuth } from '../../../context/AuthContext';
import { apiFetch, UserProfile } from '../../../lib/api';

type PendingUserAction =
  | { type: 'status'; target: UserProfile; nextActive: boolean }
  | { type: 'role'; target: UserProfile; nextRole: 'member' | 'admin' };

export default function AdminUsersPage() {
  const { user: currentAdmin } = useAuth();
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [q, setQ] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [pendingAction, setPendingAction] = useState<PendingUserAction | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadUsers = useCallback(async () => {
    setError(null);
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set('q', q.trim());
      if (roleFilter) params.set('role', roleFilter);
      const res = await apiFetch<{ data: UserProfile[] }>(`/admin/users?${params.toString()}`);
      setUsers(res.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load users');
    }
  }, [q, roleFilter]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  async function handleConfirmAction() {
    if (!pendingAction) return;
    setBusy(true);
    setError(null);
    try {
      if (pendingAction.type === 'status') {
        await apiFetch(`/admin/users/${pendingAction.target.id}/status`, {
          method: 'PATCH',
          body: JSON.stringify({ isActive: pendingAction.nextActive }),
        });
      } else {
        await apiFetch(`/admin/users/${pendingAction.target.id}/role`, {
          method: 'PATCH',
          body: JSON.stringify({ role: pendingAction.nextRole }),
        });
      }
      setPendingAction(null);
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'User update failed');
      setPendingAction(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Members & Administrators</h1>
        <p className="text-sm text-slate-600">
          Manage account status and administrative privileges. Member reading history, bookmarks, and notes are strictly private and never accessible to staff.
        </p>
      </div>

      <div className="flex flex-wrap gap-3 rounded-2xl border border-slate-200 bg-white p-4">
        <div className="relative flex-1 min-w-[220px]">
          <label htmlFor="user-q" className="sr-only">
            Search users
          </label>
          <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
          <input
            id="user-q"
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search by email or display name..."
            className="w-full rounded-xl border border-slate-300 py-2 pr-3 pl-9 text-sm"
          />
        </div>

        <label htmlFor="user-role-filter" className="sr-only">
          Filter by role
        </label>
        <select
          id="user-role-filter"
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value)}
          className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
        >
          <option value="">All Roles</option>
          <option value="admin">Admins</option>
          <option value="member">Members</option>
        </select>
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
              <th scope="col" className="px-4 py-3">Account</th>
              <th scope="col" className="px-4 py-3">Role</th>
              <th scope="col" className="px-4 py-3">Status</th>
              <th scope="col" className="px-4 py-3">Joined</th>
              <th scope="col" className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {users.map((u) => {
              const isSelf = u.id === currentAdmin?.id;
              return (
                <tr key={u.id}>
                  <td className="px-4 py-3">
                    <p className="font-semibold text-slate-900">
                      {u.displayName}{' '}
                      {isSelf && <span className="text-xs font-normal text-slate-500">(You)</span>}
                    </p>
                    <p className="text-xs text-slate-500">{u.email}</p>
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                        u.role === 'admin'
                          ? 'bg-indigo-100 text-indigo-800'
                          : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {u.role}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                        u.isActive
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-red-100 text-red-800'
                      }`}
                    >
                      {u.isActive ? 'Active' : 'Disabled'}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-500">
                    {new Date(u.createdAt).toLocaleDateString()}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        disabled={isSelf}
                        onClick={() =>
                          setPendingAction({
                            type: 'role',
                            target: u,
                            nextRole: u.role === 'admin' ? 'member' : 'admin',
                          })
                        }
                        className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                      >
                        {u.role === 'admin' ? 'Demote to Member' : 'Promote to Admin'}
                      </button>
                      <button
                        type="button"
                        disabled={isSelf}
                        onClick={() =>
                          setPendingAction({
                            type: 'status',
                            target: u,
                            nextActive: !u.isActive,
                          })
                        }
                        className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-40"
                      >
                        {u.isActive ? 'Disable' : 'Enable'}
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <ConfirmDialog
        open={Boolean(pendingAction)}
        title={
          pendingAction?.type === 'status'
            ? `${pendingAction.nextActive ? 'Enable' : 'Disable'} '${pendingAction.target.displayName}'?`
            : pendingAction?.type === 'role'
              ? `Change role of '${pendingAction.target.displayName}' to ${pendingAction.nextRole}?`
              : ''
        }
        description={
          pendingAction?.type === 'status'
            ? pendingAction.nextActive
              ? `Re-enable account '${pendingAction.target.email}'?`
              : `Disable '${pendingAction.target.email}'? All active sessions for this user will be revoked immediately.`
            : pendingAction?.type === 'role'
              ? `Update '${pendingAction.target.email}' to role '${pendingAction.nextRole}'? This action is recorded in the permanent audit log.`
              : ''
        }
        confirmLabel="Confirm Change"
        destructive={
          (pendingAction?.type === 'status' && !pendingAction.nextActive) ||
          (pendingAction?.type === 'role' && pendingAction.nextRole === 'member')
        }
        busy={busy}
        onCancel={() => setPendingAction(null)}
        onConfirm={handleConfirmAction}
      />
    </div>
  );
}
