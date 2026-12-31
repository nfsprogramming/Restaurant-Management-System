import {
  projectOrderItems,
  type OrderRow,
  type SalesReportDto,
  type TopSellingItemDto,
} from '../models/dto.js';
import * as orderRepo from '../repositories/order.repository.js';
import { computeBillFromCents } from './billing-calculation.service.js';
import { centsToNumber } from '../utils/money.js';

/**
 * Reporting aggregation — the single source of truth shared by the dashboard
 * overview (dashboard.service.ts) and the sales report (this file), so the
 * two endpoints can NEVER disagree (§46 revenue consistency).
 *
 * Source of truth: Java `ReportService.generateReport` (Main.java:778-842)
 * for counts/revenue/top items, and legacy `GET /api/reports/dashboard`
 * (routes.ts:162-174) for the 5-key dashboard shape. Definitions:
 *
 *   revenue        = Σ per-order bill finalTotal over status COMPLETED orders
 *                    (legacy/Java: `total × 1.05` per completed order — same
 *                    paisa; Phase 8 integer-cents half-up instead of floats.
 *                    Counted BY STATUS, not by payment: manually completed
 *                    orders with no Payment row still count — Java filters
 *                    `o.status === COMPLETED`, routes.ts:165.)
 *   totalOrders    = ALL orders incl. cancelled (orders.length)
 *   pending/active = status ∉ {COMPLETED, CANCELLED} (Java's else-branch, 804)
 *   top items      = quantity per food NAME snapshot across COMPLETED orders
 *                    only (797-800), capped at 3 (817+)
 *
 * No date/time dimension exists anywhere (orders have no timestamps) — no
 * filters, no timezone, nothing to localize (docs 18/19).
 */
export interface OrderAggregate {
  totalOrders: number;
  completedOrders: number;
  cancelledOrders: number;
  pendingOrders: number;
  revenueCents: number;
  itemSales: Map<string, number>;
}

/** Java ReportService's single pass over all orders (Main.java:793-806). */
export function aggregateOrders(rows: OrderRow[]): OrderAggregate {
  const result: OrderAggregate = {
    totalOrders: rows.length,
    completedOrders: 0,
    cancelledOrders: 0,
    pendingOrders: 0,
    revenueCents: 0,
    itemSales: new Map(),
  };
  for (const row of rows) {
    if (row.status === 'COMPLETED') {
      result.completedOrders++;
      const { items, totalCents } = projectOrderItems(row.items);
      result.revenueCents += computeBillFromCents(totalCents).finalTotalCents;
      for (const item of items) {
        result.itemSales.set(item.foodItem.name, (result.itemSales.get(item.foodItem.name) ?? 0) + item.quantity);
      }
    } else if (row.status === 'CANCELLED') {
      result.cancelledOrders++;
    } else {
      result.pendingOrders++; // Java's else-branch = active board statuses
    }
  }
  return result;
}

/**
 * GET /api/v1/reports/sales — ADMIN only (Java console: Generate Report lives
 * in adminDashboard only, Main.java:78/88). NODE_NATIVE_ENHANCEMENT in
 * transport only (Java printed to console; docs 19 option C / doc 29 future
 * #3 chose an additive HTTP mirror — see PHASE-10-NODE-ENHANCEMENTS.md):
 * every metric, filter rule, and ordering rule is Java's.
 */
export async function getSalesReport(): Promise<SalesReportDto> {
  const rows = await orderRepo.listOrders();
  const stats = aggregateOrders(rows);
  const topSellingItems: TopSellingItemDto[] = [...stats.itemSales.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 3)
    .map(([name, quantitySold]) => ({ name, quantitySold }));
  return {
    totalOrders: stats.totalOrders,
    completedOrders: stats.completedOrders,
    cancelledOrders: stats.cancelledOrders,
    pendingOrders: stats.pendingOrders,
    totalRevenue: centsToNumber(stats.revenueCents),
    topSellingItems,
  };
}
