import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiFetch, setAuthToken } from '../lib/api';
import { CurrentUser } from '../types';
import { useTheme } from './ThemeContext';

interface AuthContextValue {
  user: CurrentUser | null;
  token: string | null;
  loading: boolean;
  loginWithToken: (token: string, user: CurrentUser) => void;
  refreshUser: () => Promise<void>;
  logout: () => Promise<void>;
  logoutAll: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [token, setTokenState] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const { setTheme, setReducedMotion } = useTheme();

  const applyUserPreferences = useCallback(
    (u: CurrentUser | null) => {
      if (u?.settings) {
        if (u.settings.theme) setTheme(u.settings.theme);
        setReducedMotion(Boolean(u.settings.reducedMotion));
      }
    },
    [setTheme, setReducedMotion]
  );

  const loginWithToken = useCallback(
    (nextToken: string, nextUser: CurrentUser) => {
      setAuthToken(nextToken);
      setTokenState(nextToken);
      setUser(nextUser);
      applyUserPreferences(nextUser);
    },
    [applyUserPreferences]
  );

  const refreshUser = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const data = await apiFetch<{ user: CurrentUser }>('/api/auth/me');
      setUser(data.user);
      applyUserPreferences(data.user);
    } catch {
      setAuthToken(null);
      setTokenState(null);
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, [token, applyUserPreferences]);

  const logout = useCallback(async () => {
    try {
      if (token) await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Ignore network errors on logout
    } finally {
      setAuthToken(null);
      setTokenState(null);
      setUser(null);
    }
  }, [token]);

  const logoutAll = useCallback(async () => {
    try {
      if (token) await apiFetch('/api/auth/logout-all', { method: 'POST' });
    } catch {
      // Ignore
    } finally {
      setAuthToken(null);
      setTokenState(null);
      setUser(null);
    }
  }, [token]);

  useEffect(() => {
    // Keep session token strictly in memory; clean unmount
    return () => {};
  }, []);

  return (
    <AuthContext.Provider value={{ user, token, loading, loginWithToken, refreshUser, logout, logoutAll }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
