import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { pingDatabase, prisma } from '../src/config/database.js';

const ready = await pingDatabase(4000);
const describeDb = ready ? describe : describe.skip;

if (!ready) {
  console.warn('[tests] DATABASE_URL unreachable — kitchen API tests SKIPPED');
}

const app = createApp();

/**
 * Fixtures live at 9741+ (tables) / 9741+ (menu) — disjoint from orders
 * (9701+/9711+) and order-workflow (9761/9751) so files never collide.
 * Queue assertions are membership-based: other test files may leave no orders,
 * but a crashed prior run could — never assume the queue holds only ours.
 */
const TABLE_BASE = 9741;
const TABLE_COUNT = 10;
const MENU = { MAIN: 9741, DEC: 9742 };

let tableSeq = 0;
function nextTable(): number {
  tableSeq += 1;
  if (tableSeq > TABLE_COUNT) throw new Error('kitchen test table pool exhausted');
  return TABLE_BASE + tableSeq - 1;
}

let adminToken = '';
let staffToken = '';
let customerToken = '';

async function tokenFor(username: string, password: string): Promise<string> {
  const res = await request(app).post('/api/v1/auth/login').send({ username, password });
  expect(res.status).toBe(200);
  return res.body.token as string;
}

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

function createOrder(tableNumber: number, token = staffToken) {
  return request(app)
    .post('/api/v1/orders')
    .set(auth(token))
    .send({ tableNumber, items: [{ foodId: MENU.MAIN, quantity: 1 }] });
}

function putStatus(orderId: string, status: string, token = staffToken) {
  return request(app).put(`/api/v1/orders/${orderId}/status`).set(auth(token)).send({ status });
}

function queue(params = '', token = staffToken) {
  return request(app).get(`/api/v1/kitchen/orders${params}`).set(auth(token));
}

function idsOf(body: unknown): string[] {
  expect(Array.isArray(body)).toBe(true);
  return (body as Array<{ orderId: string }>).map((order) => order.orderId);
}

describeDb('kitchen queue API (requires a reachable DATABASE_URL)', () => {
  beforeAll(async () => {
    adminToken = await tokenFor('admin', 'admin123');
    staffToken = await tokenFor('staff', 'staff123');
    customerToken = await tokenFor('customer', 'customer123');

    await prisma.menuItem.createMany({
      data: [
        { id: MENU.MAIN, name: 'P7 Main', category: 'Mains', price: 100, available: true },
        { id: MENU.DEC, name: 'P7 Dec', category: 'Desserts', price: 60, available: true },
      ],
    });
    await prisma.restaurantTable.createMany({
      data: Array.from({ length: TABLE_COUNT }, (_, index) => ({
        tableNumber: TABLE_BASE + index,
        capacity: 4,
        status: 'AVAILABLE' as const,
      })),
    });
  });

  afterAll(async () => {
    await prisma.payment.deleteMany({ where: { order: { tableNumber: { gte: TABLE_BASE } } } });
    await prisma.order.deleteMany({ where: { tableNumber: { gte: TABLE_BASE } } });
    await prisma.menuItem.deleteMany({ where: { id: { gte: MENU.MAIN } } });
    await prisma.restaurantTable.deleteMany({ where: { tableNumber: { gte: TABLE_BASE } } });
  });

  describe('RBAC (doc 06: "Kitchen board | ADMIN ✓ | STAFF ✓ | CUSTOMER —")', () => {
    it('requires authentication and forbids CUSTOMER', async () => {
      expect((await request(app).get('/api/v1/kitchen/orders')).status).toBe(401);
      expect((await queue('', customerToken)).status).toBe(403);
      expect((await queue('', staffToken)).status).toBe(200);
      expect((await queue('', adminToken)).status).toBe(200);
    });
  });

  describe('queue contents and ordering', () => {
    it('a new order enters the queue immediately, DB-ordered by insertion', async () => {
      const created = await createOrder(nextTable());
      expect(created.status).toBe(200);
      const firstId = created.body.orderId as string;

      const second = await createOrder(nextTable());
      const secondId = second.body.orderId as string;
      const third = await createOrder(nextTable());
      const thirdId = third.body.orderId as string;

      const res = await queue();
      expect(res.status).toBe(200);
      const ids = idsOf(res.body);
      const i1 = ids.indexOf(firstId);
      const i2 = ids.indexOf(secondId);
      const i3 = ids.indexOf(thirdId);
      expect(i1).toBeGreaterThanOrEqual(0);
      expect(i2).toBeGreaterThan(i1);
      expect(i3).toBeGreaterThan(i2);
    });

    it('returns the exact legacy Order shape (same keys as GET /orders)', async () => {
      const created = await createOrder(nextTable());
      const res = await queue('?status=PENDING');
      type QueueOrder = { orderId: string; items: Array<Record<string, unknown>> };
      const found = (res.body as QueueOrder[]).find((o) => o.orderId === created.body.orderId);
      expect(found).toBeDefined();
      expect(Object.keys(found!).sort()).toEqual(['items', 'orderId', 'status', 'tableNumber', 'total']);
      expect(Object.keys(found!.items[0]!).sort()).toEqual(['foodItem', 'quantity', 'subtotal']);
    });

    it('default queue excludes terminal orders and includes every active one (doc 15 board)', async () => {
      const completedTable = nextTable();
      const completed = await createOrder(completedTable);
      await putStatus(completed.body.orderId, 'PREPARING');
      await putStatus(completed.body.orderId, 'READY');
      await putStatus(completed.body.orderId, 'SERVED');
      await request(app).post(`/api/v1/orders/${completed.body.orderId}/pay`).set({ Authorization: `Bearer ${staffToken}` }).send({ method: 'CASH' });

      const cancelled = await createOrder(nextTable());
      await putStatus(cancelled.body.orderId, 'CANCELLED');

      const preparing = await createOrder(nextTable());
      await putStatus(preparing.body.orderId, 'PREPARING');

      const pending = await createOrder(nextTable());

      const active = idsOf((await queue()).body);
      expect(active).not.toContain(completed.body.orderId);
      expect(active).not.toContain(cancelled.body.orderId);
      expect(active).toContain(preparing.body.orderId);
      expect(active).toContain(pending.body.orderId);

      expect(idsOf((await queue('?status=COMPLETED')).body)).toContain(completed.body.orderId);
      expect(idsOf((await queue('?status=CANCELLED')).body)).toContain(cancelled.body.orderId);
      expect(idsOf((await queue('?status=PENDING')).body)).toContain(pending.body.orderId);
      expect(idsOf((await queue('?status=PENDING')).body)).not.toContain(preparing.body.orderId);
      expect(idsOf((await queue('?status=PREPARING')).body)).toContain(preparing.body.orderId);

      const table = await prisma.restaurantTable.findUnique({
        where: { tableNumber: completedTable },
      });
      expect(table?.status).toBe('AVAILABLE');
    });

    it('membership follows status changes with no cache (PENDING→PREPARING moves columns)', async () => {
      const created = await createOrder(nextTable());
      const orderId = created.body.orderId as string;

      expect(idsOf((await queue('?status=PENDING')).body)).toContain(orderId);
      expect(idsOf((await queue('?status=PREPARING')).body)).not.toContain(orderId);

      const advanced = await putStatus(orderId, 'PREPARING');
      expect(advanced.status).toBe(200);

      expect(idsOf((await queue('?status=PENDING')).body)).not.toContain(orderId);
      expect(idsOf((await queue('?status=PREPARING')).body)).toContain(orderId);
      expect(idsOf((await queue()).body)).toContain(orderId);
    });
  });

  describe('query validation', () => {
    it('rejects unknown status values and injection attempts with 400 (enum-only)', async () => {
      const bad = await queue('?status=COOKING');
      expect(bad.status).toBe(400);
      expect(bad.body.error.code).toBe('VALIDATION_ERROR');

      const injection = await queue('?status=PENDING%3BDROP%20TABLE%20orders');
      expect(injection.status).toBe(400);
      expect(injection.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('ignores unsupported query params (Java has no date/priority/search filters)', async () => {
      const res = await queue('?date=2026-01-01&priority=HIGH&search=ORD&page=2');
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
    });
  });
});
