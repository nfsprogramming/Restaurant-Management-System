import type { Role } from '../types/auth.types.js';
import type { OrderStatusValue } from '../validators/order.validators.js';
import type { PaymentMethodValue } from '../validators/payment.validators.js';
import { centsToNumber, toCents } from '../utils/money.js';

/** Safe user projection — the ONLY user shape ever returned by the API. */
export interface SafeUserDto {
  id: number;
  username: string;
  role: Role;
}

/** Menu item as consumed by the frontend — price MUST be a JSON number. */
export interface MenuItemDto {
  id: number;
  name: string;
  category: string;
  price: number;
  available: boolean;
}

interface UserRow {
  id: number;
  username: string;
  role: Role;
}

interface MenuRow {
  id: number;
  name: string;
  category: string;
  price: { toString(): string } | number;
  available: boolean;
}

export function toSafeUser(row: UserRow): SafeUserDto {
  return { id: row.id, username: row.username, role: row.role };
}

/** Prisma Decimal serializes to a string — convert to a real number for the API. */
export function toMenuItem(row: MenuRow): MenuItemDto {
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    price: typeof row.price === 'number' ? row.price : Number(row.price),
    available: row.available,
  };
}

/**
 * Embedded menu snapshot inside an order item (legacy embeds the food item object,
 * frontend/src/api/types.ts OrderItem.foodItem). Values are the ORDER-TIME snapshot:
 * price never changes when the menu later changes (docs 07, §10). `available` is
 * always true because Java only allows ordering available items at creation time.
 * `id` is null only when the menu row was subsequently deleted (FK SetNull, Phase 2).
 */
export interface OrderFoodItemDto {
  id: number | null;
  name: string;
  category: string;
  price: number;
  available: boolean;
}

export interface OrderItemDto {
  foodItem: OrderFoodItemDto;
  quantity: number;
  subtotal: number;
}

/** Legacy raw order shape — {orderId, tableNumber, status, total, items}. */
export interface OrderDto {
  orderId: string;
  tableNumber: number;
  status: OrderStatusValue;
  total: number;
  items: OrderItemDto[];
  payment?: PaymentDto | null;
}

/** Legacy bill shape — frontend/src/api/types.ts Bill (legacy routes.ts:125-132). */
export interface BillDto {
  orderId: string;
  items: OrderItemDto[];
  subtotal: number;
  gst: number;
  discount: number;
  finalTotal: number;
  status: OrderStatusValue;
}

/** Legacy payment shape — frontend/src/api/types.ts Payment (routes.ts:143-148). */
export interface PaymentDto {
  transactionId: string;
  orderId: string;
  amount: number;
  method: PaymentMethodValue;
  handledBy?: string | null;
}

/** Legacy dashboard shape — frontend DashboardStats (routes.ts:168-174, docs 18:5-15). */
export interface DashboardStatsDto {
  totalRevenue: number;
  totalOrders: number;
  activeOrdersCount: number;
  availableTablesCount: number;
  totalTables: number;
}

/** One row of Java ReportService's "Top Selling Items" list (Main.java:823). */
export interface TopSellingItemDto {
  name: string;
  quantitySold: number;
}

/** JSON projection of Java ReportService.generateReport (Main.java:808-827). */
export interface SalesReportDto {
  totalOrders: number;
  completedOrders: number;
  cancelledOrders: number;
  pendingOrders: number;
  totalRevenue: number;
  topSellingItems: TopSellingItemDto[];
}

/**
 * In-app notification row — NODE_NATIVE_ENHANCEMENT (doc 29 "notification
 * storage"; Java has no notification entity). `type` is one of the template
 * kinds in notifications/templates.ts; `data` holds structured extras
 * (ids/numbers/enums only — no PII), `readAt === null` = unread.
 */
export interface NotificationDto {
  id: number;
  eventId: string;
  type: string;
  title: string;
  message: string;
  data: Record<string, unknown> | null;
  readAt: string | null;
  createdAt: string;
}

interface DecimalLike {
  toString(): string;
}

interface OrderItemRow {
  foodItemId: number | null;
  itemName: string;
  itemCategory: string;
  itemPrice: DecimalLike | number;
  quantity: number;
  subtotal: DecimalLike | number;
}

export interface OrderRow {
  orderId: string;
  tableNumber: number;
  status: OrderStatusValue;
  items: OrderItemRow[];
  payment?: PaymentRowLike | null;
}

/**
 * Projects order-item rows to the legacy item DTOs and sums their subtotals
 * in integer cents (single source for order totals AND bill subtotals — §9:
 * billing reuses Phase 6's authoritative calculation, never re-reads the menu).
 */
export function projectOrderItems(items: OrderItemRow[]): { items: OrderItemDto[]; totalCents: number } {
  let totalCents = 0;
  const projected = items.map((item) => {
    const subtotalCents = toCents(item.subtotal);
    totalCents += subtotalCents;
    return {
      foodItem: {
        id: item.foodItemId,
        name: item.itemName,
        category: item.itemCategory,
        price: centsToNumber(toCents(item.itemPrice)),
        available: true,
      },
      quantity: item.quantity,
      subtotal: centsToNumber(subtotalCents),
    };
  });
  return { items: projected, totalCents };
}

/**
 * Order.total does not exist as a column — Java recomputes Σ item subtotals
 * (Main.java:643-648). All Decimal → number conversion goes through integer
 * cents so totals never drift (§11).
 */
export function toOrder(row: OrderRow): OrderDto {
  const { items, totalCents } = projectOrderItems(row.items);
  return {
    orderId: row.orderId,
    tableNumber: row.tableNumber,
    status: row.status,
    total: centsToNumber(totalCents),
    items,
    payment: row.payment ? toPayment(row.payment) : null,
  };
}

interface PaymentRowLike {
  transactionId: string;
  orderId: string;
  amount: DecimalLike | number;
  method: PaymentMethodValue;
  handledBy?: string | null;
}

/** Prisma Decimal serializes to a string — payment.amount is a JSON number (legacy double). */
export function toPayment(row: PaymentRowLike): PaymentDto {
  return {
    transactionId: row.transactionId,
    orderId: row.orderId,
    amount: typeof row.amount === 'number' ? row.amount : Number(row.amount),
    method: row.method,
    handledBy: row.handledBy ?? null,
  };
}
