import { prisma } from '../config/database.js';
import type { Prisma } from '../generated/prisma/client.js';

/**
 * Notification persistence — NODE_NATIVE_ENHANCEMENT (Java has no notification
 * entity). Every query is scoped by userId at the repository boundary (§18
 * ownership), ordered/paginated per the project convention (page/limit,
 * newest first), and indexed: (userId, createdAt) for the feed,
 * (userId, readAt) for unread counts, (eventId, userId) UNIQUE for idempotent
 * delivery (replay of the same event inserts nothing new — §83).
 */
export type NotificationRow = Prisma.NotificationGetPayload<object>;

export interface CreateNotificationRow {
  eventId: string;
  userId: number;
  type: string;
  title: string;
  message: string;
  data: Prisma.InputJsonValue;
}

/** skipDuplicates + UNIQUE(eventId,userId) = idempotent insert. */
export function createManyForEvent(rows: CreateNotificationRow[]): Promise<{ count: number }> {
  return prisma.notification.createMany({ data: rows, skipDuplicates: true });
}

export async function listForUser(
  userId: number,
  page: number,
  limit: number,
): Promise<{ items: NotificationRow[]; total: number }> {
  const [items, total] = await Promise.all([
    prisma.notification.findMany({
      where: { userId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.notification.count({ where: { userId } }),
  ]);
  return { items, total };
}

export function findForUser(userId: number, id: number): Promise<NotificationRow | null> {
  return prisma.notification.findFirst({ where: { id, userId } });
}

export function countUnread(userId: number): Promise<number> {
  return prisma.notification.count({ where: { userId, readAt: null } });
}

export async function markRead(userId: number, id: number): Promise<number> {
  const result = await prisma.notification.updateMany({
    where: { id, userId, readAt: null },
    data: { readAt: new Date() },
  });
  return result.count;
}

export async function markAllRead(userId: number): Promise<number> {
  const result = await prisma.notification.updateMany({
    where: { userId, readAt: null },
    data: { readAt: new Date() },
  });
  return result.count;
}

export async function deleteForUser(userId: number, id: number): Promise<number> {
  const result = await prisma.notification.deleteMany({ where: { id, userId } });
  return result.count;
}

export async function deleteAllForUser(userId: number): Promise<number> {
  const result = await prisma.notification.deleteMany({ where: { userId } });
  return result.count;
}

/** Audience of every domain event: ADMIN + STAFF users (the matrix — §51). */
export async function findRecipientIds(): Promise<number[]> {
  const users = await prisma.user.findMany({
    where: { role: { in: ['ADMIN', 'STAFF'] } },
    select: { id: true },
    orderBy: { id: 'asc' },
  });
  return users.map((user) => user.id);
}
