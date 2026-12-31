import { Router } from 'express';
import {
  clearNotificationsHandler,
  deleteNotificationHandler,
  getNotificationHandler,
  listNotificationsHandler,
  markAllReadHandler,
  markReadHandler,
  unreadCountHandler,
} from '../controllers/notification.controller.js';
import { authenticate } from '../middleware/authenticate.js';
import { validate } from '../middleware/validate.js';
import { idParamsSchema, paginationSchema } from '../validators/common.validators.js';

/**
 * Notification routes — in-app feed API (NODE_NATIVE_ENHANCEMENT).
 *
 * - Any authenticated role (no `authorize`): rows are strictly scoped to the
 *   caller (§18), so CUSTOMER simply sees an empty own feed — they receive
 *   nothing because orders have no owner link (documented limitation, §51).
 * - No POST /notifications: users cannot forge notifications (§73); rows are
 *   written only by the event dispatcher.
 * - No WebSocket/SSE endpoints anywhere: the real-time model stays HTTP
 *   polling (frontend usePolling.ts, doc 10:153) — persistence-first
 *   architecture (§20, §75).
 * - `/unread-count` is declared BEFORE `/:id` so the literal path wins.
 */
export const notificationRouter = Router();

notificationRouter.get('/', authenticate, validate({ query: paginationSchema }), listNotificationsHandler);
notificationRouter.get('/unread-count', authenticate, unreadCountHandler);
notificationRouter.get('/:id', authenticate, validate({ params: idParamsSchema }), getNotificationHandler);
notificationRouter.patch('/:id/read', authenticate, validate({ params: idParamsSchema }), markReadHandler);
notificationRouter.post('/read-all', authenticate, markAllReadHandler);
notificationRouter.delete('/', authenticate, clearNotificationsHandler);
notificationRouter.delete('/:id', authenticate, validate({ params: idParamsSchema }), deleteNotificationHandler);
