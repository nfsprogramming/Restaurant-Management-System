import { z } from 'zod';
import { orderSchema, paginationSchema, roleSchema } from './common.validators.js';

/**
 * Java has no user-creation flow, so these policies are Node additions
 * (documented in PHASE-4-COMPATIBILITY-AUDIT.md):
 *   - username: 3–64 chars, letters/digits/._-@
 *   - password: 8–72 chars (trimmed, matching Java login behavior which trims)
 */
const usernameSchema = z
  .string({ error: 'Username is required' })
  .trim()
  .min(3, 'Username must be at least 3 characters')
  .max(64, 'Username must be at most 64 characters')
  .regex(/^[A-Za-z0-9._@-]+$/, 'Username may only contain letters, digits and . _ - @');

const newPasswordSchema = z
  .string({ error: 'Password is required' })
  .trim()
  .min(8, 'Password must be at least 8 characters')
  .max(72, 'Password must be at most 72 characters (bcrypt limit)');

export const createUserSchema = z.object({
  username: usernameSchema,
  password: newPasswordSchema,
  role: roleSchema,
});
export type CreateUserInput = z.infer<typeof createUserSchema>;

export const updateUserSchema = z
  .object({
    role: roleSchema.optional(),
    password: newPasswordSchema.optional(),
  })
  .refine((value) => value.role !== undefined || value.password !== undefined, {
    error: 'Provide at least one field: role or password',
  });
export type UpdateUserInput = z.infer<typeof updateUserSchema>;

export const listUsersQuerySchema = paginationSchema.extend({
  search: z.string().trim().max(64).optional(),
  role: roleSchema.optional(),
  sort: z.enum(['id', 'username', 'role']).default('id'),
  order: orderSchema,
});
export type ListUsersQuery = z.infer<typeof listUsersQuerySchema>;
