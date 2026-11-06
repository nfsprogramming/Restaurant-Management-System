import type { Order } from '../api/types';

/**
 * Top-selling items — derived client-side from GET /api/orders using the exact
 * rule of the backend's Java ReportService: sum item quantities over COMPLETED
 * orders only. Display-only aggregation (documented in 19-REPORTING.md Option B).
 */
export interface TopItem {
  name: string;
  quantity: number;
  revenue: number;
}

export function computeTopItems(orders: Order[], limit = 5): TopItem[] {
  const map = new Map<string, TopItem>();
  for (const order of orders) {
    if (order.status !== 'COMPLETED') continue;
    for (const line of order.items) {
      const key = line.foodItem.name;
      const existing = map.get(key);
      if (existing) {
        existing.quantity += line.quantity;
        existing.revenue += line.subtotal;
      } else {
        map.set(key, { name: key, quantity: line.quantity, revenue: line.subtotal });
      }
    }
  }
  return [...map.values()].sort((a, b) => b.quantity - a.quantity).slice(0, limit);
}

export interface StatusCount {
  status: Order['status'];
  count: number;
}

export function countByStatus(orders: Order[]): StatusCount[] {
  const counts = new Map<Order['status'], number>();
  for (const order of orders) counts.set(order.status, (counts.get(order.status) ?? 0) + 1);
  return [...counts.entries()]
    .map(([status, count]) => ({ status, count }))
    .sort((a, b) => b.count - a.count);
}

/** Latest orders in insertion order (backend has no timestamps — labeled honestly in UI). */
export function latestOrders(orders: Order[], limit = 6): Order[] {
  return [...orders].slice(-limit).reverse();
}
