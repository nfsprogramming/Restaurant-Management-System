import type { RequestHandler } from 'express';
import { UnauthorizedError } from '../errors/AppError.js';
import * as notificationService from '../services/notification.service.js';
import { successResponse } from '../utils/response.js';
import type { AuthUser } from '../types/auth.types.js';
import { paginationSchema } from '../validators/common.validators.js';

/**
 * Notification controllers (new Node-native API — envelope via successResponse;
 * there is no legacy /notifications route to mirror, audit: api/ grep zero).
 *
 * Ownership (§18): every handler derives `userId` from the authenticated
 * session — the path/body id never selects another user's row (404 for
 * foreign ids, identical to missing → no IDOR existence probing).
 */
function actor(req: Parameters<RequestHandler>[0]): AuthUser {
  if (!req.user) throw new UnauthorizedError('Authentication required');
  return req.user;
}

/** GET /api/v1/notifications — own feed, newest first, {data:{items,page,limit,total}}. */
export const listNotificationsHandler: RequestHandler = async (req, res, next) => {
  try {
    const { page, limit } = paginationSchema.parse(req.query);
    res.json(successResponse(await notificationService.listNotifications(actor(req).id, page, limit)));
  } catch (err) {
    next(err);
  }
};

/** GET /api/v1/notifications/unread-count */
export const unreadCountHandler: RequestHandler = async (req, res, next) => {
  try {
    res.json(successResponse(await notificationService.getUnreadCount(actor(req).id)));
  } catch (err) {
    next(err);
  }
};

/** GET /api/v1/notifications/:id — 404 for missing OR another user's id. */
export const getNotificationHandler: RequestHandler = async (req, res, next) => {
  try {
    res.json(successResponse(await notificationService.getNotification(actor(req).id, Number(req.params.id))));
  } catch (err) {
    next(err);
  }
};

/** PATCH /api/v1/notifications/:id/read — idempotent (already-read → 200 unchanged). */
export const markReadHandler: RequestHandler = async (req, res, next) => {
  try {
    res.json(successResponse(await notificationService.markRead(actor(req).id, Number(req.params.id))));
  } catch (err) {
    next(err);
  }
};

/** POST /api/v1/notifications/read-all — marks the caller's whole feed read. */
export const markAllReadHandler: RequestHandler = async (req, res, next) => {
  try {
    res.json(successResponse(await notificationService.markAllRead(actor(req).id)));
  } catch (err) {
    next(err);
  }
};

/** DELETE /api/v1/notifications/:id — own row only. */
export const deleteNotificationHandler: RequestHandler = async (req, res, next) => {
  try {
    res.json(successResponse(await notificationService.removeNotification(actor(req).id, Number(req.params.id))));
  } catch (err) {
    next(err);
  }
};

/** DELETE /api/v1/notifications — clears the caller's own feed. */
export const clearNotificationsHandler: RequestHandler = async (req, res, next) => {
  try {
    res.json(successResponse(await notificationService.clearNotifications(actor(req).id)));
  } catch (err) {
    next(err);
  }
};
