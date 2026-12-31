import type { OrderStatus, PaymentMethod, TableStatus } from '../api/types';

export type Tone = 'red' | 'dark-red' | 'orange' | 'green' | 'yellow' | 'slate' | 'warm';

interface Visual {
  label: string;
  tone: Tone;
}

const ORDER_VISUALS: Record<OrderStatus, Visual> = {
  PENDING: { label: 'Pending', tone: 'yellow' },
  PREPARING: { label: 'Preparing', tone: 'orange' },
  READY: { label: 'Ready', tone: 'green' },
  SERVED: { label: 'Served', tone: 'warm' },
  COMPLETED: { label: 'Completed', tone: 'green' },
  CANCELLED: { label: 'Cancelled', tone: 'red' },
};

const TABLE_VISUALS: Record<TableStatus, Visual> = {
  AVAILABLE: { label: 'Available', tone: 'green' },
  OCCUPIED: { label: 'Occupied', tone: 'red' },
  RESERVED: { label: 'Reserved', tone: 'orange' },
};

export function orderStatus(status: OrderStatus): Visual {
  return ORDER_VISUALS[status] ?? { label: status, tone: 'slate' };
}

export function tableStatus(status: TableStatus): Visual {
  return TABLE_VISUALS[status] ?? { label: status, tone: 'slate' };
}

export function paymentMethodLabel(method: PaymentMethod | string): string {
  return method === 'UPI' ? 'UPI' : method.charAt(0) + method.slice(1).toLowerCase();
}

/** Valid lifecycle transitions (the backend enforces this with 409 INVALID_ORDER_STATUS_TRANSITION; this helper provides UI action hints). */
export function nextOrderActions(status: OrderStatus): OrderStatus[] {
  switch (status) {
    case 'PENDING':
      return ['PREPARING', 'CANCELLED'];
    case 'PREPARING':
      return ['READY', 'CANCELLED'];
    case 'READY':
      return ['SERVED', 'CANCELLED'];
    case 'SERVED':
      return ['CANCELLED']; // completion happens by taking payment
    default:
      return [];
  }
}

export const ACTION_LABELS: Partial<Record<OrderStatus, string>> = {
  PREPARING: 'Start preparing',
  READY: 'Mark ready',
  SERVED: 'Mark served',
  COMPLETED: 'Complete',
  CANCELLED: 'Cancel order',
};

export function isTerminal(status: OrderStatus): boolean {
  return status === 'COMPLETED' || status === 'CANCELLED';
}

/** Statuses considered "active" by the backend dashboard (not completed, not cancelled). */
export function isActiveOrder(status: OrderStatus): boolean {
  return !isTerminal(status);
}

export function timeGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 5) return 'Good night';
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}
