import type { RequestHandler } from 'express';
import * as pressureService from '../services/pressure.service.js';
import {
  INTERVAL_MINUTES,
  type PressureExplanationQuery,
  type PressureHistoryQuery,
} from '../validators/pressure.validators.js';

/**
 * Queue Pressure Index handlers (Novelty 9). Thin, like every controller:
 * normalization, classification, aggregation and explanation live in
 * pressure-calculation.service.ts / pressure.service.ts.
 */

/** GET /api/v1/pressure — full Queue Pressure Index (overall + all components). */
export const getPressureHandler: RequestHandler = async (_req, res, next) => {
  try {
    const payload = await pressureService.getPressureIndex();
    res.setHeader('Cache-Control', 'private, max-age=10, stale-while-revalidate=30');
    res.setHeader('X-Pressure-Methodology', payload.methodology.version);
    res.json(payload);
  } catch (err) {
    next(err);
  }
};

/** GET /api/v1/pressure/components — component signals without the overall roll-up. */
export const getPressureComponentsHandler: RequestHandler = async (_req, res, next) => {
  try {
    res.json(await pressureService.getPressureComponents());
  } catch (err) {
    next(err);
  }
};

/** GET /api/v1/pressure/explanation?signal=kitchen — narrative evidence for one signal. */
export const getPressureExplanationHandler: RequestHandler = async (req, res, next) => {
  try {
    const { signal } = req.query as unknown as PressureExplanationQuery;
    res.json(await pressureService.getPressureExplanation(signal));
  } catch (err) {
    next(err);
  }
};

/** GET /api/v1/pressure/history?from=&interval= — pressure timeline (see service for honesty rules). */
export const getPressureHistoryHandler: RequestHandler = async (req, res, next) => {
  try {
    const query = req.query as unknown as PressureHistoryQuery;
    const fromMs = Date.parse(query.from);
    const toMs = query.to ? Date.parse(query.to) : Date.now();
    res.json(
      await pressureService.getPressureHistory({
        fromMs,
        toMs,
        intervalMinutes: INTERVAL_MINUTES[query.interval] ?? 15,
      }),
    );
  } catch (err) {
    next(err);
  }
};