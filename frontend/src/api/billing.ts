import { http } from './client';
import type { Bill } from './types';

export function getBill(orderId: string): Promise<Bill> {
  return http.get<Bill>(`/orders/${orderId}/bill`);
}
