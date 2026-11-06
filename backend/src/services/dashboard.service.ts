import { type DashboardStatsDto } from '../models/dto.js';
import * as orderRepo from '../repositories/order.repository.js';
import * as reportRepo from '../repositories/report.repository.js';
import { aggregateOrders } from './report.service.js';
import { centsToNumber } from '../utils/money.js';

/**
 * Dashboard summary service (§7) — builds the business overview from the
 * shared aggregation (single revenue definition, §46) plus live table counts.
 *
 * `GET /api/v1/reports/dashboard` = exact legacy 5-key contract
 * (routes.ts:162-174, frontend DashboardStats). Java has no dashboard object;
 * legacy defined these five fields and they are preserved verbatim. Every
 * number is derived from live database rows — nothing is stored, cached, or
 * hardcoded (§67).
 */
export async function getOverview(): Promise<DashboardStatsDto> {
  const [rows, tables] = await Promise.all([orderRepo.listOrders(), reportRepo.getTableCounts()]);
  const stats = aggregateOrders(rows);
  return {
    totalRevenue: centsToNumber(stats.revenueCents),
    totalOrders: stats.totalOrders,
    activeOrdersCount: stats.pendingOrders,
    availableTablesCount: tables.available,
    totalTables: tables.total,
  };
}
