import { prisma } from '../config/database.js';
import type { ListTablesQuery, TableStatusValue } from '../validators/table.validators.js';

export interface TableRecord {
  tableNumber: number;
  capacity: number;
  status: TableStatusValue;
}

const safeSelect = { tableNumber: true, capacity: true, status: true } as const;

/** Java displayTables order — by table number. */
export function listTables(query: ListTablesQuery): Promise<TableRecord[]> {
  return prisma.restaurantTable.findMany({
    where: query.status !== undefined ? { status: query.status } : {},
    select: safeSelect,
    orderBy: { tableNumber: 'asc' },
  });
}

export function findTable(tableNumber: number): Promise<TableRecord | null> {
  return prisma.restaurantTable.findUnique({ where: { tableNumber }, select: safeSelect });
}

/** Java addTable — rows always start AVAILABLE (status never accepted from input). */
export function createTable(tableNumber: number, capacity: number): Promise<TableRecord> {
  return prisma.restaurantTable.create({
    data: { tableNumber, capacity, status: 'AVAILABLE' },
    select: safeSelect,
  });
}

/** Java setTableStatus — any status to any status (no transition rules in Java). */
export function setTableStatus(tableNumber: number, status: TableStatusValue): Promise<TableRecord> {
  return prisma.restaurantTable.update({
    where: { tableNumber },
    data: { status },
    select: safeSelect,
  });
}

export function updateTableCapacity(tableNumber: number, capacity: number): Promise<TableRecord> {
  return prisma.restaurantTable.update({
    where: { tableNumber },
    data: { capacity },
    select: safeSelect,
  });
}

export function deleteTable(tableNumber: number): Promise<TableRecord> {
  return prisma.restaurantTable.delete({ where: { tableNumber }, select: safeSelect });
}
