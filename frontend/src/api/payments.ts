import { http } from './client';
import type { PaymentMethod, PayResponse } from './types';

export function payOrder(orderId: string, method: PaymentMethod): Promise<PayResponse> {
  return http.post<PayResponse>(`/orders/${orderId}/pay`, { method });
}
