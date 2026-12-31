import { z } from 'zod';

/**
 * Queue Pressure Index query validation (Novelty 9).
 *
 * Unknown params are ignored (same convention as the tables/menu filters).
 * The history window is bounded so a single request cannot ask the database
 * for an unbounded scan.
 */

export const PRESSURE_HISTORY_MAX_DAYS = 30;

export const pressureSignalSchema = z.enum([
  'kitchen',
  'orderFlow',
  'tables',
  'demand',
  'reservations',
  'inventory',
  'waste',
  'overall',
]);

const isoDate = z
  .string()
  .datetime({ offset: true })
  .or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD or ISO 8601'));

export const pressureHistoryQuerySchema = z
  .object({
    from: isoDate,
    to: isoDate.optional(),
    interval: z.enum(['5m', '15m', '1h', '6h', '1d']).default('15m'),
  })
  .refine(
    (value) => {
      const from = Date.parse(value.from);
      const to = value.to ? Date.parse(value.to) : Date.now();
      return from <= to;
    },
    { message: 'from must not be after to', path: ['from'] },
  )
  .refine(
    (value) => {
      const from = Date.parse(value.from);
      return from >= Date.now() - PRESSURE_HISTORY_MAX_DAYS * 86_400_000;
    },
    {
      message: `from must not be older than ${PRESSURE_HISTORY_MAX_DAYS} days`,
      path: ['from'],
    },
  );

export type PressureHistoryQuery = z.infer<typeof pressureHistoryQuerySchema>;

export const pressureExplanationQuerySchema = z.object({
  signal: pressureSignalSchema,
});

export type PressureExplanationQuery = z.infer<typeof pressureExplanationQuerySchema>;

export const INTERVAL_MINUTES: Record<string, number> = {
  '5m': 5,
  '15m': 15,
  '1h': 60,
  '6h': 360,
  '1d': 1440,
};