import { z } from 'zod';
import { ROLES } from '../types/auth.types.js';

export const roleSchema = z.enum(ROLES);

/** Express route param `:id` — arrives as a string, coerced to a positive integer. */
export const idParamsSchema = z.object({
  id: z.coerce.number().int().positive('id must be a positive integer'),
});

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const orderSchema = z.enum(['asc', 'desc']).default('asc');
