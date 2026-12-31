import { http } from './client';
import { executeOrQueue } from '../offline/mutation-queue';
import type { ApiEnvelope, MarkAllReadResult, Notification, NotificationPage, UnreadCount } from './types';

/** GET /notifications — the authenticated user's own feed, server-paginated. */
export async function listNotifications(page = 1, limit = 20): Promise<NotificationPage> {
  const response = await http.get<ApiEnvelope<NotificationPage>>('/notifications', { page, limit });
  return response.data;
}

export async function getUnreadCount(): Promise<UnreadCount> {
  const response = await http.get<ApiEnvelope<UnreadCount>>('/notifications/unread-count');
  return response.data;
}

export const getUnreadNotificationCount = getUnreadCount;

/** PATCH .../read — offline-capable (Novelty 8); queues with an idempotency key. */
export function markNotificationRead(id: number): Promise<Notification> {
  const payload = { notificationId: id };
  return executeOrQueue('notification.markRead', payload, async () => {
    const response = await http.patch<ApiEnvelope<Notification>>(`/notifications/${id}/read`);
    return response.data;
  });
}

export const markNotificationAsRead = markNotificationRead;

/** POST .../read-all — offline-capable (Novelty 8). */
export function markAllNotificationsRead(): Promise<MarkAllReadResult> {
  return executeOrQueue('notification.markAllRead', {}, async () => {
    const response = await http.post<ApiEnvelope<MarkAllReadResult>>('/notifications/read-all');
    return response.data;
  });
}

export const markAllNotificationsAsRead = markAllNotificationsRead;

export async function deleteNotification(id: number): Promise<{ id: number }> {
  const response = await http.del<ApiEnvelope<{ id: number }>>(`/notifications/${id}`);
  return response.data;
}

export async function clearNotifications(): Promise<{ deleted: number }> {
  const response = await http.del<ApiEnvelope<{ deleted: number }>>('/notifications');
  return response.data;
}