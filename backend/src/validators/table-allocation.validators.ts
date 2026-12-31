import { z } from 'zod';

/**
 * Table-allocation query (Novelty 4 — Smart Table Allocation).
 *
 * SCOPE HONESTY (docs/novelty-4/02-RESERVATION-RULE-AUDIT.md):
 * this application has NO reservation entity, no reservation states, no
 * reservation time windows and no waitlist — verified against the Prisma
 * schema and the Java lineage quoted in src/docs/openapi.ts ("tables (no
 * reservation system exists in Java)"). Therefore this endpoint accepts NO
 * date/time parameter. Inventing `at=`/`from=`/`to=` would fabricate a
 * scheduling domain the backend cannot honour, and a recommendation for a
 * future slot could never be validated authoritatively.
 *
 * What it does accept is exactly what the data model can answer:
 *   - partySize: the party to seat right now (walk-in / immediate seating).
 */
export const tableAllocationQuerySchema = z.object({
  partySize: z.coerce
    .number({ error: 'partySize must be a number' })
    .int('partySize must be an integer')
    .min(1, 'partySize must be at least 1')
    .max(50, 'partySize cannot exceed the maximum table capacity of 50'),
});
export type TableAllocationQuery = z.infer<typeof tableAllocationQuerySchema>;