import { prisma } from '../config/database.js';
import type { Prisma } from '../generated/prisma/client.js';
import { ConflictError, NotFoundError, TableUnavailableError } from '../errors/AppError.js';
import type { AuthUser } from '../types/auth.types.js';

/** Each booking holds its table for this long. */
export const SLOT_MS = 2 * 60 * 60 * 1000;

const overlapping = (startsAt: Date) => ({
  status: 'CONFIRMED',
  startsAt: { gt: new Date(startsAt.getTime() - SLOT_MS), lt: new Date(startsAt.getTime() + SLOT_MS) },
});

export async function isHeldForSomeoneElse(tx: Prisma.TransactionClient, tableNumber: number, userId: number) {
  const held = await tx.reservation.findMany({ where: { tableNumber, ...overlapping(new Date()) } });
  return held.length > 0 && !held.some((r) => r.userId === userId);
}

export async function availability(startsAt: Date) {
  const [tables, booked] = await Promise.all([
    prisma.restaurantTable.findMany({ orderBy: { tableNumber: 'asc' } }),
    prisma.reservation.findMany({ where: overlapping(startsAt), select: { tableNumber: true } }),
  ]);
  const taken = new Set(booked.map((r) => r.tableNumber));
  return tables.map((t) => ({
    tableNumber: t.tableNumber,
    capacity: t.capacity,
    status: taken.has(t.tableNumber) ? 'RESERVED' : 'AVAILABLE',
  }));
}

export function listReservations(viewer: AuthUser) {
  return prisma.reservation.findMany({
    where: {
      status: 'CONFIRMED',
      startsAt: { gt: new Date(Date.now() - SLOT_MS) },
      ...(viewer.role === 'CUSTOMER' ? { userId: viewer.id } : {}),
    },
    orderBy: { startsAt: 'asc' },
    take: 100,
  });
}

export interface NewReservation { tableNumber: number; guestName: string; guests: number; startsAt: Date }

export function createReservation(input: NewReservation, viewer: AuthUser) {
  return prisma.$transaction(async (tx) => {
    // Row lock so two requests cannot book the same slot at once.
    await tx.$queryRaw`SELECT 1 FROM "RestaurantTable" WHERE "tableNumber" = ${input.tableNumber} FOR UPDATE`;
    const table = await tx.restaurantTable.findUnique({ where: { tableNumber: input.tableNumber } });
    if (!table) throw new NotFoundError('Table');
    if (input.guests > table.capacity) throw new ConflictError(`Table ${table.tableNumber} seats ${table.capacity}`);
    const clash = await tx.reservation.count({
      where: { tableNumber: input.tableNumber, ...overlapping(input.startsAt) },
    });
    if (clash > 0) throw new TableUnavailableError();
    if (viewer.role === 'CUSTOMER') {
      const mine = await tx.reservation.count({
        where: { userId: viewer.id, status: 'CONFIRMED', startsAt: { gt: new Date() } },
      });
      if (mine >= 3) throw new ConflictError('You already have 3 upcoming reservations');
    }
    return tx.reservation.create({ data: { ...input, userId: viewer.id } });
  });
}

export async function cancelReservation(id: number, viewer: AuthUser) {
  const { count } = await prisma.reservation.updateMany({
    where: { id, status: 'CONFIRMED', ...(viewer.role === 'CUSTOMER' ? { userId: viewer.id } : {}) },
    data: { status: 'CANCELLED' },
  });
  if (count === 0) throw new NotFoundError('Reservation');
}
