import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiFetch, setAuthToken, setMediaToken } from '../lib/api';
import { CurrentUser } from '../types';
import { useTheme } from './ThemeContext';

interface AuthContextValue {
  user: CurrentUser | null;
  token: string | null;
  loading: boolean;
  loginWithToken: (token: string, user: CurrentUser, mediaToken?: string | null) => void;
  refreshUser: () => Promise<void>;
  logout: () => Promise<void>;
  logoutAll: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [token, setTokenState] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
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
    (nextToken: string, nextUser: CurrentUser, nextMediaToken?: string | null) => {
      setAuthToken(nextToken);
      setMediaToken(nextMediaToken || null);
      setTokenState(nextToken);
      setUser(nextUser);
      applyUserPreferences(nextUser);
    },
    [applyUserPreferences]
  );

  const refreshUser = useCallback(async () => {
    try {
      const data = await apiFetch<{ user: CurrentUser; token?: string; mediaToken?: string }>('/api/auth/me');
      if (data.token) {
        setAuthToken(data.token);
        setTokenState(data.token);
      }
      if (data.mediaToken) {
        setMediaToken(data.mediaToken);
      }
      setUser(data.user);
      applyUserPreferences(data.user);
    } catch {
      setAuthToken(null);
      setMediaToken(null);
      setTokenState(null);
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, [applyUserPreferences]);

  useEffect(() => {
    refreshUser();
  }, [refreshUser]);

  const logout = useCallback(async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Session cleanup still proceeds locally if network drops
    } finally {
      setAuthToken(null);
      setMediaToken(null);
      setTokenState(null);
      setUser(null);
    }
  }, []);

  const logoutAll = useCallback(async () => {
    try {
      await apiFetch('/api/auth/logout-all', { method: 'POST' });
    } catch {
      // Session cleanup still proceeds locally if network drops
    } finally {
      setAuthToken(null);
      setMediaToken(null);
      setTokenState(null);
      setUser(null);
    }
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
