import type { RequestHandler } from 'express';
import * as syncService from '../services/sync.service.js';
import type { SyncBatch } from '../validators/sync.validators.js';
import { UnauthorizedError } from '../errors/AppError.js';

/**
 * SYNC handlers (Novelty 8). Thin: claim/execute/complete and per-operation
 * authorization live in sync.service.ts.
 */

/**
 * POST /api/v1/sync — replay a queued offline batch.
 *
 * Always 200 when the batch itself is well-formed: partial failure is carried
 * per operation inside the body (applied/duplicate/conflict/failed/pending),
 * because a 4xx for the batch would make the client re-send the entries that
 * already succeeded.
 */
export const syncHandler: RequestHandler = async (req, res, next) => {
  try {
    if (!req.user) throw new UnauthorizedError();
    const { operations } = req.body as SyncBatch;
    const result = await syncService.syncBatch(operations, {
      userId: req.user.id,
      role: req.user.role,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
};

/** GET /api/v1/sync/capabilities — supported operations and batch limits. */
export const syncCapabilitiesHandler: RequestHandler = async (_req, res, next) => {
  try {
    res.json(syncService.syncCapabilities());
  } catch (err) {
    next(err);
  }
};