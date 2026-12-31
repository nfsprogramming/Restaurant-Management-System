// Domain types — mirrored 1:1 from the Node.js backend DTOs
// (backend-node/src/models/dto.ts, OpenAPI 0.13.0). Never invent fields the
// backend does not return.

export type Role = 'ADMIN' | 'STAFF' | 'CUSTOMER';
export type TableStatus = 'AVAILABLE' | 'OCCUPIED' | 'RESERVED';
export type OrderStatus =
  | 'PENDING'
  | 'PREPARING'
  | 'READY'
  | 'SERVED'
  | 'COMPLETED'
  | 'CANCELLED';
export type PaymentMethod = 'CASH' | 'UPI' | 'CARD';

export const ROLES: Role[] = ['ADMIN', 'STAFF', 'CUSTOMER'];
export const ORDER_STATUSES: OrderStatus[] = [
  'PENDING',
  'PREPARING',
  'READY',
  'SERVED',
  'COMPLETED',
  'CANCELLED',
];
export const TABLE_STATUSES: TableStatus[] = ['AVAILABLE', 'OCCUPIED', 'RESERVED'];
export const PAYMENT_METHODS: PaymentMethod[] = ['CASH', 'UPI', 'CARD'];

/** Envelope family: users, categories, notifications, health. */
export interface ApiEnvelope<T> {
  success: boolean;
  data: T;
}

/** SafeUserDto — the only user shape the backend ever returns. */
export interface User {
  id: number;
  username: string;
  role: Role;
}

export type SafeUser = User;

export interface LoginResponse {
  success: boolean;
  user: User;
  token: string;
}

export interface MenuItem {
  id: number;
  name: string;
  category: string;
  price: number;
  available: boolean;
}

export interface RestaurantTable {
  tableNumber: number;
  capacity: number;
  status: TableStatus;
}

export interface CreateTablePayload {
  tableNumber: number;
  capacity: number;
}


/**
 * Order-time menu snapshot embedded in an order item. id is null when the menu
 * row was deleted after the order was placed (backend FK is SetNull).
 */
export interface OrderFoodItem {
  id: number | null;
  name: string;
  category: string;
  price: number;
  available: boolean;
}

export interface OrderItem {
  foodItem: OrderFoodItem;
  quantity: number;
  subtotal: number;
}

export interface Order {
  orderId: string;
  tableNumber: number;
  status: OrderStatus;
  total: number;
  items: OrderItem[];
  payment?: Payment | null;
}

export interface CreateOrderPayload {
  tableNumber: number;
  items: { foodId: number; quantity: number }[];
}

export interface Bill {
  orderId: string;
  items: OrderItem[];
  subtotal: number;
  gst: number;
  discount: number;
  finalTotal: number;
  status: OrderStatus;
}

export interface Payment {
  transactionId: string;
  orderId: string;
  amount: number;
  method: PaymentMethod;
  handledBy?: string | null;
}

export interface PayResponse {
  success: boolean;
  payment: Payment;
  order: Order;
}

export interface DashboardStats {
  totalRevenue: number;
  totalOrders: number;
  activeOrdersCount: number;
  availableTablesCount: number;
  totalTables: number;
}

/** GET /reports/sales — Java ReportService projection (ADMIN only). */
export interface TopSellingItem {
  name: string;
  quantitySold: number;
}

export interface SalesReport {
  totalOrders: number;
  completedOrders: number;
  cancelledOrders: number;
  pendingOrders: number;
  totalRevenue: number;
  topSellingItems: TopSellingItem[];
}

/** GET /users — paginated SafeUser list. */
export interface UserPage {
  items: User[];
  page: number;
  limit: number;
  total: number;
}

export interface ListUsersQuery {
  page?: number;
  limit?: number;
  search?: string;
  role?: Role;
  sort?: 'id' | 'username' | 'role';
  order?: 'asc' | 'desc';
}

/** NotificationDto — Phase 11 in-app feed rows, scoped to the authenticated user. */
export interface Notification {
  id: number;
  eventId: string;
  type: string;
  title: string;
  message: string;
  data: Record<string, unknown> | null;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationPage {
  items: Notification[];
  page: number;
  limit: number;
  total: number;
}

export interface UnreadCount {
  count: number;
}

export interface MarkAllReadResult {
  updated: number;
}

export interface HealthStatus {
  status: string;
  timestamp: string;
  environment: string;
  uptimeSeconds: number;
  database: string;
}

/** Novelty 2 — predictive kitchen load, backend contract (docs/novelty-2/08). */
export type KitchenPressure = 'LOW' | 'ELEVATED' | 'HIGH';

export type KitchenUncertaintyLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'UNAVAILABLE';

export type KitchenMlStatus = 'NOT_ACTIVATED' | 'ELIGIBLE_NO_TRAINER';

export interface KitchenLoadHorizon {
  horizonMinutes: number;
  /** Current workload still queued at the horizon. */
  carriedItems: number;
  /** Current workload the assumed throughput completes by the horizon. */
  drainedItems: number;
  /** New item workload expected from observed arrival demand. */
  expectedNewItems: number;
  predictedWorkloadItems: number;
  predictedLoadPercent: number;
  /** [low, high] load-percent range from arrival dispersion; null when not computable. */
  rangeLoadPercent: [number, number] | null;
}

export interface KitchenLoadExplanation {
  /** Stable rule id (current_queue, observed_arrivals, …). */
  feature: string;
  label: string;
  evidence: string;
  effect: string;
}

export interface KitchenLoad {
  generatedAt: string;
  current: {
    pendingItems: number;
    preparingItems: number;
    activeOrders: number;
    workloadItems: number;
    capacityItems: number;
    loadPercent: number;
    pressure: KitchenPressure;
  };
  prediction: KitchenLoadHorizon[];
  uncertainty: {
    level: KitchenUncertaintyLevel;
    method: string;
    horizonMinutes: number;
  };
  explanations: KitchenLoadExplanation[];
  model: {
    version: string;
    source: string;
    mlStatus: KitchenMlStatus;
  };
  dataFreshness: {
    lastEventAt: string | null;
    ageSeconds: number | null;
  };
  notes: string[];
}
