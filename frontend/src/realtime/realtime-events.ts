import type {
  InvalidationCallback,
  InvalidationChannel,
  RealtimeDomainEvent,
} from './realtime-types';

class RealtimeEventBus {
  private subscribers = new Map<InvalidationChannel, Set<InvalidationCallback>>();
  private eventSubscribers = new Set<(event: RealtimeDomainEvent) => void>();

  subscribe(channel: InvalidationChannel, callback: InvalidationCallback): () => void {
    if (!this.subscribers.has(channel)) {
      this.subscribers.set(channel, new Set());
    }
    const set = this.subscribers.get(channel)!;
    set.add(callback);

    return () => {
      set.delete(callback);
      if (set.size === 0) {
        this.subscribers.delete(channel);
      }
    };
  }

  subscribeEvents(listener: (event: RealtimeDomainEvent) => void): () => void {
    this.eventSubscribers.add(listener);
    return () => {
      this.eventSubscribers.delete(listener);
    };
  }

  invalidate(channel: InvalidationChannel): void {
    const callbacks = this.subscribers.get(channel);
    if (callbacks) {
      callbacks.forEach((cb) => {
        try {
          cb();
        } catch (err) {
          console.error(`Error in invalidation callback for ${channel}:`, err);
        }
      });
    }
  }

  invalidateMany(channels: InvalidationChannel[]): void {
    channels.forEach((ch) => this.invalidate(ch));
  }

  dispatchDomainEvent(event: RealtimeDomainEvent): void {
    // Notify general event subscribers
    this.eventSubscribers.forEach((listener) => {
      try {
        listener(event);
      } catch (err) {
        console.error('Error in domain event listener:', err);
      }
    });

    // Map domain events to authoritative query invalidation channels
    switch (event.type) {
      case 'ORDER_CREATED':
        this.invalidateMany(['orders', 'tables', 'dashboard', 'notifications', 'command-center']);
        break;
      case 'ORDER_STATUS_CHANGED':
        this.invalidateMany(['orders', 'kitchen', 'tables', 'dashboard', 'notifications', 'command-center']);
        break;
      case 'PAYMENT_SUCCESS':
        this.invalidateMany(['billing', 'orders', 'tables', 'dashboard', 'notifications', 'command-center']);
        break;
      case 'TABLE_STATUS_CHANGED':
        this.invalidateMany(['tables', 'dashboard', 'orders', 'notifications', 'command-center']);
        break;
      case 'TABLE_CREATED':
        this.invalidateMany(['tables', 'dashboard', 'notifications', 'command-center']);
        break;
      default:
        this.invalidate('notifications');
        break;
    }
  }
}

export const realtimeBus = new RealtimeEventBus();
