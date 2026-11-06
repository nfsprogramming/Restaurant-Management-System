import { logger } from '../config/logger.js';
import {
  ConflictError,
  NotFoundError,
  TableUnavailableError,
} from '../errors/AppError.js';
import * as tableRepo from '../repositories/table.repository.js';
import type { CreateTableInput, ListTablesQuery, SetTableStatusInput } from '../validators/table.validators.js';

function isPrismaCode(err: unknown, code: string): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === code;
}

export function listTables(query: ListTablesQuery) {
  return tableRepo.listTables(query);
}

export async function getTable(tableNumber: number) {
  const row = await tableRepo.findTable(tableNumber);
  if (!row) throw new NotFoundError('Table');
  return row;
}

/** Java manageTables "Add Table": duplicate number rejected, row starts AVAILABLE. */
export async function createTable(input: CreateTableInput) {
  try {
    const row = await tableRepo.createTable(input.tableNumber, input.capacity);
    logger.info({ event: 'TABLE_CREATED', tableNumber: row.tableNumber, capacity: row.capacity }, 'table created');
    return row;
  } catch (err) {
    if (isPrismaCode(err, 'P2002')) throw new ConflictError('Duplicate ID Detected!');
    throw err;
  }
}

/** Java manageTables "Change Table Status" — any status, any time (no transition rules). */
export async function setTableStatus(tableNumber: number, input: SetTableStatusInput) {
  try {
    const row = await tableRepo.setTableStatus(tableNumber, input.status);
    logger.info({ event: 'TABLE_STATUS_CHANGED', tableNumber, status: input.status }, 'table status changed');
    return row;
  } catch (err) {
    if (isPrismaCode(err, 'P2025')) throw new NotFoundError('Table');
    throw err;
  }
}

/**
 * Server-side availability check — Java createOrder rule:
 * `table == null || table.getStatus() != AVAILABLE → "Invalid or unavailable table."`
 * (missing and unavailable tables share one message, exactly as Java prints it).
 *
 * This is the integration point for Phase 6 order creation (assignment).
 * Callers must re-check inside the same transaction as the assignment write.
 */
export async function assertTableAvailable(tableNumber: number): Promise<void> {
  const row = await tableRepo.findTable(tableNumber);
  if (!row || row.status !== 'AVAILABLE') {
    logger.warn({ event: 'TABLE_UNAVAILABLE', tableNumber }, 'availability check rejected');
    throw new TableUnavailableError();
  }
}
