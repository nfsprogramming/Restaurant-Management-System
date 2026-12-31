import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { pingDatabase, prisma } from '../src/config/database.js';

const ready = await pingDatabase(4000);
const describeDb = ready ? describe : describe.skip;

if (!ready) {
  console.warn('[tests] DATABASE_URL unreachable — report API tests SKIPPED');
}

const app = createApp();

/**
 * Fixtures: tables 9831–9834 / menu 9831–9832 — disjoint from every other
 * test file. Reports aggregate GLOBAL state, so the suite captures baselines
 * first, creates its fixtures EXACTLY ONCE, then asserts deltas (robust to
 * leftover rows from other suites — fileParallelism is false, so nothing
 * runs concurrently inside the window). Fixture menu names are unique
 * (P10 …) so top-item assertions can be exact.
 */
const MENU = { A: 9831, B: 9832 }; // 180.00 / 49.99
const T = { DONE: 9831, ACTIVE: 9832, CANCEL: 9833, SPARE: 9834 };
const ALL_TABLES = Object.values(T);

let adminToken = '';
let staffToken = '';
let customerToken = '';

/** Baselines captured before fixtures exist. */
let dashboardBase: DashboardShape;
let salesBase: SalesShape;
/** Dashboard read after fixtures exist (deltas asserted against dashboardBase). */
let dashboardAfter: DashboardShape;

async function tokenFor(username: string, password: string): Promise<string> {
  const res = await request(app).post('/api/v1/auth/login').send({ username, password });
  expect(res.status).toBe(200);
  return res.body.token as string;
}

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

function createOrder(tableNumber: number, items: Array<{ foodId: number; quantity: number }>) {
  return request(app).post('/api/v1/orders').set(auth(staffToken)).send({ tableNumber, items });
}

async function setStatus(orderId: string, status: string) {
  const res = await request(app).put(`/api/v1/orders/${orderId}/status`).set(auth(staffToken)).send({ status });
  expect(res.status).toBe(200);
}

const dashboard = (token: string, query = '') => request(app).get(`/api/v1/reports/dashboard${query}`).set(auth(token));
const sales = (token: string) => request(app).get('/api/v1/reports/sales').set(auth(token));

interface DashboardShape {
  totalRevenue: number;
  totalOrders: number;
  activeOrdersCount: number;
  availableTablesCount: number;
  totalTables: number;
}
interface SalesShape {
  totalOrders: number;
  completedOrders: number;
  cancelledOrders: number;
  pendingOrders: number;
  totalRevenue: number;
  topSellingItems: Array<{ name: string; quantitySold: number }>;
}

describeDb('report API (requires a reachable DATABASE_URL)', () => {
  beforeAll(async () => {
    adminToken = await tokenFor('admin', 'admin123');
    staffToken = await tokenFor('staff', 'staff123');
    customerToken = await tokenFor('customer', 'customer123');

    await prisma.menuItem.createMany({
      data: [
        { id: MENU.A, name: 'P10 A', category: 'Mains', price: 180, available: true },
        { id: MENU.B, name: 'P10 B', category: 'Desserts', price: 49.99, available: true },
      ],
    });
    // Tables are created in the fixtures test (after baselines) — totalTables
    // is itself a reported metric, so they must not exist at baseline time.
  });

  afterAll(async () => {
    await prisma.payment.deleteMany({ where: { order: { tableNumber: { gte: Math.min(...ALL_TABLES) } } } });
    await prisma.order.deleteMany({ where: { tableNumber: { gte: Math.min(...ALL_TABLES) } } });
    await prisma.menuItem.deleteMany({ where: { id: { gte: MENU.A } } });
    await prisma.restaurantTable.deleteMany({ where: { tableNumber: { gte: Math.min(...ALL_TABLES) } } });
  });

  describe('RBAC (doc 06 lines 54/66)', () => {
    it('dashboard: 401 unauthenticated, 403 CUSTOMER, 200 STAFF + ADMIN (baseline captured)', async () => {
      expect((await request(app).get('/api/v1/reports/dashboard')).status).toBe(401);
      expect((await dashboard(customerToken)).status).toBe(403);
      expect((await dashboard(staffToken)).status).toBe(200);
      const ok = await dashboard(adminToken);
      expect(ok.status).toBe(200);
      dashboardBase = ok.body as DashboardShape;
    });

    it('sales: ADMIN only (Java console report is admin-only) — STAFF + CUSTOMER 403 (baseline captured)', async () => {
      expect((await request(app).get('/api/v1/reports/sales')).status).toBe(401);
      expect((await sales(customerToken)).status).toBe(403);
      expect((await sales(staffToken)).status).toBe(403);
      const ok = await sales(adminToken);
      expect(ok.status).toBe(200);
      salesBase = ok.body as SalesShape;
      // Java prints "No items sold yet." when nothing completed — the list is
      // always capped at top 3 regardless of baseline state.
      expect(salesBase.topSellingItems.length).toBeLessThanOrEqual(3);
    });
  });

  describe('fixtures (created exactly once, after both baselines)', () => {
    it('builds the fixture scenario: 1 completed, 1 active, 1 cancelled order', async () => {
      await prisma.restaurantTable.createMany({
        data: ALL_TABLES.map((tableNumber) => ({ tableNumber, capacity: 4, status: 'AVAILABLE' as const })),
      });
      // O1 completed: 2 × 180 = 360 → revenue +378 (bill finalTotal)
      const o1 = await createOrder(T.DONE, [{ foodId: MENU.A, quantity: 2 }]);
      expect(o1.status).toBe(200);
      for (const status of ['PREPARING', 'READY', 'SERVED']) await setStatus(o1.body.orderId, status);
      expect((await request(app).post(`/api/v1/orders/${o1.body.orderId}/pay`).set({ Authorization: `Bearer ${staffToken}` }).send({ method: 'CASH' })).status).toBe(200);
      // O2 active: 5 × 180 — must NOT count toward revenue (Java: completed only)
      const o2 = await createOrder(T.ACTIVE, [{ foodId: MENU.A, quantity: 5 }]);
      expect(o2.status).toBe(200);
      // O3 cancelled: 3 × 49.99 — counts in totalOrders, not revenue/active
      const o3 = await createOrder(T.CANCEL, [{ foodId: MENU.B, quantity: 3 }]);
      expect(o3.status).toBe(200);
      await setStatus(o3.body.orderId, 'CANCELLED');
      // T.SPARE stays AVAILABLE (unused fourth table)
    });
  });

  describe('dashboard (legacy 5-key contract, docs 18)', () => {
    it('returns exactly the 5 legacy keys and takes no input (unknown params ignored)', async () => {
      const res = await dashboard(adminToken);
      expect(res.status).toBe(200);
      expect(Object.keys(res.body).sort()).toEqual([
        'activeOrdersCount',
        'availableTablesCount',
        'totalOrders',
        'totalRevenue',
        'totalTables',
      ]);
      dashboardAfter = res.body as DashboardShape;

      const withJunk = await dashboard(adminToken, '?date=2026-01-01&limit=5&status=PAID');
      expect(withJunk.status).toBe(200);
      expect(withJunk.body).toEqual(dashboardAfter); // no date/filter support exists — ignored, not honored

      // §56/§63: filter/SQL-injection-shaped params are inert (no filter
      // exists to interpolate; the empty schema parses them away)
      const evil = await dashboard(
        adminToken,
        '?sort=id;DROP%20TABLE%20%22Order%22&status=COMPLETED%27%20OR%20%271%27%3D%271&from=1970-01-01',
      );
      expect(evil.status).toBe(200);
      expect(evil.body).toEqual(dashboardAfter);
    });

    it('deltas match fixtures: +3 orders, +1 active, +378 revenue, +4 tables (3 available)', async () => {
      expect(dashboardAfter.totalOrders - dashboardBase.totalOrders).toBe(3);
      expect(dashboardAfter.activeOrdersCount - dashboardBase.activeOrdersCount).toBe(1); // only O2
      expect(dashboardAfter.totalRevenue - dashboardBase.totalRevenue).toBe(378); // O1 only
      expect(dashboardAfter.totalTables - dashboardBase.totalTables).toBe(4);
      expect(dashboardAfter.availableTablesCount - dashboardBase.availableTablesCount).toBe(3); // O2's table occupied
    });

    it('consistent with the sales report (shared aggregator): totals and revenue equal', async () => {
      const s = (await sales(adminToken)).body as SalesShape;
      expect(s.totalOrders).toBe(dashboardAfter.totalOrders);
      expect(s.totalRevenue).toBe(dashboardAfter.totalRevenue);
      expect(s.pendingOrders).toBe(dashboardAfter.activeOrdersCount);
    });
  });

  describe('sales report (Java ReportService mirror)', () => {
    it('counts match fixtures; top-selling counts COMPLETED orders only (5 active units excluded)', async () => {
      const res = await sales(adminToken);
      expect(res.status).toBe(200);
      expect(Object.keys(res.body).sort()).toEqual([
        'cancelledOrders',
        'completedOrders',
        'pendingOrders',
        'topSellingItems',
        'totalOrders',
        'totalRevenue',
      ]);
      const body = res.body as SalesShape;
      expect(body.totalOrders - salesBase.totalOrders).toBe(3);
      expect(body.completedOrders - salesBase.completedOrders).toBe(1);
      expect(body.cancelledOrders - salesBase.cancelledOrders).toBe(1);
      expect(body.pendingOrders - salesBase.pendingOrders).toBe(1);
      expect(body.totalRevenue - salesBase.totalRevenue).toBe(378); // O1 only

      expect(body.topSellingItems.length).toBeLessThanOrEqual(3); // Java prints top 3
      const itemA = body.topSellingItems.find((i) => i.name === 'P10 A');
      const itemB = body.topSellingItems.find((i) => i.name === 'P10 B');
      expect(itemA?.quantitySold).toBe(2); // completed O1 only — NOT +5 from active O2
      expect(itemB).toBeUndefined(); // cancelled O3's 3 units never count
    });

    it('every row is {name, quantitySold} with descending quantities', async () => {
      const body = (await sales(adminToken)).body as SalesShape;
      expect(body.topSellingItems.length).toBeGreaterThan(0);
      for (const item of body.topSellingItems) {
        expect(Object.keys(item).sort()).toEqual(['name', 'quantitySold']);
        expect(item.quantitySold).toBeGreaterThan(0);
      }
      const quantities = body.topSellingItems.map((i) => i.quantitySold);
      expect(quantities).toEqual([...quantities].sort((a, b) => b - a));
    });
  });

  describe('errors', () => {
    it('unknown report routes are 404 (only /dashboard and /sales exist)', async () => {
      expect((await request(app).get('/api/v1/reports/xyz').set(auth(adminToken))).status).toBe(404);
      expect((await request(app).get('/api/v1/reports').set(auth(adminToken))).status).toBe(404);
    });
  });
});
