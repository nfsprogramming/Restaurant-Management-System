import { logger } from '../config/logger.js';
import { DOMAIN_EVENT_TYPES, subscribe } from '../services/event.service.js';
import { handleDomainEvent } from '../services/notification.service.js';

/**
 * Wires the domain event bus to notification persistence.
 *
 * Idempotent: guarded so repeated `createApp()` calls (tests build the app
 * many times in one process) never double-subscribe — which would insert each
 * notification twice. Registration is unconditional at boot (app.ts), so
 * events published before any request still reach the feed.
 */
let registered = false;

export function registerNotificationDispatcher(): void {
  if (registered) {
    logger.debug('notification dispatcher already registered — skipping');
    return;
  }
  registered = true;
  for (const eventType of DOMAIN_EVENT_TYPES) {
    subscribe(eventType, handleDomainEvent);
  }
  logger.info({ eventTypes: DOMAIN_EVENT_TYPES }, 'notification dispatcher registered');
}
