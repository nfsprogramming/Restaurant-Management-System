import { z } from 'zod';

/**
 * Java RestaurantTable has EXACTLY three fields: tableNumber, capacity, status.
 * No name/section/isActive/timestamps exist — none are added.
 * Status enum = Java TableStatus (AVAILABLE | OCCUPIED | RESERVED).
 */
export const tableStatusSchema = z.enum(['AVAILABLE', 'OCCUPIED', 'RESERVED']);
export type TableStatusValue = z.infer<typeof tableStatusSchema>;

export const tableNumberParamsSchema = z.object({
  tableNumber: z.coerce
    .number({ error: 'tableNumber must be a number' })
    .int('tableNumber must be an integer')
    .min(1, 'tableNumber must be at least 1')
    .max(9999, 'tableNumber must be at most 9999'),
});

/** Java console "Add Table": number + capacity only; status always AVAILABLE. */
export const createTableSchema = z.object({
  tableNumber: z
    .number({ error: 'tableNumber must be a number' })
    .int('tableNumber must be an integer')
    .min(1, 'tableNumber must be at least 1')
    .max(9999, 'tableNumber must be at most 9999'),
  capacity: z
    .number({ error: 'capacity must be a number' })
    .int('capacity must be an integer')
    .min(1, 'capacity must be at least 1')
    .max(100, 'capacity must be at most 100'),
});
export type CreateTableInput = z.infer<typeof createTableSchema>;

export const updateTableSchema = z.object({
  capacity: z
    .number({ error: 'capacity must be a number' })
    .int('capacity must be an integer')
    .min(1, 'capacity must be at least 1')
    .max(100, 'capacity must be at most 100'),
});
export type UpdateTableInput = z.infer<typeof updateTableSchema>;

/** Java "Change Table Status": the three enum values only (console rejects other choices). */
export const setTableStatusSchema = z.object({
  status: tableStatusSchema,
});
export type SetTableStatusInput = z.infer<typeof setTableStatusSchema>;

/** Additive server-side filter (displayAvailableTables / UI chips). */
export const listTablesQuerySchema = z.object({
  status: tableStatusSchema.optional(),
});
export type ListTablesQuery = z.infer<typeof listTablesQuerySchema>;
