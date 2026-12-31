import { prisma } from '../config/database.js';

/**
 * Report persistence — reports aggregate ALL orders (Java ReportService
 * iterates `orderService.getAllOrders()`, Main.java:793) and count tables.
 * Order rows come from the shared `orderRepo.listOrders()` (same include as
 * GET /orders — no second query shape); this repository only adds the table
 * counters the dashboard needs.
 */
export interface TableCounts {
  total: number;
  available: number;
}

export async function getTableCounts(): Promise<TableCounts> {
  const [total, available] = await Promise.all([
    prisma.restaurantTable.count(),
    prisma.restaurantTable.count({ where: { status: 'AVAILABLE' } }),
  ]);
  return { total, available };
}
