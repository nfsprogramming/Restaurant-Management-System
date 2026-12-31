import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { login as loginRequest, logout as logoutRequest, me } from '../api/auth';
import { isApiError, registerSessionExpiredHandler } from '../api/client';
import type { Role, User } from '../api/types';
import { syncQueueDepth } from '../offline/mutation-queue';
import { resumeOfflineSession } from '../offline/sync-engine';
/* oxlint-disable react/only-export-components -- provider + hook pair is idiomatic */

const SESSION_KEY = 'rms.session';

interface StoredSession {
  user: User;
  token: string;
}

type AuthStatus = 'loading' | 'authenticated' | 'anonymous';

interface AuthContextValue {
  user: User | null;
  token: string | null;
  status: AuthStatus;
  expiredNotice: boolean;
  login: (username: string, password: string) => Promise<User>;
  logout: () => void;
  hasRole: (...roles: Role[]) => boolean;
  dismissExpiredNotice: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function readSession(): StoredSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredSession;
    if (!parsed?.user?.role || typeof parsed.token !== 'string') return null;
    return parsed;
  } catch {
    return null;
  }
}

function clearSessionState(): null {
  localStorage.removeItem(SESSION_KEY);
  return null;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  // A stored session starts as 'loading' until GET /auth/me confirms the token
  // is still valid — the UI must not trust localStorage alone.
  const [session, setSession] = useState<StoredSession | null>(() => readSession());
  const [status, setStatus] = useState<AuthStatus>(() => (readSession() ? 'loading' : 'anonymous'));
  const [expiredNotice, setExpiredNotice] = useState(false);

  useEffect(() => {
    return registerSessionExpiredHandler(() => {
      setSession(clearSessionState());
      setStatus('anonymous');
      setExpiredNotice(true);
      // The queue badge belongs to the session that is now gone.
      void syncQueueDepth();
    });
  }, []);

  // Session restoration: validate the persisted token against the backend.
  // 401 → the expiry handler above already cleared everything. Network/server
  // errors keep the stored session (offline tolerance); the next failing API
  // call will surface the real state.
  useEffect(() => {
    const stored = readSession();
    if (!stored) return;
    let cancelled = false;
    me()
      .then((user) => {
        if (cancelled) return;
        const next: StoredSession = { user, token: stored.token };
        localStorage.setItem(SESSION_KEY, JSON.stringify(next));
        setSession(next);
        setStatus('authenticated');
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (isApiError(err) && err.kind === 'auth') return; // handler cleared it
        setStatus('authenticated');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const login = useCallback(async (username: string, password: string): Promise<User> => {
    const response = await loginRequest(username, password);
    const next: StoredSession = { user: response.user, token: response.token };
    localStorage.setItem(SESSION_KEY, JSON.stringify(next));
    setSession(next);
    setStatus('authenticated');
    setExpiredNotice(false);
    // The offline queue is session-scoped: recompute the badge for this user
    // and drain anything they queued on an earlier visit.
    resumeOfflineSession();
    return response.user;
  }, []);

  // Logout clears the session immediately (snappy UI) and tells the server in
  // the background with the captured token — a failure never blocks sign-out.
  const logout = useCallback(() => {
    const token = session?.token;
    setSession(clearSessionState());
    setStatus('anonymous');
    setExpiredNotice(false);
    // The next scope ('anon') owns no queued entries — the badge must clear
    // even though the previous user's entries are retained for their return.
    void syncQueueDepth();
    if (token) void logoutRequest(token).catch(() => undefined);
  }, [session?.token]);

  const hasRole = useCallback(
    (...roles: Role[]) => (session ? roles.includes(session.user.role) : false),
    [session],
  );

  const dismissExpiredNotice = useCallback(() => setExpiredNotice(false), []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user: session?.user ?? null,
      token: session?.token ?? null,
      status,
      expiredNotice,
      login,
      logout,
      hasRole,
      dismissExpiredNotice,
    }),
    [session, status, expiredNotice, login, logout, hasRole, dismissExpiredNotice],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
}
