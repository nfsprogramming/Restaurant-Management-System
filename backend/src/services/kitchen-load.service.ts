import type { OrderWithItems } from '../repositories/order.repository.js';

/**
 * CURRENT kitchen load (Novelty 2) — the deterministic "now" half of the
 * prediction feature. docs/novelty-2/02-KITCHEN-LOAD-DEFINITION.md is the
 * authoritative definition; this file implements it verbatim.
 *
 * The kitchen metric is item-based because the data model only tracks status
 * per ORDER (no per-item kitchen status, no stations, no timestamps — audit
 * doc 01). An order occupies the kitchen from PENDING until it leaves the
 * board, so the active workload is:
 *
 *   W(t) = Σ quantity(orderItem) over orders with status PENDING or PREPARING
 *
 * READY/SERVED items no longer consume kitchen capacity. The snapshot reuses
 * the SAME repository query as the kitchen board (listKitchenOrders) so this
 * metric can never disagree with what the kitchen staff see on screen.
 */

export type Pressure = 'LOW' | 'ELEVATED' | 'HIGH';

/** Pressure bands against configured capacity — deterministic, documented thresholds. */
export const PRESSURE_THRESHOLDS = { elevated: 60, high: 85 } as const;

export interface KitchenCategoryShare {
  category: string;
  items: number;
}

export interface KitchenActiveSnapshot {
  /** Σ quantity across orders still awaiting kitchen start (PENDING). */
  pendingItems: number;
  /** Σ quantity across orders in preparation (PREPARING). */
  preparingItems: number;
  /** Orders in either active kitchen status. */
  activeOrders: number;
  /** pendingItems + preparingItems — the kitchen workload W(t). */
  workloadItems: number;
  /** Category mix of active items (evidence for explanations), busiest first. */
  topCategories: KitchenCategoryShare[];
}

export function computeActiveSnapshot(orders: OrderWithItems[]): KitchenActiveSnapshot {
  let pendingItems = 0;
  let preparingItems = 0;
  let activeOrders = 0;
  const categories = new Map<string, number>();

  for (const order of orders) {
    // Only the two active kitchen statuses consume capacity — READY/SERVED/
    // COMPLETED/CANCELLED rows must never be counted, even if a caller hands
    // them to this function (defense in depth beyond the repository filter).
    if (order.status !== 'PENDING' && order.status !== 'PREPARING') continue;
    const target = order.status === 'PENDING' ? 'pending' : 'preparing';
    activeOrders += 1;
    for (const item of order.items) {
      const quantity = item.quantity;
      if (target === 'pending') pendingItems += quantity;
      else preparingItems += quantity;
      categories.set(item.itemCategory, (categories.get(item.itemCategory) ?? 0) + quantity);
    }
  }

  const topCategories = [...categories.entries()]
    .map(([category, items]) => ({ category, items }))
    .sort((a, b) => b.items - a.items || a.category.localeCompare(b.category));

  return {
    pendingItems,
    preparingItems,
    activeOrders,
    workloadItems: pendingItems + preparingItems,
    topCategories,
  };
}

/** Round(100 · workload / capacity) — capacity is env-validated ≥ 1. */
export function loadPercent(workloadItems: number, capacityItems: number): number {
  return Math.round((100 * workloadItems) / capacityItems);
}

export function pressureFor(loadPercentValue: number): Pressure {
  if (loadPercentValue >= PRESSURE_THRESHOLDS.high) return 'HIGH';
  if (loadPercentValue >= PRESSURE_THRESHOLDS.elevated) return 'ELEVATED';
  return 'LOW';
}
