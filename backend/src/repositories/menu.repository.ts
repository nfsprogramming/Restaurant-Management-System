import { prisma } from '../config/database.js';
import { syncSequence } from '../utils/sequence.js';
import type { CreateMenuItemInput, ListMenuQuery, UpdateMenuItemInput } from '../validators/menu.validators.js';

export interface MenuRecord {
  id: number;
  name: string;
  category: string;
  price: { toString(): string };
  available: boolean;
}

const safeSelect = { id: true, name: true, category: true, price: true, available: true } as const;

export async function listMenuItems(query: ListMenuQuery): Promise<MenuRecord[]> {
  return prisma.menuItem.findMany({
    where: {
      ...(query.search !== undefined
        ? { name: { contains: query.search, mode: 'insensitive' as const } }
        : {}),
      ...(query.category !== undefined ? { category: query.category } : {}),
      ...(query.available !== undefined ? { available: query.available } : {}),
    },
    select: safeSelect,
    orderBy: { [query.sort]: query.order },
  });
}

export function findMenuItemById(id: number): Promise<MenuRecord | null> {
  return prisma.menuItem.findUnique({ where: { id }, select: safeSelect });
}

/**
 * Create with an optional client-supplied id (Java console parity: the user
 * types the ID). Autoincrement ids are used when omitted. After an explicit
 * insert the sequence must be advanced so the next auto id stays unique.
 */
export async function createMenuItem(input: CreateMenuItemInput): Promise<MenuRecord> {
  const data = {
    ...(input.id !== undefined ? { id: input.id } : {}),
    name: input.name,
    category: input.category,
    price: input.price,
    available: input.available ?? true,
  };
  const created = await prisma.menuItem.create({ data, select: safeSelect });
  if (input.id !== undefined) {
    await syncSequence('MenuItem', 'id');
  }
  return created;
}

export function updateMenuItem(id: number, patch: UpdateMenuItemInput): Promise<MenuRecord> {
  return prisma.menuItem.update({
    where: { id },
    data: {
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.category !== undefined ? { category: patch.category } : {}),
      ...(patch.price !== undefined ? { price: patch.price } : {}),
      ...(patch.available !== undefined ? { available: patch.available } : {}),
    },
    select: safeSelect,
  });
}

/** Hard delete — Java console has no soft delete; order history keeps snapshots. */
export function deleteMenuItem(id: number): Promise<MenuRecord> {
  return prisma.menuItem.delete({ where: { id }, select: safeSelect });
}

/** Derived categories: Java stores category as free text on FoodItem only. */
export async function listDistinctCategories(): Promise<string[]> {
  const rows = await prisma.menuItem.findMany({
    distinct: ['category'],
    where: {},
    orderBy: { category: 'asc' },
    select: { category: true },
  });
  return rows.map((row) => row.category);
}
