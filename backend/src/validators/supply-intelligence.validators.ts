import { z } from 'zod';

/**
 * Supply-intelligence query (Novelty 6).
 *
 * No parameters are accepted. There is no inventory to filter, date-range or
 * page through, so any query parameter would be meaningless — `.strict()`
 * rejects unexpected input rather than silently ignoring it.
 */
export const supplyIntelligenceQuerySchema = z.object({}).strict();

export type SupplyIntelligenceQuery = z.infer<typeof supplyIntelligenceQuerySchema>;