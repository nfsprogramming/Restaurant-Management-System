import { z } from 'zod';

/**
 * Command Center query validation (Novelty 10).
 *
 * `section` allows a dashboard to load one module independently, which is how
 * partial loading works without a second endpoint per module.
 */

export const COMMAND_CENTER_SECTIONS = [
  'pressure',
  'kitchen',
  'floor',
  'orders',
  'demand',
  'supply',
  'attention',
  'predictions',
  'recentChanges',
] as const;

export type CommandCenterSection = (typeof COMMAND_CENTER_SECTIONS)[number];

export const commandCenterQuerySchema = z.object({
  // Deliberately a plain string: the controller owns the unknown-section
  // contract (400 + the `allowed` list so a client can self-correct). An enum
  // here would reject first with a generic validation error and make that
  // branch unreachable.
  section: z.string().optional(),
  /** Upper bound on the overview order list; clamped server-side. */
  orderLimit: z.coerce.number().int().min(1).max(50).optional(),
});

export type CommandCenterQuery = z.infer<typeof commandCenterQuerySchema>;

export const attentionQuerySchema = z.object({
  /** Upper bound on returned items; the queue itself is already deduplicated. */
  limit: z.coerce.number().int().min(1).max(50).optional(),
});

export type AttentionQuery = z.infer<typeof attentionQuerySchema>;

export const changesQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).optional(),
});

export type ChangesQuery = z.infer<typeof changesQuerySchema>;