import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { pingDatabase, prisma } from '../src/config/database.js';
import type { OrderStatusValue } from '../src/validators/order.validators.js';

const ready = await pingDatabase(4000);
const describeDb = ready ? describe : describe.skip;

if (!ready) {
  console.warn('[tests] DATABASE_URL unreachable — order workflow tests SKIPPED');
}

const app = createApp();

/**
 * Fixtures: table 9761, menu 9751 — disjoint from orders (9701+/9711+) and
 * kitchen (9741+) files. One table is reused for every case: terminal
 * transitions free it, so the next create always finds it AVAILABLE — which
 * the matrix asserts before each iteration (a leak would fail the test).
 *
 * The matrix below IS the docs 07/15 state machine, exhaustively verified:
 *   PENDING → PREPARING → READY → SERVED → COMPLETED;  any non-terminal → CANCELLED;
 *   COMPLETED/CANCELLED terminal (no outbound transitions);
 *   same-status resend = idempotent no-op.
 */
const TABLE = 9761;
const MENU_ID = 9751;

const ALL: readonly OrderStatusValue[] = ['PENDING', 'PREPARING', 'READY', 'SERVED', 'COMPLETED', 'CANCELLED'];

const NEXT: Record<OrderStatusValue, readonly OrderStatusValue[]> = {
  PENDING: ['PREPARING', 'CANCELLED'],
  PREPARING: ['READY', 'CANCELLED'],
  READY: ['SERVED', 'CANCELLED'],
  SERVED: ['CANCELLED'], // COMPLETED is reachable only through /pay
  COMPLETED: [],
  CANCELLED: [],
};

/** Valid walk from a fresh PENDING order up to each status. */
const WALK: Record<OrderStatusValue, readonly OrderStatusValue[]> = {
  PENDING: [],
  PREPARING: ['PREPARING'],
  READY: ['PREPARING', 'READY'],
  SERVED: ['PREPARING', 'READY', 'SERVED'],
  COMPLETED: ['PREPARING', 'READY', 'SERVED', 'COMPLETED'],
  CANCELLED: ['CANCELLED'],
};

let staffToken = '';
let adminToken = '';

async function tokenFor(username: string, password: string): Promise<string> {
  const res = await request(app).post('/api/v1/auth/login').send({ username, password });
  expect(res.status).toBe(200);
  return res.body.token as string;
}

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

async function createOrder(): Promise<string> {
  const res = await request(app)
    .post('/api/v1/orders')
    .set(auth(staffToken))
    .send({ tableNumber: TABLE, items: [{ foodId: MENU_ID, quantity: 1 }] });
  expect(res.status).toBe(200);
  return res.body.orderId as string;
}

function putStatus(orderId: string, status: string, token = staffToken) {
  return request(app).put(`/api/v1/orders/${orderId}/status`).set(auth(token)).send({ status });
}

describeDb('order workflow — full status transition matrix (requires DATABASE_URL)', () => {
  beforeAll(async () => {
    staffToken = await tokenFor('staff', 'staff123');
    adminToken = await tokenFor('admin', 'admin123');
    await prisma.menuItem.create({
      data: { id: MENU_ID, name: 'P7 Flow', category: 'Mains', price: 90, available: true },
    });
    await prisma.restaurantTable.create({
      data: { tableNumber: TABLE, capacity: 2, status: 'AVAILABLE' },
    });
  });

  afterAll(async () => {
    await prisma.payment.deleteMany({ where: { order: { tableNumber: TABLE } } });
    await prisma.order.deleteMany({ where: { tableNumber: TABLE } });
    await prisma.menuItem.deleteMany({ where: { id: MENU_ID } });
    await prisma.restaurantTable.deleteMany({ where: { tableNumber: TABLE } });
  });

  it('validates all 36 from×to pairs exactly per docs 07/15 (allowed = 200, else 409)', { timeout: 120000 }, async () => {
    for (const from of ALL) {
      for (const to of ALL) {
        const table = await prisma.restaurantTable.findUnique({ where: { tableNumber: TABLE } });
        expect(table?.status, `table free before ${from}->${to}`).toBe('AVAILABLE');

        const orderId = await createOrder();
        for (const step of WALK[from]) {
          const walked = step === 'COMPLETED' ? await request(app).post(`/api/v1/orders/${orderId}/pay`).set({ Authorization: `Bearer ${staffToken}` }).send({ method: 'CASH' }) : await putStatus(orderId, step);
          expect(walked.status, `walk to ${from} via ${step}`).toBe(200);
        }

        const res = await putStatus(orderId, to);
        const allowed = to === from || NEXT[from].includes(to);
        if (allowed) {
          expect(res.status, `${from}->${to} must be allowed`).toBe(200);
          expect(res.body.status).toBe(to);
        } else {
          expect(res.status, `${from}->${to} must be rejected`).toBe(409);
          expect(res.body.error.code).toBe('INVALID_ORDER_STATUS_TRANSITION');
          expect(res.body.message).toBe(`Cannot change order status from ${from} to ${to}.`);
        }

        const row = await prisma.order.findUnique({ where: { orderId } });
        expect(row?.status, `DB state after ${from}->${to}`).toBe(allowed ? to : from);

        if (row?.status !== 'COMPLETED' && row?.status !== 'CANCELLED') {
          const cancel = await putStatus(orderId, 'CANCELLED');
          expect(cancel.status).toBe(200);
        }
        const freed = await prisma.restaurantTable.findUnique({ where: { tableNumber: TABLE } });
        expect(freed?.status, `table released after ${from}->${to}`).toBe('AVAILABLE');
      }
    }
  });

  it('sequential duplicate requests are idempotent — READY ×3 never corrupts (§24)', async () => {
    const orderId = await createOrder();
    await putStatus(orderId, 'PREPARING');
    await putStatus(orderId, 'READY');

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const dup = await putStatus(orderId, 'READY');
      expect(dup.status).toBe(200);
      expect(dup.body.status).toBe('READY');
    }
    const row = await prisma.order.findUnique({ where: { orderId } });
    expect(row?.status).toBe('READY');

    const cancel = await putStatus(orderId, 'CANCELLED');
    expect(cancel.status).toBe(200);
  });

  it('parallel duplicate transitions: safe CAS outcomes only, final state exact (§23/§59)', async () => {
    const orderId = await createOrder();

    const results = await Promise.all([
      putStatus(orderId, 'PREPARING'),
      putStatus(orderId, 'PREPARING'),
      putStatus(orderId, 'PREPARING'),
    ]);

    let wins = 0;
    for (const res of results) {
      if (res.status === 200) wins += 1;
      else {
        expect(res.status).toBe(409);
        expect(res.body.error.code).toBe('CONFLICT');
      }
    }
    expect(wins).toBeGreaterThanOrEqual(1);

    const row = await prisma.order.findUnique({ where: { orderId } });
    expect(row?.status).toBe('PREPARING');

    const cancel = await putStatus(orderId, 'CANCELLED');
    expect(cancel.status).toBe(200);
    const table = await prisma.restaurantTable.findUnique({ where: { tableNumber: TABLE } });
    expect(table?.status).toBe('AVAILABLE');
  });

  it('mass assignment: only {status} is honored — extra fields stripped (§48)', async () => {
    const orderId = await createOrder();

    const res = await request(app)
      .put(`/api/v1/orders/${orderId}/status`)
      .set(auth(adminToken))
      .send({
        status: 'PREPARING',
        orderId: 'ORD9999',
        tableNumber: 1,
        total: 999999,
        items: [],
        staffId: 5,
        priority: 'HIGH',
        readyAt: '2026-01-01T00:00:00Z',
      });

    expect(res.status).toBe(200);
    expect(res.body.orderId).toBe(orderId);
    expect(res.body.tableNumber).toBe(TABLE);
    expect(res.body.total).toBe(90);
    expect(res.body.items).toHaveLength(1);
    expect(Object.keys(res.body).sort()).toEqual(['items', 'orderId', 'status', 'tableNumber', 'total']);

    const row = await prisma.order.findUnique({ where: { orderId }, include: { items: true } });
    expect(row?.tableNumber).toBe(TABLE);
    expect(row?.status).toBe('PREPARING');
    expect(row?.items).toHaveLength(1);

    const cancel = await putStatus(orderId, 'CANCELLED');
    expect(cancel.status).toBe(200);
  });
});
