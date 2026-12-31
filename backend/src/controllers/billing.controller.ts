import type { RequestHandler } from 'express';
import * as billingService from '../services/billing.service.js';

/**
 * Billing endpoints keep the LEGACY raw shape (frontend/src/api/billing.ts):
 *   GET /orders/:orderId/bill → {orderId, items, subtotal, gst, discount,
 *                                finalTotal, status}
 * GET-only: bills are computed, never stored — there is nothing to create,
 * edit, finalize, or delete (Java has no bill entity). Client query/body
 * values are never read (server-authoritative math, §7).
 */

/** GET /api/v1/orders/:orderId/bill */
export const getBillHandler: RequestHandler = async (req, res, next) => {
  try {
    res.json(await billingService.getBill(String(req.params.orderId)));
  } catch (err) {
    next(err);
  }
};
