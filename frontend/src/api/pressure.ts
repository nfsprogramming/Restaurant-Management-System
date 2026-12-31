import { http } from './client';
import type {
  PressureExplanation,
  PressureHistory,
  PressureIndex,
} from './pressure-types';

/**
 * Queue Pressure Index client (Novelty 9).
 *
 * The index is consumed, never recomputed: the frontend has no copy of the
 * capacity ratios, percentile gates or aggregation rules, so it cannot drift
 * from the backend the way a duplicated threshold would.
 */

/** GET /pressure — overall state plus every component signal and its evidence. */
export function getPressureIndex(): Promise<PressureIndex> {
  return http.get<PressureIndex>('/pressure');
}

/** GET /pressure/components — component signals without the overall roll-up. */
export function getPressureComponents(): Promise<{
  generatedAt: string;
  components: PressureIndex['components'];
}> {
  return http.get('/pressure/components');
}

/** GET /pressure/explanation?signal= — narrative evidence for one signal. */
export function getPressureExplanation(signal: string): Promise<PressureExplanation> {
  return http.get<PressureExplanation>('/pressure/explanation', { signal });
}

/**
 * GET /pressure/history — bounded window. The backend may legitimately answer
 * `available: false`; that is a real answer, not an error, so this resolves
 * with the payload rather than throwing.
 */
export function getPressureHistory(params: {
  from: string;
  to?: string;
  interval?: '5m' | '15m' | '1h' | '6h' | '1d';
}): Promise<PressureHistory> {
  return http.get<PressureHistory>('/pressure/history', params);
}