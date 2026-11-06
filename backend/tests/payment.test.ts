import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { pingDatabase, prisma } from '../src/config/database.js';

const ready = await pingDatabase(4000);
const describeDb = ready ? describe : describe.skip;

if (!ready) {
  console.warn('[tests] DATABASE_URL unreachable — payment API tests SKIPPED');
}

const app = createApp();

/**
 * Fixtures: tables 9801–9807 / menu 9801–9802 — disjoint from every other
 * test file (orders 9701+, kitchen 9741+, workflow 9761+, billing 9781+,
 * E2E scripts 9771+/9791+). One order per table per scenario.
 * NOTE: Payment → Order is FK Restrict — cleanup deletes payments first.
 */
const MENU = { FULL: 9801, DEC: 9802 }; // 180.00 / 49.99
const T = {
  RBAC: 9801,
  UPI: 9802,
  CARD: 9803,
  INVALID: 9804,
  TAMPER: 9805,
  CANCELLED: 9806,
  PENDING: 9807,
  DECIMAL: 9808,
  RACE_A: 9810,
  RACE_B: 9811,
  RACE_C: 9812,
};
const ALL_TABLES = Object.values(T);

let adminToken = '';
let staffToken = '';
let customerToken = '';

async function tokenFor(username: string, password: string): Promise<string> {
  const res = await request(app).post('/api/v1/auth/login').send({ username, password });
  expect(res.status).toBe(200);
  return res.body.token as string;
}

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

function createOrder(tableNumber: number, items: Array<{ foodId: number; quantity: number }>) {
  return request(app).post('/api/v1/orders').set(auth(staffToken)).send({ tableNumber, items });
}

function pay(orderId: string, body: Record<string, unknown>, token = staffToken) {
  return request(app).post(`/api/v1/orders/${orderId}/pay`).set(auth(token)).send(body);
}

function bill(orderId: string) {
  return request(app).get(`/api/v1/orders/${orderId}/bill`).set(auth(staffToken));
}

async function paymentsFor(orderId: string) {
  return prisma.payment.findMany({ where: { orderId } });
}

describeDb('payment API (requires a reachable DATABASE_URL)', () => {
  beforeAll(async () => {
    adminToken = await tokenFor('admin', 'admin123');
    staffToken = await tokenFor('staff', 'staff123');
    customerToken = await tokenFor('customer', 'customer123');

    await prisma.menuItem.createMany({
      data: [
        { id: MENU.FULL, name: 'P9 Full', category: 'Mains', price: 180, available: true },
        { id: MENU.DEC, name: 'P9 Dec', category: 'Desserts', price: 49.99, available: true },
      ],
    });
    await prisma.restaurantTable.createMany({
      data: ALL_TABLES.map((tableNumber) => ({ tableNumber, capacity: 4, status: 'AVAILABLE' as const })),
    });
  });

  afterAll(async () => {
    const orders = await prisma.order.findMany({
      where: { tableNumber: { gte: Math.min(...ALL_TABLES) } },
      select: { orderId: true },
    });
    const orderIds = orders.map((o) => o.orderId);
    await prisma.payment.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.order.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.menuItem.deleteMany({ where: { id: { gte: MENU.FULL } } });
    await prisma.restaurantTable.deleteMany({ where: { tableNumber: { gte: Math.min(...ALL_TABLES) } } });
  });

  describe('RBAC (doc 06 line 65: "Process payment | ADMIN ✓ | STAFF ✓ | CUSTOMER —")', () => {
    it('requires authentication; CUSTOMER forbidden; STAFF allowed — nothing changes on denial', async () => {
      const created = await createOrder(T.RBAC, [{ foodId: MENU.FULL, quantity: 2 }]);
      expect(created.status).toBe(200);
      const orderId = created.body.orderId as string;

      const unauth = await request(app).post(`/api/v1/orders/${orderId}/pay`).send({ method: 'CASH' });
      expect(unauth.status).toBe(401);

      const denied = await pay(orderId, { method: 'CASH' }, customerToken);
      expect(denied.status).toBe(403);
      const stillPending = await request(app).get(`/api/v1/orders/${orderId}`).set(auth(staffToken));
      expect(stillPending.body.status).toBe('PENDING');
      expect(await paymentsFor(orderId)).toHaveLength(0);

      const allowed = await pay(orderId, { method: 'CASH' });
      expect(allowed.status).toBe(200);
    });
  });

  describe('payment creation (legacy {success, payment, order})', () => {
    it('returns the exact legacy 4-key payment with SERVER amount = bill finalTotal (360 + 18 = 378)', async () => {
      const created = await createOrder(T.UPI, [{ foodId: MENU.FULL, quantity: 2 }]);
      const orderId = created.body.orderId as string;
      const beforeBill = await bill(orderId);
      expect(beforeBill.body.finalTotal).toBe(378);

      const res = await pay(orderId, { method: 'UPI' });
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(Object.keys(res.body).sort()).toEqual(['order', 'payment', 'success']);
      expect(Object.keys(res.body.payment).sort()).toEqual(['amount', 'method', 'orderId', 'transactionId']);
      expect(res.body.payment.transactionId).toMatch(/^TXN\d+$/);
      expect(res.body.payment.orderId).toBe(orderId);
      expect(res.body.payment.amount).toBe(378);
      expect(res.body.payment.method).toBe('UPI');
      expect(res.body.order.status).toBe('COMPLETED');

      const rows = await paymentsFor(orderId);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.transactionId).toBe(res.body.payment.transactionId);
      expect(Number(rows[0]!.amount)).toBe(378);

      const table = await prisma.restaurantTable.findUnique({ where: { tableNumber: T.UPI } });
      expect(table?.status).toBe('AVAILABLE');
    });

    it('preserves CARD and the admin role can pay too', async () => {
      const created = await createOrder(T.CARD, [{ foodId: MENU.FULL, quantity: 1 }]);
      const res = await pay(created.body.orderId, { method: 'CARD' }, adminToken);
      expect(res.status).toBe(200);
      expect(res.body.payment.method).toBe('CARD');
      expect(res.body.payment.amount).toBe(189); // 180 + 9
    });

    it('decimal bill amounts: 49.99 → payment 52.49 equals bill.finalTotal exactly', async () => {
      const created = await createOrder(T.DECIMAL, [{ foodId: MENU.DEC, quantity: 1 }]);
      const orderId = created.body.orderId as string;
      const before = await bill(orderId);
      expect(before.body.finalTotal).toBe(52.49);

      const res = await pay(orderId, { method: 'CASH' });
      expect(res.status).toBe(200);
      expect(res.body.payment.amount).toBe(52.49);

      const after = await bill(orderId);
      expect(after.body.finalTotal).toBe(52.49); // totals frozen
      expect(after.body.status).toBe('COMPLETED'); // "PAID" = derived order status (BillingService:420)
    });
  });

  describe('validation and server authority (§7/§61)', () => {
    it('rejects methods outside the Java enum (CASH | UPI | CARD)', async () => {
      const created = await createOrder(T.INVALID, [{ foodId: MENU.FULL, quantity: 1 }]);
      const orderId = created.body.orderId as string;

      for (const method of ['NET_BANKING', 'WALLET', 'cash', '']) {
        const res = await pay(orderId, { method });
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
      }
      expect((await request(app).get(`/api/v1/orders/${orderId}`).set(auth(staffToken))).body.status).toBe('PENDING');
      expect(await paymentsFor(orderId)).toHaveLength(0);
    });

    it('strips amount/transactionId/status/orderId tampering — server values win', async () => {
      const created = await createOrder(T.TAMPER, [{ foodId: MENU.FULL, quantity: 1 }]);
      const orderId = created.body.orderId as string;

      const res = await pay(orderId, {
        method: 'CASH',
        amount: 0.01,
        transactionId: 'TXN99999999',
        status: 'PENDING',
        orderId: 'ORD1',
      });
      expect(res.status).toBe(200);
      expect(res.body.payment.amount).toBe(189); // server bill math, not 0.01
      expect(res.body.payment.transactionId).not.toBe('TXN99999999');
      expect(res.body.payment.transactionId).toMatch(/^TXN\d+$/);
      expect(res.body.payment.orderId).toBe(orderId);
      expect(res.body.order.status).toBe('COMPLETED');
    });
  });

  describe('duplicate and invalid payments (legacy 400 branch)', () => {
    it('double pay → 400 exact legacy message; exactly one payment row', async () => {
      const orders = await prisma.order.findMany({
        where: { tableNumber: T.RBAC, status: 'COMPLETED' },
        select: { orderId: true },
      });
      const orderId = orders[0]!.orderId;

      const res = await pay(orderId, { method: 'CASH' });
      expect(res.status).toBe(400);
      expect(res.body.message).toBe('Invalid order or already paid');
      expect(res.body.error.code).toBe('PAYMENT_NOT_ALLOWED');
      expect(await paymentsFor(orderId)).toHaveLength(1);
    });

    it('unknown order → same 400 (legacy routes.ts:156-158 shares the branch); malformed id → 400', async () => {
      const missing = await pay('ORD999999', { method: 'CASH' });
      expect(missing.status).toBe(400);
      expect(missing.body.message).toBe('Invalid order or already paid');

      const malformed = await pay('abc', { method: 'CASH' });
      expect(malformed.status).toBe(400);
      expect(malformed.body.error.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('lifecycle parity (doc 07:61 — /pay accepts any status except COMPLETED)', () => {
    it('a CANCELLED order is payable server-side and becomes COMPLETED + table freed', async () => {
      const created = await createOrder(T.CANCELLED, [{ foodId: MENU.FULL, quantity: 1 }]);
      const orderId = created.body.orderId as string;
      const cancel = await request(app)
        .put(`/api/v1/orders/${orderId}/status`)
        .set(auth(staffToken))
        .send({ status: 'CANCELLED' });
      expect(cancel.status).toBe(200);

      const res = await pay(orderId, { method: 'CASH' });
      expect(res.status).toBe(200); // UI refuses; server accepts (legacy routes.ts:141)
      expect(res.body.order.status).toBe('COMPLETED');
      const table = await prisma.restaurantTable.findUnique({ where: { tableNumber: T.CANCELLED } });
      expect(table?.status).toBe('AVAILABLE');
    });

    it('a PENDING order is payable directly (payment bypasses the PUT status matrix)', async () => {
      const created = await createOrder(T.PENDING, [{ foodId: MENU.FULL, quantity: 1 }]);
      const orderId = created.body.orderId as string;

      // The status endpoint would refuse this move (Phase 6 matrix)...
      const viaStatus = await request(app)
        .put(`/api/v1/orders/${orderId}/status`)
        .set(auth(staffToken))
        .send({ status: 'COMPLETED' });
      expect(viaStatus.status).toBe(409);

      // ...but payment is its own path (doc 15: "SERVED → COMPLETED: payment processed").
      const res = await pay(orderId, { method: 'UPI' });
      expect(res.status).toBe(200);
      expect(res.body.order.status).toBe('COMPLETED');
    });
  });

  describe('contract surface and concurrency', () => {
    it('no payment history endpoints exist (doc 14: "no payment history API")', async () => {
      for (const path of ['/payments', '/payments/TXN10001', '/orders/ORD1001/payments']) {
        expect((await request(app).get(path).set(auth(adminToken))).status).toBe(404);
      }
      expect((await request(app).delete('/payments/TXN10001').set(auth(adminToken))).status).toBe(404);
    });

    it('two concurrent pays for one order: exactly one 200, one row, consistent state (no double charge)', async () => {
      const created = await createOrder(T.RACE_A, [{ foodId: MENU.FULL, quantity: 2 }]);
      const orderId = created.body.orderId as string;

      const [a, b] = await Promise.all([pay(orderId, { method: 'CASH' }), pay(orderId, { method: 'UPI' })]);
      const statuses = [a.status, b.status].sort();
      expect(statuses).toEqual([200, 400]);
      const winner = a.status === 200 ? a : b;
      expect(winner.body.payment.amount).toBe(378);

      expect(await paymentsFor(orderId)).toHaveLength(1);
      const order = await request(app).get(`/api/v1/orders/${orderId}`).set(auth(staffToken));
      expect(order.body.status).toBe('COMPLETED');
      const table = await prisma.restaurantTable.findUnique({ where: { tableNumber: T.RACE_A } });
      expect(table?.status).toBe('AVAILABLE');
    });

    it('concurrent pays for different orders both succeed with DISTINCT TXN ids (sequence-safe)', async () => {
      const [c1, c2] = await Promise.all([
        createOrder(T.RACE_B, [{ foodId: MENU.FULL, quantity: 1 }]),
        createOrder(T.RACE_C, [{ foodId: MENU.DEC, quantity: 1 }]),
      ]);
      const [p1, p2] = await Promise.all([
        pay(c1.body.orderId, { method: 'CASH' }),
        pay(c2.body.orderId, { method: 'CARD' }),
      ]);
      expect(p1.status).toBe(200);
      expect(p2.status).toBe(200);
      expect(p1.body.payment.transactionId).not.toBe(p2.body.payment.transactionId);
      expect(p1.body.payment.amount).toBe(189);
      expect(p2.body.payment.amount).toBe(52.49);
    });
  });
});
