import type { RequestHandler } from 'express';
import * as supplyService from '../services/supply-intelligence.service.js';
import { getIntegrityFindings } from '../repositories/supply-integrity.repository.js';
import { listItemDemand } from '../repositories/menu-demand.repository.js';

/**
 * Supply-intelligence endpoint (Novelty 6) — thin, read-only, declaration-first.
 *
 *   GET /api/v1/menu/supply-intelligence
 *        → capability matrix + menu listing observation + data-integrity checks
 *
 * It computes no inventory metric because none is computable. Its purpose is to
 * make that boundary explicit and machine-readable rather than leaving a future
 * reader to assume a supply-chain feature exists.
 */
export const getSupplyIntelligenceHandler: RequestHandler = async (_req, res, next) => {
  try {
    // Reuse Novelty 5's authoritative item demand query — no duplicate logic.
    const [rows, integrity] = await Promise.all([listItemDemand(), getIntegrityFindings()]);

    const listingRows = rows.map((row) => ({
      id: row.id,
      name: row.name,
      category: row.category,
      available: row.available,
      // Net units: completed + in-flight (see Novelty 5 demand definition).
      netUnits: row.completedUnits + row.inFlightUnits,
      ordersWithItem: row.ordersWithItem,
    }));

    res.json(supplyService.buildSupplyResponse(listingRows, integrity));
  } catch (err) {
    next(err);
  }
};