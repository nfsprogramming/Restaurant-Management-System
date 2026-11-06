import { getHealth } from '../api/health';
import { listNotifications } from '../api/notifications';
import { realtimeBus } from './realtime-events';
import type {
  OrderCreatedEventPayload,
  OrderStatusChangedEventPayload,
  PaymentSuccessEventPayload,
  TableStatusChangedEventPayload,
  TableCreatedEventPayload,
  RealtimeConnectionState,
  RealtimeDomainEvent,
} from './realtime-types';

export type ConnectionStateListener = (state: RealtimeConnectionState) => void;
export type UnreadCountListener = (count: number) => void;

class RealtimeClient {
  private state: RealtimeConnectionState = 'DISCONNECTED';
  private stateListeners = new Set<ConnectionStateListener>();
  private unreadCountListeners = new Set<UnreadCountListener>();
  private pollTimer: number | null = null;
  private highestSeenNotificationId = 0;
  private consecutiveFailures = 0;
  private isDestroyed = false;
  private pollIntervalMs = 8000;
  private token: string | null = null;
  private unreadCount = 0;

  init(token: string | null): void {
    this.token = token;
    if (this.isDestroyed) return;

    if (!token) {
      this.setState('DISCONNECTED');
      this.stop();
      return;
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('online', this.handleOnline);
      window.addEventListener('offline', this.handleOffline);
    }

    this.setState('CONNECTING');
    this.start();
  }

  setToken(token: string | null): void {
    if (this.token === token) return;
    this.token = token;
    if (token) {
      this.setState('CONNECTING');
      this.start();
    } else {
      this.setState('DISCONNECTED');
      this.stop();
    }
  }

  onStateChange(listener: ConnectionStateListener): () => void {
    this.stateListeners.add(listener);
    listener(this.state);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  onUnreadCountChange(listener: UnreadCountListener): () => void {
    this.unreadCountListeners.add(listener);
    listener(this.unreadCount);
    return () => {
      this.unreadCountListeners.delete(listener);
    };
  }

  getState(): RealtimeConnectionState {
    return this.state;
  }

  getUnreadCount(): number {
    return this.unreadCount;
  }

  private setState(next: RealtimeConnectionState): void {
    if (this.state === next) return;
    this.state = next;
    this.stateListeners.forEach((fn) => {
      try {
        fn(next);
      } catch (err) {
        console.error('Error in connection state listener:', err);
      }
    });
  }

  private handleOnline = (): void => {
    if (this.token) {
      this.setState('CONNECTING');
      this.syncNow();
    }
  };

  private handleOffline = (): void => {
    this.setState('DISCONNECTED');
  };

  start(): void {
    this.stop();
    this.syncNow();
    this.scheduleNext(this.pollIntervalMs);
  }

  stop(): void {
    if (this.pollTimer !== null) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private scheduleNext(delayMs: number): void {
    this.stop();
    if (!this.token || this.isDestroyed) return;

    this.pollTimer = window.setTimeout(() => {
      void this.syncCycle();
    }, delayMs);
  }

  async syncNow(): Promise<void> {
    await this.syncCycle();
  }

  private async syncCycle(): Promise<void> {
    if (!this.token || this.isDestroyed) return;

    // Suspend polling if browser tab is hidden to save network resources
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      this.scheduleNext(this.pollIntervalMs);
      return;
    }

    try {
      // 1. Probe health if state was disconnected or reconnecting
      if (this.state !== 'CONNECTED') {
        const health = await getHealth();
        if (health.status !== 'ok') {
          throw new Error('Backend reported unhealthy state');
        }
      }

      // 2. Poll notification feed for new operational events
      const res = await listNotifications(1, 10);
      const items = res.items ?? [];

      this.setState('CONNECTED');
      this.consecutiveFailures = 0;

      // Update unread count from notification feed
      const newUnreadCount = items.filter((item) => item.readAt === null).length;
      if (newUnreadCount !== this.unreadCount) {
        this.unreadCount = newUnreadCount;
        this.unreadCountListeners.forEach((listener) => {
          try {
            listener(this.unreadCount);
          } catch (err) {
            console.error('Error in unread count listener:', err);
          }
        });
      }

      // First run: establish baseline ID without triggering invalidations
      if (this.highestSeenNotificationId === 0) {
        if (items.length > 0) {
          this.highestSeenNotificationId = Math.max(...items.map((i) => i.id));
        }
      } else {
        // Find new items newer than highest seen ID
        const newEvents = items.filter((i) => i.id > this.highestSeenNotificationId);
        if (newEvents.length > 0) {
          this.highestSeenNotificationId = Math.max(
            this.highestSeenNotificationId,
            ...newEvents.map((i) => i.id),
          );

          // Process and validate events chronologically (oldest to newest)
          newEvents.reverse().forEach((item) => {
            const validated = this.validateEvent(item);
            if (validated) {
              realtimeBus.dispatchDomainEvent(validated);
            }
          });
        }
      }

      this.scheduleNext(this.pollIntervalMs);
    } catch {
      this.consecutiveFailures += 1;
      const nextDelay = Math.min(30000, this.pollIntervalMs * Math.pow(1.5, this.consecutiveFailures));

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        this.setState('DISCONNECTED');
      } else if (this.consecutiveFailures >= 3) {
        this.setState('FAILED');
      } else {
        this.setState('RECONNECTING');
      }

      this.scheduleNext(nextDelay);
    }
  }

  /** Validates and parses runtime event payloads before dispatching to client components */
  private validateEvent(raw: {
    id: number;
    eventId: string;
    type: string;
    title: string;
    message: string;
    data: Record<string, unknown> | null;
    createdAt: string;
  }): RealtimeDomainEvent | null {
    if (!raw || typeof raw.id !== 'number' || typeof raw.type !== 'string') {
      return null;
    }

    const payload = raw.data;
    if (raw.type === 'ORDER_CREATED') {
      if (!payload || typeof payload.orderId !== 'string' || typeof payload.tableNumber !== 'number') {
        return null;
      }
      return {
        ...raw,
        data: payload as unknown as OrderCreatedEventPayload,
      };
    }

    if (raw.type === 'ORDER_STATUS_CHANGED') {
      if (
        !payload ||
        typeof payload.orderId !== 'string' ||
        typeof payload.tableNumber !== 'number' ||
        typeof payload.from !== 'string' ||
        typeof payload.to !== 'string'
      ) {
        return null;
      }
      return {
        ...raw,
        data: payload as unknown as OrderStatusChangedEventPayload,
      };
    }

    if (raw.type === 'PAYMENT_SUCCESS') {
      if (
        !payload ||
        typeof payload.orderId !== 'string' ||
        typeof payload.amount !== 'number' ||
        typeof payload.method !== 'string'
      ) {
        return null;
      }
      return {
        ...raw,
        data: payload as unknown as PaymentSuccessEventPayload,
      };
    }

    if (raw.type === 'TABLE_STATUS_CHANGED') {
      if (
        !payload ||
        typeof payload.tableNumber !== 'number' ||
        typeof payload.status !== 'string' ||
        !['AVAILABLE', 'OCCUPIED', 'RESERVED'].includes(payload.status)
      ) {
        return null;
      }
      return {
        ...raw,
        data: payload as unknown as TableStatusChangedEventPayload,
      };
    }

    if (raw.type === 'TABLE_CREATED') {
      if (
        !payload ||
        typeof payload.tableNumber !== 'number' ||
        typeof payload.capacity !== 'number'
      ) {
        return null;
      }
      return {
        ...raw,
        data: payload as unknown as TableCreatedEventPayload,
      };
    }

    return {
      ...raw,
      data: payload,
    };
  }

  destroy(): void {
    this.isDestroyed = true;
    this.stop();
    this.stateListeners.clear();
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this.handleOnline);
      window.removeEventListener('offline', this.handleOffline);
    }
  }
}

export const realtimeClient = new RealtimeClient();
