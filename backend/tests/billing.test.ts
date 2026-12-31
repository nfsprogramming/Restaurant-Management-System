import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { pingDatabase, prisma } from '../src/config/database.js';

const ready = await pingDatabase(4000);
const describeDb = ready ? describe : describe.skip;

if (!ready) {
  console.warn('[tests] DATABASE_URL unreachable — billing API tests SKIPPED');
}

const app = createApp();

/**
 * Fixtures: tables 9781-9786 / menu 9781-9783 — disjoint from every other
 * test file (orders 9701+, kitchen 9741+, workflow 9761). Each table hosts
 * one order so a failing test never blocks the next.
 */
const MENU = { A: 9781, B: 9782, C: 9783 }; // 100.00 / 49.99 / 120.00
const T = { MATH: 9781, HIST: 9782, PRICE: 9783, GONE: 9784, CANCEL: 9785, EMPTY: 9786 };
const ALL_TABLES = Object.values(T);

let adminToken = '';
let staffToken = '';
let customerToken = '';
let mathOrderId = '';

async function tokenFor(username: string, password: string): Promise<string> {
  const res = await request(app).post('/api/v1/auth/login').send({ username, password });
  expect(res.status).toBe(200);
  return res.body.token as string;
}

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

function createOrder(tableNumber: number, items: Array<{ foodId: number; quantity: number }>) {
  return request(app).post('/api/v1/orders').set(auth(staffToken)).send({ tableNumber, items });
}

function bill(orderId: string, token = staffToken, query = '') {
  return request(app).get(`/api/v1/orders/${orderId}/bill${query}`).set(auth(token));
}

function putStatus(orderId: string, status: string) {
  return request(app).put(`/api/v1/orders/${orderId}/status`).set(auth(staffToken)).send({ status });
}

describeDb('billing API (requires a reachable DATABASE_URL)', () => {
  beforeAll(async () => {
    adminToken = await tokenFor('admin', 'admin123');
    staffToken = await tokenFor('staff', 'staff123');
    customerToken = await tokenFor('customer', 'customer123');

    await prisma.menuItem.createMany({
      data: [
        { id: MENU.A, name: 'P8 A', category: 'Mains', price: 100, available: true },
        { id: MENU.B, name: 'P8 B', category: 'Desserts', price: 49.99, available: true },
        { id: MENU.C, name: 'P8 C', category: 'Snacks', price: 120, available: true },
      ],
    });
    await prisma.restaurantTable.createMany({
      data: ALL_TABLES.map((tableNumber) => ({ tableNumber, capacity: 4, status: 'AVAILABLE' as const })),
    });
  });

  afterAll(async () => {
    await prisma.payment.deleteMany({ where: { order: { tableNumber: { gte: Math.min(...ALL_TABLES) } } } });
    await prisma.order.deleteMany({ where: { tableNumber: { gte: Math.min(...ALL_TABLES) } } });
    await prisma.menuItem.deleteMany({ where: { id: { gte: MENU.A } } });
    await prisma.restaurantTable.deleteMany({ where: { tableNumber: { gte: Math.min(...ALL_TABLES) } } });
  });

  describe('RBAC (doc 06: "Billing (view bill) | ADMIN ✓ | STAFF ✓ | CUSTOMER —")', () => {
    it('requires authentication; CUSTOMER forbidden; ADMIN and STAFF allowed', async () => {
      expect((await request(app).get('/api/v1/orders/ORD1001/bill')).status).toBe(401);
      const created = await createOrder(T.MATH, [
        { foodId: MENU.A, quantity: 2 },
        { foodId: MENU.B, quantity: 1 },
      ]);
      expect(created.status).toBe(200);
      mathOrderId = created.body.orderId as string;

      expect((await bill(mathOrderId, customerToken)).status).toBe(403);
      expect((await bill(mathOrderId, staffToken)).status).toBe(200);
      expect((await bill(mathOrderId, adminToken)).status).toBe(200);
    });
  });

  describe('bill shape and math (legacy contract)', () => {
    it('returns the exact legacy 7-key Bill with docs-07 math (249.99 + 12.50 = 262.49)', async () => {
      const res = await bill(mathOrderId);
      expect(res.status).toBe(200);
      expect(Object.keys(res.body).sort()).toEqual([
        'discount',
        'finalTotal',
        'gst',
        'items',
        'orderId',
        'status',
        'subtotal',
      ]);
      expect(res.body.orderId).toBe(mathOrderId);
      expect(res.body.subtotal).toBe(249.99);
      expect(res.body.gst).toBe(12.5); // 249.99 × 0.05 = 12.4995 → half-up 12.50
      expect(res.body.discount).toBe(0);
      expect(res.body.finalTotal).toBe(262.49);
      expect(res.body.status).toBe('PENDING');
      expect(res.body.items).toHaveLength(2);
    });

    it('items are byte-identical to GET /orders/:id — same snapshots, same prices', async () => {
      const order = await request(app).get(`/api/v1/orders/${mathOrderId}`).set(auth(staffToken));
      const res = await bill(mathOrderId);
      expect(res.body.items).toEqual(order.body.items);
      expect(res.body.subtotal).toBe(order.body.total);
    });

    it('an empty order bills zeros (Java empty-order parity)', async () => {
      const created = await createOrder(T.EMPTY, []);
      expect(created.status).toBe(200);
      const res = await bill(created.body.orderId);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ subtotal: 0, gst: 0, discount: 0, finalTotal: 0, status: 'PENDING' });
      expect(res.body.items).toEqual([]);
    });
  });

  describe('historical prices (§8)', () => {
    it('bills use order-time snapshots — later menu price changes never alter the bill', async () => {
      const created = await createOrder(T.HIST, [{ foodId: MENU.A, quantity: 1 }]);
      const before = await bill(created.body.orderId);
      expect(before.body.subtotal).toBe(100);
      expect(before.body.gst).toBe(5);
      expect(before.body.finalTotal).toBe(105);

      const priceChange = await request(app)
        .put(`/api/v1/menu/${MENU.A}`)
        .set(auth(adminToken))
        .send({ price: 150 });
      expect(priceChange.status).toBe(200);

      const after = await bill(created.body.orderId);
      expect(after.body.subtotal).toBe(100);
      expect(after.body.gst).toBe(5);
      expect(after.body.finalTotal).toBe(105);
      expect(after.body.items[0].foodItem.price).toBe(100);

      const newOrder = await createOrder(T.PRICE, [{ foodId: MENU.A, quantity: 1 }]);
      const newBill = await bill(newOrder.body.orderId);
      expect(newBill.body.subtotal).toBe(150);
      expect(newBill.body.gst).toBe(7.5);
      expect(newBill.body.finalTotal).toBe(157.5);

      await request(app).put(`/api/v1/menu/${MENU.A}`).set(auth(adminToken)).send({ price: 100 });
    });

    it('bill survives menu deletion (FK SetNull keeps the snapshot)', async () => {
      const created = await createOrder(T.GONE, [{ foodId: MENU.C, quantity: 1 }]);
      const removed = await request(app).delete(`/api/v1/menu/${MENU.C}`).set(auth(adminToken));
      expect(removed.status).toBe(200);

      const res = await bill(created.body.orderId);
      expect(res.status).toBe(200);
      expect(res.body.subtotal).toBe(120);
      expect(res.body.gst).toBe(6);
      expect(res.body.finalTotal).toBe(126);
      expect(res.body.items[0].foodItem).toMatchObject({ id: null, name: 'P8 C', price: 120 });
    });
  });

  describe('status behavior', () => {
    it('bill status mirrors the order lifecycle (PENDING → … → COMPLETED)', async () => {
      expect((await bill(mathOrderId)).body.status).toBe('PENDING');
      for (const status of ['PREPARING', 'READY', 'SERVED'] as const) {
        const step = await putStatus(mathOrderId, status);
        expect(step.status).toBe(200);
        expect((await bill(mathOrderId)).body.status).toBe(status);
      }
      expect((await request(app).post(`/api/v1/orders/${mathOrderId}/pay`).set({ Authorization: `Bearer ${staffToken}` }).send({ method: 'CASH' })).status).toBe(200);
      const table = await prisma.restaurantTable.findUnique({ where: { tableNumber: T.MATH } });
      expect(table?.status).toBe('AVAILABLE');
      expect((await bill(mathOrderId)).body.finalTotal).toBe(262.49); // totals unchanged by status
    });

    it('bills still compute for CANCELLED orders (legacy GET has no status guard)', async () => {
      const created = await createOrder(T.CANCEL, [{ foodId: MENU.B, quantity: 2 }]);
      const cancel = await putStatus(created.body.orderId, 'CANCELLED');
      expect(cancel.status).toBe(200);

      const res = await bill(created.body.orderId);
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('CANCELLED');
      expect(res.body.subtotal).toBe(99.98);
      expect(res.body.gst).toBe(5); // 99.98 × 0.05 = 4.999 → half-up 5.00
      expect(res.body.finalTotal).toBe(104.98);
    });
  });

  describe('security (§58)', () => {
    it('client query/body values are ignored — totals stay server-computed', async () => {
      const clean = await bill(mathOrderId);
      const tampered = await bill(mathOrderId, staffToken, '?subtotal=99999&gst=1&discount=50&finalTotal=1&status=CANCELLED');
      expect(tampered.status).toBe(200);
      expect(tampered.body).toEqual(clean.body);
      expect(tampered.body.discount).toBe(0);
      expect(tampered.body.finalTotal).toBe(262.49);
    });

    it('404 with legacy message for unknown order; 400 for malformed ids', async () => {
      const missing = await bill('ORD999999');
      expect(missing.status).toBe(404);
      expect(missing.body.message).toBe('Order not found');
      expect(missing.body.error.code).toBe('NOT_FOUND');

      expect((await request(app).get('/api/v1/orders/abc/bill').set(auth(staffToken))).status).toBe(400);
      expect((await request(app).get('/api/v1/orders/ORD1001x/bill').set(auth(staffToken))).status).toBe(400);
    });

    it('parallel reads return identical bills (single consistent snapshot)', async () => {
      const [a, b] = await Promise.all([bill(mathOrderId, adminToken), bill(mathOrderId, staffToken)]);
      expect(a.status).toBe(200);
      expect(b.status).toBe(200);
      expect(a.body).toEqual(b.body);
    });
  });
});
