import type { RequestHandler } from 'express';
import * as commandCenterService from '../services/command-center.service.js';
import { getAttentionQueue, getRecentChanges } from '../services/attention.service.js';
import {
  COMMAND_CENTER_SECTIONS,
  type AttentionQuery,
  type ChangesQuery,
  type CommandCenterQuery,
} from '../validators/command-center.validators.js';

/**
 * Command Center handlers (Novelty 10). Thin, like every controller: all
 * aggregation lives in command-center.service.ts and attention.service.ts.
 */

/** GET /api/v1/command-center — unified operational snapshot. */
export const getCommandCenterHandler: RequestHandler = async (req, res, next) => {
  try {
    const query = req.query as unknown as CommandCenterQuery;
    const snapshot = await commandCenterService.getCommandCenterSnapshot();

    if (query.section) {
      const section = COMMAND_CENTER_SECTIONS.find((entry) => entry === query.section);
      if (!section) {
        res.status(400).json({ error: 'Unknown section', allowed: COMMAND_CENTER_SECTIONS });
        return;
      }
      res.setHeader('Cache-Control', 'private, max-age=10, stale-while-revalidate=30');
      res.json({
        generatedAt: snapshot.generatedAt,
        operationalState: snapshot.operationalState,
        freshness: snapshot.freshness,
        section,
        status: snapshot.sections[section].status,
        reason: snapshot.sections[section].reason ?? null,
        data: snapshot.sections[section].data,
      });
      return;
    }

    res.setHeader('Cache-Control', 'private, max-age=10, stale-while-revalidate=30');
    res.setHeader('X-Command-Center-Version', snapshot.version);
    res.json(snapshot);
  } catch (err) {
    next(err);
  }
};

/** GET /api/v1/command-center/attention — derived attention queue on its own. */
export const getAttentionHandler: RequestHandler = async (req, res, next) => {
  try {
    const { limit } = req.query as unknown as AttentionQuery;
    const queue = await getAttentionQueue();
    res.json({
      generatedAt: queue.generatedAt,
      total: queue.items.length,
      items: limit ? queue.items.slice(0, limit) : queue.items,
      limits: queue.limits,
    });
  } catch (err) {
    next(err);
  }
};

/** GET /api/v1/command-center/changes — grouped recent domain events. */
export const getChangesHandler: RequestHandler = async (req, res, next) => {
  try {
    const { limit } = req.query as unknown as ChangesQuery;
    res.json({ generatedAt: new Date().toISOString(), changes: await getRecentChanges(limit ?? 8) });
  } catch (err) {
    next(err);
  }
};