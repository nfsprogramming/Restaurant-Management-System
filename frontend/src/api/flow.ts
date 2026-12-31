import { http } from './client';
import type { FlowSummary, FlowSummaryParams, OrderFlowDetail } from './flow-types';

/**
 * Novelty 3 — order flow intelligence (docs/novelty-3/05-API-CONTRACT).
 * Stage durations come from real recorded lifecycle events; NOT_AVAILABLE
 * must be rendered as "no data", never as zero.
 */

/** GET /orders/flow/summary — live active-order flows + historical baseline. */
export function getFlowSummary(params: FlowSummaryParams = {}): Promise<FlowSummary> {
  return http.get<FlowSummary>('/orders/flow/summary', {
    status: params.status,
    stage: params.stage,
    minSeconds: params.minSeconds,
  });
}

/** GET /orders/flow/:orderId — one order's timeline, stages and bottleneck. */
export function getOrderFlow(orderId: string): Promise<OrderFlowDetail> {
  return http.get<OrderFlowDetail>(`/orders/flow/${encodeURIComponent(orderId)}`);
}
