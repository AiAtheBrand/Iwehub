'use client';

import { BookMarked, LogOut, Shield, User } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from '../context/AuthContext';
import { Logo } from './Logo';

export function Navbar() {
  const { user, loading, logout } = useAuth();
  const pathname = usePathname();
  const router = useRouter();

  if (pathname?.endsWith('/read')) {
    // Full-screen distraction-free reader uses its own compact toolbar
    return null;
  }

  async function handleLogout() {
    await logout();
    router.push('/');
  }

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
        <div className="flex items-center gap-6">
          <Link
            href="/"
            className="flex items-center gap-2 text-xl font-bold tracking-tight text-blue-950"
          >
            <Logo className="h-6 w-6 text-blue-800" />
            <span>IweHub</span>
          </Link>

          <nav aria-label="Main navigation" className="hidden items-center gap-5 text-sm font-medium sm:flex">
            <Link
              href="/"
              className={
                pathname === '/' ? 'text-blue-800 font-semibold' : 'text-slate-600 hover:text-slate-900'
              }
            >
              Catalog
            </Link>
            {user && (
              <Link
                href="/shelf"
                className={`flex items-center gap-1.5 ${
                  pathname?.startsWith('/shelf')
                    ? 'text-blue-800 font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <BookMarked className="h-4 w-4" />
                My Shelf
              </Link>
            )}
            {user?.role === 'admin' && (
              <Link
                href="/admin"
                className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
                  pathname?.startsWith('/admin')
                    ? 'bg-blue-900 text-white'
                    : 'bg-blue-50 text-blue-900 hover:bg-blue-100'
                }`}
              >
                <Shield className="h-3.5 w-3.5" />
                Admin Panel
              </Link>
            )}
          </nav>
        </div>

        <div className="flex items-center gap-2.5 text-sm">
          {loading ? (
            <div className="h-8 w-24 animate-pulse rounded-lg bg-slate-100" />
          ) : user ? (
            <>
              <Link
                href="/shelf"
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-slate-700 hover:bg-slate-100 sm:hidden"
              >
                <BookMarked className="h-4 w-4" />
                <span>Shelf</span>
              </Link>
              {user.role === 'admin' && (
                <Link
                  href="/admin"
                  className="inline-flex items-center gap-1 rounded-lg bg-blue-50 px-2.5 py-1.5 text-xs font-semibold text-blue-900 sm:hidden"
                >
                  <Shield className="h-3.5 w-3.5" />
                  Admin
                </Link>
              )}
              <Link
                href="/settings"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-slate-700 hover:bg-slate-50"
              >
                <User className="h-4 w-4 text-slate-500" />
                <span className="max-w-[120px] truncate">{user.displayName}</span>
              </Link>
              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                aria-label="Sign out"
              >
                <LogOut className="h-4 w-4" />
                <span className="hidden sm:inline">Sign out</span>
              </button>
            </>
          ) : (
            <>
              <Link
                href="/login"
                className="rounded-lg px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-100"
              >
                Sign in
              </Link>
              <Link
                href="/signup"
                className="rounded-lg bg-blue-900 px-3.5 py-1.5 font-medium text-white hover:bg-blue-800"
              >
                Join free
              </Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
