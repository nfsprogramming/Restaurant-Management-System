import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
/* oxlint-disable react/only-export-components -- provider + hook pair + type exports are idiomatic */

export type StatusTone = 'LIVE' | 'STALE' | 'DEGRADED' | 'SYNCING' | 'OFFLINE';

interface StatusContextValue {
  tone: StatusTone;
  updatedAt: Date | null;
  lastHealthOkAt: Date | null;
  consecutiveFails: number;
  envLabel: string;
  version: string;
  reportSuccessfulPoll: (source?: string) => void;
  reportPollingFailure: (source?: string) => void;
  setRealtimeState: (state: 'CONNECTED' | 'CONNECTING' | 'RECONNECTING' | 'FAILED' | 'DISCONNECTED' | 'OFFLINE') => void;
  formatRelativeTime: (date: Date | null) => string;
}

const StatusContext = createContext<StatusContextValue | null>(null);

const STALE_THRESHOLD_MS = 60_000;
const OFFLINE_FAIL_THRESHOLD = 2;

function envLabelFor(): string {
  const hostname = typeof window !== 'undefined' ? window.location.hostname : 'localhost';
  if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname.startsWith('192.168.') || hostname.startsWith('10.')) {
    return 'DEV';
  }
  if (hostname.includes('staging') || hostname.includes('preprod') || hostname.includes('-dev.')) {
    return 'STAGING';
  }
  return 'PROD';
}

function versionFor(): string {
  const fromEnv = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_APP_VERSION;
  return fromEnv ?? 'v1.0.0';
}

type RealtimeState = StatusContextValue['setRealtimeState'] extends (_: infer R) => void ? R : never;

export function StatusProvider({ children }: { children: ReactNode }) {
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [lastHealthOkAt, setLastHealthOkAt] = useState<Date | null>(null);
  const [consecutiveFails, setConsecutiveFails] = useState(0);
  const [realtimeState, setRealtimeState] = useState<RealtimeState>('CONNECTED');
  const envLabel = useMemo(() => envLabelFor(), []);
  const version = useMemo(() => versionFor(), []);
  const mountedAt = useRef<Date>(new Date());

  const reportSuccessfulPoll = useCallback((_source?: string) => {
    const now = new Date();
    setUpdatedAt(now);
    setLastHealthOkAt(now);
    setConsecutiveFails(0);
  }, []);

  const reportPollingFailure = useCallback((_source?: string) => {
    setConsecutiveFails((prev) => prev + 1);
  }, []);

  const setRealtime = useCallback<StatusContextValue['setRealtimeState']>((state) => {
    setRealtimeState(state);
  }, []);

  useEffect(() => {
    setUpdatedAt(mountedAt.current);
  }, []);

  const tone = useMemo<StatusTone>(() => {
    if (consecutiveFails >= OFFLINE_FAIL_THRESHOLD) return 'OFFLINE';
    if (realtimeState === 'OFFLINE' || realtimeState === 'FAILED' || realtimeState === 'DISCONNECTED') {
      if (consecutiveFails >= 1) return 'OFFLINE';
      return 'DEGRADED';
    }
    if (realtimeState === 'CONNECTING' || realtimeState === 'RECONNECTING') return 'SYNCING';
    /* oxlint-disable react/purity -- Date.now() used intentionally for staleness gate; acceptable drift between renders */
    if (updatedAt) {
      const ageMs = Date.now() - updatedAt.getTime();
      if (ageMs > STALE_THRESHOLD_MS) return 'STALE';
    }
    /* oxlint-enable react/purity */
    return 'LIVE';
  }, [consecutiveFails, realtimeState, updatedAt]);

  const formatRelativeTime = useCallback((date: Date | null): string => {
    if (!date) return 'never';
    /* oxlint-disable react/purity -- relative labels intentionally use wall-clock time */
    const diffMs = Date.now() - date.getTime();
    /* oxlint-enable react/purity */
    const diffSec = Math.max(0, Math.floor(diffMs / 1000));
    if (diffSec < 1) return 'just now';
    if (diffSec < 60) return `${diffSec}s ago`;
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHrs = Math.floor(diffMin / 60);
    if (diffHrs < 24) return `${diffHrs}h ago`;
    const diffDays = Math.floor(diffHrs / 24);
    return `${diffDays}d ago`;
  }, []);

  const value = useMemo<StatusContextValue>(
    () => ({
      tone,
      updatedAt,
      lastHealthOkAt,
      consecutiveFails,
      envLabel,
      version,
      reportSuccessfulPoll,
      reportPollingFailure,
      setRealtimeState: setRealtime,
      formatRelativeTime,
    }),
    [
      tone,
      updatedAt,
      lastHealthOkAt,
      consecutiveFails,
      envLabel,
      version,
      reportSuccessfulPoll,
      reportPollingFailure,
      setRealtime,
      formatRelativeTime,
    ],
  );

  return <StatusContext.Provider value={value}>{children}</StatusContext.Provider>;
}

export function useStatus(): StatusContextValue {
  const ctx = useContext(StatusContext);
  if (!ctx) throw new Error('useStatus must be used within StatusProvider');
  return ctx;
}
