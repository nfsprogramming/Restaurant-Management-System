import { z } from 'zod';

/**
 * Menu-demand query (Novelty 5).
 *
 * NO TIME RANGE PARAMETER — deliberately. `Order` has no timestamp column, so
 * there is no authoritative field to filter a date range against. Inventing
 * `from`/`to` would either be ignored (silently lying to the caller) or would
 * have to filter on Notification publish times, which is a different thing from
 * an order date and would make "historical range" mean two different things in
 * one product.
 *
 * The analysed window is instead DISCLOSED in every response
 * (readiness.evidence.earliestEventAt / latestEventAt), so a caller can always
 * see how much history actually exists — and is bounded by the database, not by
 * the caller. That satisfies the "no unlimited historical data" requirement
 * without inventing a filter.
 */
export const menuDemandQuerySchema = z.object({}).strict();

export type MenuDemandQuery = z.infer<typeof menuDemandQuerySchema>;