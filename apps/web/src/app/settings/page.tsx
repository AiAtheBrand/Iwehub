'use client';

import { CheckCircle2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { FormEvent, useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { apiFetch } from '../../lib/api';

export default function SettingsPage() {
  const { user, loading, refreshProfile, logout } = useAuth();
  const router = useRouter();
  const [displayName, setDisplayName] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [verificationToken, setVerificationToken] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!loading && !user) {
      router.replace('/login?next=/settings');
    } else if (user) {
      setDisplayName(user.displayName);
    }
  }, [loading, user, router]);

  async function handleProfileUpdate(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    setError(null);
    try {
      await apiFetch('/me', {
        method: 'PATCH',
        body: JSON.stringify({ displayName }),
      });
      await refreshProfile();
      setMessage('Display name updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update profile');
    }
  }

  async function handlePasswordChange(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    setError(null);
    try {
      await apiFetch('/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      await logout();
      router.push('/login');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to change password');
    }
  }

  async function handleRequestVerifyToken() {
    setError(null);
    try {
      const res = await apiFetch<{ sent: boolean; verificationToken?: string }>(
        '/auth/resend-verification',
        { method: 'POST' },
      );
      if (res.verificationToken) {
        setVerificationToken(res.verificationToken);
        setMessage('Dev verification token generated below — click Verify to confirm.');
      } else {
        setMessage('Verification instructions sent to your email.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not request verification');
    }
  }

  async function handleVerifyEmail(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch('/auth/verify-email', {
        method: 'POST',
        body: JSON.stringify({ token: verificationToken }),
      });
      await refreshProfile();
      setMessage('Email verified! You can now post book reviews.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed');
    }
  }

  if (!user) return null;

  return (
    <div className="mx-auto max-w-2xl space-y-6 px-4 py-8 sm:px-6">
      <h1 className="text-2xl font-bold text-slate-900">Account Settings</h1>

      {message && (
        <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-sm text-emerald-900">
          {message}
        </div>
      )}
      {error && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-800">
          {error}
        </div>
      )}

      {/* Profile */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6">
        <h2 className="text-base font-bold text-slate-900">Profile</h2>
        <p className="mt-1 text-xs text-slate-500">Signed in as {user.email}</p>

        <form onSubmit={handleProfileUpdate} className="mt-4 space-y-3">
          <div>
            <label htmlFor="settings-name" className="block text-sm font-medium text-slate-700">
              Display name
            </label>
            <input
              id="settings-name"
              type="text"
              required
              minLength={2}
              maxLength={100}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
            />
          </div>
          <button
            type="submit"
            className="rounded-xl bg-blue-900 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800"
          >
            Save Profile
          </button>
        </form>
      </section>

      {/* Email Verification */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6">
        <h2 className="text-base font-bold text-slate-900">Email Verification</h2>
        {user.emailVerifiedAt ? (
          <p className="mt-2 inline-flex items-center gap-1.5 text-sm font-medium text-emerald-700">
            <CheckCircle2 className="h-4 w-4" />
            Verified on {new Date(user.emailVerifiedAt).toLocaleDateString()}
          </p>
        ) : (
          <div className="mt-3 space-y-3">
            <p className="text-sm text-slate-600">
              Verify your email to unlock posting ratings and reviews.
            </p>
            <button
              type="button"
              onClick={handleRequestVerifyToken}
              className="rounded-xl border border-slate-300 px-3.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              Send Verification Token
            </button>
            <form onSubmit={handleVerifyEmail} className="flex gap-2">
              <input
                type="text"
                required
                value={verificationToken}
                onChange={(e) => setVerificationToken(e.target.value)}
                placeholder="Paste verification token..."
                className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
              <button
                type="submit"
                className="rounded-xl bg-blue-900 px-4 py-2 text-sm font-semibold text-white"
              >
                Verify
              </button>
            </form>
          </div>
        )}
      </section>

      {/* Password Change */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6">
        <h2 className="text-base font-bold text-slate-900">Change Password</h2>
        <p className="mt-1 text-xs text-slate-500">
          Changing your password immediately revokes all active sessions across devices.
        </p>

        <form onSubmit={handlePasswordChange} className="mt-4 space-y-3">
          <div>
            <label htmlFor="cur-pwd" className="block text-sm font-medium text-slate-700">
              Current password
            </label>
            <input
              id="cur-pwd"
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="new-pwd" className="block text-sm font-medium text-slate-700">
              New password (minimum 10 characters)
            </label>
            <input
              id="new-pwd"
              type="password"
              required
              minLength={10}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
            />
          </div>
          <button
            type="submit"
            className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
          >
            Update Password
          </button>
        </form>
      </section>
    </div>
  );
}
