import { z } from 'zod';

/**
 * Report query validation — the SUPPORTED FILTER SET IS EMPTY, by evidence:
 *
 * - Java has NO date/time filters anywhere: orders carry no timestamps at all
 *   (no createdAt/completedAt columns exist in the schema — docs 18/19 list
 *   time-series as future work, which requires a schema change first).
 * - Legacy `GET /api/reports/dashboard` accepted no parameters (routes.ts:162
 *   — the route reads `req.query` never).
 * - Therefore `?from/?to/?status/?sort/?page` etc. are all UNSUPPORTED.
 *
 * Behavior on unknown query params: IGNORED, never honored (legacy Express
 * parity — unknown query keys are simply not read). The empty object schema
 * parses every query to `{}` and the validate middleware asserts it without
 * assigning back (Express 5 exposes req.query as a getter — validate.ts:8).
 *
 * If a future phase adds timestamps (schema migration) + a documented filter,
 * add the key here — the middleware wiring in report.routes.ts already
 * validates this schema on both report endpoints.
 */
export const reportQuerySchema = z.object({});

export type ReportQuery = z.infer<typeof reportQuerySchema>;
