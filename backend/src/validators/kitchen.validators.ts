import { z } from 'zod';
import { orderStatusSchema } from './order.validators.js';

/**
 * Kitchen queue query — doc 15 board semantics:
 * - Default (no param): the 4 active board statuses PENDING/PREPARING/READY/
 *   SERVED; "Terminal orders excluded from board (filtered by status)".
 * - `status` narrows to any single Java OrderStatus value (explicit override,
 *   e.g. ?status=COMPLETED for history lookups).
 * - Java has NO timestamps, priority, order type, or search fields — date/
 *   priority/orderType/search/pagination params do not exist and are not
 *   invented; unknown params are ignored (same as the tables/menu filters).
 */
export const kitchenOrdersQuerySchema = z.object({
  status: orderStatusSchema.optional(),
});
export type KitchenOrdersQuery = z.infer<typeof kitchenOrdersQuerySchema>;
