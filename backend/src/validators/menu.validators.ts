import { z } from 'zod';
import { orderSchema } from './common.validators.js';

/**
 * FoodItem fields are exactly the Java model:
 * id(int), name, category(free text), price(double), available(boolean).
 * Validation mirrors Java console input rules (InputUtil.readString rejects
 * empty name/category; ID required for add) with documented Node additions:
 * price must be finite and non-negative; length caps.
 */
const nameSchema = z
  .string({ error: 'Name is required' })
  .trim()
  .min(1, 'Name cannot be empty')
  .max(100, 'Name must be at most 100 characters');

const categorySchema = z
  .string({ error: 'Category is required' })
  .trim()
  .min(1, 'Category cannot be empty')
  .max(50, 'Category must be at most 50 characters');

const priceSchema = z
  .number({ error: 'Price must be a number' })
  .refine((value) => Number.isFinite(value), 'Price must be a finite number')
  .min(0, 'Price cannot be negative');

const idSchema = z
  .number({ error: 'id must be a number' })
  .int('id must be an integer')
  .positive('id must be a positive integer');

export const createMenuItemSchema = z.object({
  id: idSchema.optional(),
  name: nameSchema,
  category: categorySchema,
  price: priceSchema,
  available: z.boolean().optional(),
});
export type CreateMenuItemInput = z.infer<typeof createMenuItemSchema>;

export const updateMenuItemSchema = z
  .object({
    name: nameSchema.optional(),
    category: categorySchema.optional(),
    price: priceSchema.optional(),
    available: z.boolean().optional(),
  })
  .refine(
    (value) =>
      value.name !== undefined ||
      value.category !== undefined ||
      value.price !== undefined ||
      value.available !== undefined,
    { error: 'Provide at least one field to update' },
  );
export type UpdateMenuItemInput = z.infer<typeof updateMenuItemSchema>;

export const listMenuQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  category: z.string().trim().max(50).optional(),
  available: z
    .enum(['true', 'false'], { error: 'available must be true or false' })
    .transform((value) => value === 'true')
    .optional(),
  sort: z.enum(['id', 'name', 'price']).default('id'),
  order: orderSchema,
});
export type ListMenuQuery = z.infer<typeof listMenuQuerySchema>;
