import { logger } from '../config/logger.js';
import { ConflictError, NotFoundError } from '../errors/AppError.js';
import { toMenuItem } from '../models/dto.js';
import * as menuRepo from '../repositories/menu.repository.js';
import type { CreateMenuItemInput, ListMenuQuery, UpdateMenuItemInput } from '../validators/menu.validators.js';

function isPrismaCode(err: unknown, code: string): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === code;
}

export async function listMenuItems(query: ListMenuQuery) {
  const rows = await menuRepo.listMenuItems(query);
  return rows.map(toMenuItem);
}

export async function getMenuItemById(id: number) {
  const row = await menuRepo.findMenuItemById(id);
  if (!row) throw new NotFoundError('Food item');
  return toMenuItem(row);
}

/** Java parity: duplicate id is rejected (console: "Duplicate ID Detected"). */
export async function createMenuItem(input: CreateMenuItemInput) {
  try {
    const row = await menuRepo.createMenuItem(input);
    logger.info({ event: 'MENU_CREATED', foodId: row.id }, 'menu item created');
    return toMenuItem(row);
  } catch (err) {
    if (isPrismaCode(err, 'P2002')) throw new ConflictError('Duplicate ID Detected');
    throw err;
  }
}

export async function updateMenuItem(id: number, patch: UpdateMenuItemInput) {
  try {
    const row = await menuRepo.updateMenuItem(id, patch);
    logger.info({ event: 'MENU_UPDATED', foodId: id, fields: Object.keys(patch) }, 'menu item updated');
    return toMenuItem(row);
  } catch (err) {
    if (isPrismaCode(err, 'P2025')) throw new NotFoundError('Food item');
    throw err;
  }
}

export async function deleteMenuItem(id: number) {
  try {
    const row = await menuRepo.deleteMenuItem(id);
    logger.info({ event: 'MENU_DELETED', foodId: id }, 'menu item deleted');
    return toMenuItem(row);
  } catch (err) {
    if (isPrismaCode(err, 'P2025')) throw new NotFoundError('Food item');
    throw err;
  }
}
