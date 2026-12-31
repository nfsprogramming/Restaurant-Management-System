import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useAuth } from '../context/AuthContext';
import { realtimeClient } from './realtime-client';
import { realtimeBus } from './realtime-events';
import type {
  InvalidationCallback,
  InvalidationChannel,
  RealtimeConnectionState,
  RealtimeDomainEvent,
} from './realtime-types';
/* oxlint-disable react/only-export-components -- provider + custom hooks pair */

interface RealtimeContextValue {
  connectionState: RealtimeConnectionState;
  isOnline: boolean;
  syncNow: () => Promise<void>;
  invalidate: (channel: InvalidationChannel) => void;
  invalidateMany: (channels: InvalidationChannel[]) => void;
  unreadCount: number;
}

const RealtimeContext = createContext<RealtimeContextValue | null>(null);

export function RealtimeProvider({ children }: { children: ReactNode }) {
  const { token } = useAuth();
  const [connectionState, setConnectionState] = useState<RealtimeConnectionState>(
    realtimeClient.getState(),
  );
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [unreadCount, setUnreadCount] = useState<number>(() => realtimeClient.getUnreadCount());

  useEffect(() => {
    realtimeClient.init(token);
    const unregisterState = realtimeClient.onStateChange(setConnectionState);
    const unregisterUnread = realtimeClient.onUnreadCountChange(setUnreadCount);
    return () => {
      unregisterState();
      unregisterUnread();
    };
  }, [token]);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const value = useMemo<RealtimeContextValue>(
    () => ({
      connectionState,
      isOnline,
      unreadCount,
      syncNow: () => realtimeClient.syncNow(),
      invalidate: (channel) => realtimeBus.invalidate(channel),
      invalidateMany: (channels) => realtimeBus.invalidateMany(channels),
    }),
    [connectionState, isOnline, unreadCount],
  );

  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>;
}

export function useRealtime(): RealtimeContextValue {
  const ctx = useContext(RealtimeContext);
  if (!ctx) {
    throw new Error('useRealtime must be used within RealtimeProvider');
  }
  return ctx;
}

/** Hook to automatically re-fetch / invalidate queries when events occur on specific channels */
export function useRealtimeChannel(
  channel: InvalidationChannel,
  callback: InvalidationCallback,
): void {
  useEffect(() => {
    return realtimeBus.subscribe(channel, callback);
  }, [channel, callback]);
}

/** Hook to listen to raw validated domain events */
export function useRealtimeEvents(listener: (event: RealtimeDomainEvent) => void): void {
  useEffect(() => {
    return realtimeBus.subscribeEvents(listener);
  }, [listener]);
}
