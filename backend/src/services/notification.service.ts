import { NotFoundError } from '../errors/AppError.js';
import type { NotificationDto } from '../models/dto.js';
import * as notificationRepo from '../repositories/notification.repository.js';
import type { AnyDomainEvent } from './event.service.js';
import { renderNotification } from '../notifications/templates.js';
import type { Prisma } from '../generated/prisma/client.js';

/**
 * In-app notification service (NODE_NATIVE_ENHANCEMENT — doc 29 "notification
 * storage"). Java has no notification domain (grep: zero matches), so this is
 * the only channel: no email/SMS/push, no preferences, no priority, no
 * delivery-status machine (IN_APP rows are the delivery).
 *
 * Downstream-only: handles domain events AFTER commit; failures propagate to
 * event.service which logs them without touching business state (§71).
 * Audience comes from the notification matrix (ADMIN + STAFF users) — orders
 * have no owner field, so customer targeting is impossible without inventing
 * linkage (documented limitation).
 */
export async function handleDomainEvent(event: AnyDomainEvent): Promise<void> {
  const content = renderNotification(event);
  const recipientIds = await notificationRepo.findRecipientIds();
  if (recipientIds.length === 0) return;
  await notificationRepo.createManyForEvent(
    recipientIds.map((userId) => ({
      eventId: event.eventId,
      userId,
      type: content.type,
      title: content.title,
      message: content.message,
      data: content.data as Prisma.InputJsonValue,
    })),
  );
}

function toDto(row: notificationRepo.NotificationRow): NotificationDto {
  return {
    id: row.id,
    eventId: row.eventId,
    type: row.type,
    title: row.title,
    message: row.message,
    data: (row.data ?? null) as NotificationDto['data'],
    readAt: row.readAt ? row.readAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listNotifications(
  userId: number,
  page: number,
  limit: number,
): Promise<{ items: NotificationDto[]; page: number; limit: number; total: number }> {
  const { items, total } = await notificationRepo.listForUser(userId, page, limit);
  return { items: items.map(toDto), page, limit, total };
}

export async function getNotification(userId: number, id: number): Promise<NotificationDto> {
  const row = await notificationRepo.findForUser(userId, id);
  if (!row) throw new NotFoundError('Notification');
  return toDto(row);
}

export async function getUnreadCount(userId: number): Promise<{ count: number }> {
  return { count: await notificationRepo.countUnread(userId) };
}

/**
 * Mark one read — idempotent: already-read returns the row unchanged (200);
 * another user's id behaves exactly like a missing one (404, §18 — no IDOR
 * existence probing).
 */
export async function markRead(userId: number, id: number): Promise<NotificationDto> {
  const updated = await notificationRepo.markRead(userId, id);
  const row = await notificationRepo.findForUser(userId, id);
  if (!row) throw new NotFoundError('Notification');
  if (updated === 0 && row) return toDto(row); // already read — idempotent no-op
  return toDto(row);
}

export async function markAllRead(userId: number): Promise<{ updated: number }> {
  return { updated: await notificationRepo.markAllRead(userId) };
}

export async function removeNotification(userId: number, id: number): Promise<{ id: number }> {
  const deleted = await notificationRepo.deleteForUser(userId, id);
  if (deleted === 0) throw new NotFoundError('Notification');
  return { id };
}

export async function clearNotifications(userId: number): Promise<{ deleted: number }> {
  return { deleted: await notificationRepo.deleteAllForUser(userId) };
}
