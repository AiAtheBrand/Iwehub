'use client';

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  apiFetch,
  setAccessToken,
  silentRefreshSession,
  UserProfile,
} from '../lib/api';

interface AuthContextValue {
  user: UserProfile | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<UserProfile>;
  signup: (
    email: string,
    password: string,
    displayName: string,
  ) => Promise<{ user: UserProfile; verificationToken?: string }>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

const ADMIN_IDLE_TIMEOUT_MS = 30 * 60 * 1000; // 30-minute idle timeout for admin accounts

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const lastActivityRef = useRef<number>(Date.now());

  useEffect(() => {
    let mounted = true;
    silentRefreshSession()
      .then((session) => {
        if (mounted && session) {
          setUser(session.user);
        }
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  const logout = useCallback(async () => {
    try {
      await apiFetch('/auth/logout', {
        method: 'POST',
        headers: { 'x-csrf-protection': '1' },
        skipAuthRefresh: true,
      });
    } catch {
      // Ignore logout network error
    } finally {
      setAccessToken(null);
      setUser(null);
    }
  }, []);

  // Enforce shorter idle session timeout on admin sessions per admin-panel & auth-rbac skills
  useEffect(() => {
    if (!user || user.role !== 'admin') return;

    const bumpActivity = () => {
      lastActivityRef.current = Date.now();
    };

    const events = ['mousedown', 'keydown', 'touchstart', 'scroll'] as const;
    events.forEach((ev) => window.addEventListener(ev, bumpActivity, { passive: true }));

    const timer = window.setInterval(() => {
      if (Date.now() - lastActivityRef.current > ADMIN_IDLE_TIMEOUT_MS) {
        void logout().then(() => {
          if (window.location.pathname.startsWith('/admin')) {
            window.location.href = '/login?reason=idle';
          }
        });
      }
    }, 30000);

    return () => {
      events.forEach((ev) => window.removeEventListener(ev, bumpActivity));
      window.clearInterval(timer);
    };
  }, [user, logout]);

  const login = useCallback(async (email: string, password: string) => {
    const data = await apiFetch<{ accessToken: string; user: UserProfile }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
      skipAuthRefresh: true,
    });
    setAccessToken(data.accessToken);
    setUser(data.user);
    lastActivityRef.current = Date.now();
    return data.user;
  }, []);

  const signup = useCallback(async (email: string, password: string, displayName: string) => {
    const data = await apiFetch<{
      accessToken: string;
      user: UserProfile;
      verificationToken?: string;
    }>('/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ email, password, displayName }),
      skipAuthRefresh: true,
    });
    setAccessToken(data.accessToken);
    setUser(data.user);
    return { user: data.user, verificationToken: data.verificationToken };
  }, []);

  const refreshProfile = useCallback(async () => {
    const profile = await apiFetch<UserProfile>('/me');
    setUser(profile);
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, login, signup, logout, refreshProfile }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
