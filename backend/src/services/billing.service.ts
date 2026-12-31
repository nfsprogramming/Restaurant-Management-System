import { logger } from '../config/logger.js';
import { NotFoundError } from '../errors/AppError.js';
import type { BillDto } from '../models/dto.js';
import * as orderRepo from '../repositories/order.repository.js';
import { toBill } from './billing-calculation.service.js';

/**
 * Billing service — Java has NO bill/invoice entity: the bill is COMPUTED ON
 * READ from the order (BillingService.generateBill Main.java:390-434 prints
 * it; legacy GET /orders/:orderId/bill returns the JSON form). Consequently:
 * - no bill creation/persistence → nothing to duplicate (§28), finalize (§26),
 *   cancel (§18), or corrupt (§50) — the order + item snapshots are the
 *   authoritative financial record (immutability guaranteed by Phase 6);
 * - no invoice numbering (§29), no bill status machine (§25) — `status` in the
 *   response is the ORDER status, exactly as legacy routes.ts:131 returns it;
 * - a single read = one indexed query, transaction-free (§53 N/A for reads).
 * Phase 9 charges `finalTotal` (== legacy amount = total × 1.05, proven in
 * billing-calculation tests).
 */
export async function getBill(orderId: string): Promise<BillDto> {
  const row = await orderRepo.findOrderById(orderId);
  if (!row) throw new NotFoundError('Order');

  const dto = toBill(row);
  logger.info(
    { event: 'BILL_VIEWED', orderId: dto.orderId, status: dto.status, finalTotal: dto.finalTotal },
    'bill generated',
  );
  return dto;
}
