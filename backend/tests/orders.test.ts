import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { pingDatabase, prisma } from '../src/config/database.js';

const ready = await pingDatabase(4000);
const describeDb = ready ? describe : describe.skip;

if (!ready) {
  console.warn('[tests] DATABASE_URL unreachable — order API tests SKIPPED');
}

const app = createApp();

/**
 * Fixtures live at 9701+ (tables) / 9711+ (menu) so seeds (tables 1-10, menu
 * 101-107) and other test files (9500s) are never mutated. No seeded order
 * exists in the database, so every ORD id below is ours.
 */
const TABLE_BASE = 9701;
const TABLE_COUNT = 30;
const MENU = { MAIN: 9711, DEC: 9712, OFF: 9713, SNAP: 9714, GONE: 9715 };

let tableSeq = 0;
function nextTable(): number {
  tableSeq += 1;
  if (tableSeq > TABLE_COUNT) throw new Error('order test table pool exhausted');
  return TABLE_BASE + tableSeq - 1;
}

let adminToken = '';
let staffToken = '';
let customerToken = '';
let idFirst = '';
let idSecond = '';

async function tokenFor(username: string, password: string): Promise<string> {
  const res = await request(app).post('/api/v1/auth/login').send({ username, password });
  expect(res.status).toBe(200);
  return res.body.token as string;
}

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

function createOrder(tableNumber: number, items: Array<{ foodId: number; quantity: number }>, token = staffToken) {
  return request(app).post('/api/v1/orders').set(auth(token)).send({ tableNumber, items });
}

describeDb('orders API (requires a reachable DATABASE_URL)', () => {
  beforeAll(async () => {
    adminToken = await tokenFor('admin', 'admin123');
    staffToken = await tokenFor('staff', 'staff123');
    customerToken = await tokenFor('customer', 'customer123');

    await prisma.menuItem.createMany({
      data: [
        { id: MENU.MAIN, name: 'P6 Main', category: 'Mains', price: 100, available: true },
        { id: MENU.DEC, name: 'P6 Dec', category: 'Desserts', price: 49.99, available: true },
        { id: MENU.OFF, name: 'P6 Off', category: 'Mains', price: 50, available: false },
        { id: MENU.SNAP, name: 'P6 Snap', category: 'Mains', price: 120, available: true },
        { id: MENU.GONE, name: 'P6 Gone', category: 'Snacks', price: 80, available: true },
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

  describe('POST /api/v1/orders (creation)', () => {
    it('creates an order with server-resolved prices — STAFF, raw legacy shape', async () => {
      const tableNumber = nextTable();
      const res = await createOrder(tableNumber, [
        { foodId: MENU.MAIN, quantity: 2 },
        { foodId: MENU.DEC, quantity: 1 },
      ]);

      expect(res.status).toBe(200);
      expect(Object.keys(res.body).sort()).toEqual(['items', 'orderId', 'status', 'tableNumber', 'total']);
      expect(res.body.orderId).toMatch(/^ORD\d+$/);
      expect(res.body.status).toBe('PENDING');
      expect(res.body.tableNumber).toBe(tableNumber);
      expect(res.body.total).toBe(249.99);
      expect(res.body.items).toHaveLength(2);
      expect(res.body.items[0]).toEqual({
        foodItem: { id: MENU.MAIN, name: 'P6 Main', category: 'Mains', price: 100, available: true },
        quantity: 2,
        subtotal: 200,
      });
      expect(res.body.items[1]).toEqual({
        foodItem: { id: MENU.DEC, name: 'P6 Dec', category: 'Desserts', price: 49.99, available: true },
        quantity: 1,
        subtotal: 49.99,
      });
      idFirst = res.body.orderId as string;


      const table = await prisma.restaurantTable.findUnique({ where: { tableNumber } });
      expect(table?.status).toBe('OCCUPIED');
      const rows = await prisma.orderItem.findMany({ where: { orderId: idFirst }, orderBy: { id: 'asc' } });
      expect(rows).toHaveLength(2);
      expect(rows[0]).toMatchObject({ itemName: 'P6 Main', itemCategory: 'Mains', quantity: 2 });
      expect(Number(rows[0]!.subtotal)).toBe(200);
      expect(Number(rows[0]!.itemPrice)).toBe(100);
    });

    it('CUSTOMER may create; ADMIN may not (doc 06 / Java admin dashboard); auth required', async () => {
      const byCustomer = await createOrder(nextTable(), [{ foodId: MENU.MAIN, quantity: 1 }], customerToken);
      expect(byCustomer.status).toBe(200);
      idSecond = byCustomer.body.orderId as string;

      expect((await createOrder(nextTable(), [{ foodId: MENU.MAIN, quantity: 1 }], adminToken)).status).toBe(403);
      expect((await request(app).post('/api/v1/orders').send({ tableNumber: 9701, items: [] })).status).toBe(401);
    });

    it('rejects unknown AND unavailable foodId with Java\'s exact message (400, whole request fails)', async () => {
      const tableNumber = nextTable();

      const unknown = await createOrder(tableNumber, [{ foodId: 999999, quantity: 1 }]);
      expect(unknown.status).toBe(400);
      expect(unknown.body.message).toBe('Invalid food ID.');
      expect(unknown.body.error.code).toBe('VALIDATION_ERROR');

      const unavailable = await createOrder(tableNumber, [{ foodId: MENU.OFF, quantity: 1 }]);
      expect(unavailable.status).toBe(400);
      expect(unavailable.body.message).toBe('Invalid food ID.');

      const table = await prisma.restaurantTable.findUnique({ where: { tableNumber } });
      expect(table?.status).toBe('AVAILABLE');
      expect(await prisma.order.count({ where: { tableNumber } })).toBe(0);
    });

    it('validates quantities and payload shape server-side (Java qty > 0)', async () => {
      const tableNumber = nextTable();
      const zero = await createOrder(tableNumber, [{ foodId: MENU.MAIN, quantity: 0 }]);
      expect(zero.status).toBe(400);
      expect(zero.body.error.code).toBe('VALIDATION_ERROR');

      expect((await createOrder(tableNumber, [{ foodId: MENU.MAIN, quantity: 1000 }])).status).toBe(400);
      expect((await createOrder(tableNumber, [{ foodId: 0, quantity: 1 }])).status).toBe(400);
      expect((await request(app).post('/api/v1/orders').set(auth(staffToken)).send({ tableNumber })).status).toBe(400);
      expect(
        (await request(app).post('/api/v1/orders').set(auth(staffToken)).send({ tableNumber: 0, items: [] })).status,
      ).toBe(400);
    });

    it('rejects missing/non-AVAILABLE tables with the exact Java message (409 TABLE_UNAVAILABLE)', async () => {
      const occupied = nextTable();
      await prisma.restaurantTable.update({ where: { tableNumber: occupied }, data: { status: 'OCCUPIED' } });

      const occupiedRes = await createOrder(occupied, [{ foodId: MENU.MAIN, quantity: 1 }]);
      expect(occupiedRes.status).toBe(409);
      expect(occupiedRes.body.message).toBe('Invalid or unavailable table.');
      expect(occupiedRes.body.error.code).toBe('TABLE_UNAVAILABLE');

      const missing = await createOrder(9799, [{ foodId: MENU.MAIN, quantity: 1 }]);
      expect(missing.status).toBe(409);
      expect(missing.body.message).toBe('Invalid or unavailable table.');
    });

    it('allows an empty items array (Java console can produce empty orders) with total 0', async () => {
      const tableNumber = nextTable();
      const res = await createOrder(tableNumber, []);
      expect(res.status).toBe(200);
      expect(res.body.items).toEqual([]);
      expect(res.body.total).toBe(0);
      expect(res.body.status).toBe('PENDING');
    });

    it('keeps duplicate foodId lines separate (legacy allows it; UI merges client-side)', async () => {
      const res = await createOrder(nextTable(), [
        { foodId: MENU.MAIN, quantity: 1 },
        { foodId: MENU.MAIN, quantity: 2 },
      ]);
      expect(res.status).toBe(200);
      expect(res.body.items).toHaveLength(2);
      expect(res.body.total).toBe(300);
    });

    it('rolls back atomically when one item is invalid — no partial order, table untouched (§58)', async () => {
      const tableNumber = nextTable();
      const res = await createOrder(tableNumber, [
        { foodId: MENU.MAIN, quantity: 1 },
        { foodId: 999999, quantity: 1 },
        { foodId: MENU.DEC, quantity: 1 },
      ]);
      expect(res.status).toBe(400);
      expect(await prisma.order.count({ where: { tableNumber } })).toBe(0);
      const table = await prisma.restaurantTable.findUnique({ where: { tableNumber } });
      expect(table?.status).toBe('AVAILABLE');
    });

    it('ignores client-supplied prices/totals/status/ids (mass assignment, §9/§39)', async () => {
      const tableNumber = nextTable();
      const res = await request(app)
        .post('/api/v1/orders')
        .set(auth(staffToken))
        .send({
          tableNumber,
          orderId: 'ORD9999',
          status: 'COMPLETED',
          total: 1,
          items: [{ foodId: MENU.MAIN, quantity: 2, subtotal: 1, unitPrice: 1, price: 0.01 }],
        });

      expect(res.status).toBe(200);
      expect(res.body.orderId).not.toBe('ORD9999');
      expect(res.body.orderId).toMatch(/^ORD\d+$/);
      expect(res.body.status).toBe('PENDING');
      expect(res.body.total).toBe(200);
      expect(res.body.items[0].subtotal).toBe(200);
      expect(Object.keys(res.body.items[0]).sort()).toEqual(['foodItem', 'quantity', 'subtotal']);
      const table = await prisma.restaurantTable.findUnique({ where: { tableNumber } });
      expect(table?.status).toBe('OCCUPIED');
    });
  });

  describe('GET /api/v1/orders (list)', () => {
    it('requires auth and allows every role — customers see all orders (no owner field exists)', async () => {
      expect((await request(app).get('/api/v1/orders')).status).toBe(401);
      expect((await request(app).get('/api/v1/orders').set(auth(customerToken))).status).toBe(200);
      expect((await request(app).get('/api/v1/orders').set(auth(staffToken))).status).toBe(200);
      expect((await request(app).get('/api/v1/orders').set(auth(adminToken))).status).toBe(200);
    });

    it('returns a raw array in insertion (numeric ORD suffix) order with exact legacy keys', async () => {
      const res = await request(app).get('/api/v1/orders').set(auth(adminToken));
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);

      const first = res.body.find((o: { orderId: string }) => o.orderId === idFirst);
      const second = res.body.find((o: { orderId: string }) => o.orderId === idSecond);
      expect(first).toBeDefined();
      expect(second).toBeDefined();
      expect(res.body.indexOf(first)).toBeLessThan(res.body.indexOf(second));
      expect(Object.keys(first).sort()).toEqual(['items', 'orderId', 'status', 'tableNumber', 'total']);
      expect(Object.keys(first.items[0]).sort()).toEqual(['foodItem', 'quantity', 'subtotal']);
    });
  });

  describe('GET /api/v1/orders/:orderId', () => {
    it('returns one order; ids are case-insensitive on input (Java equalsIgnoreCase)', async () => {
      const upper = await request(app).get(`/api/v1/orders/${idFirst}`).set(auth(staffToken));
      expect(upper.status).toBe(200);
      expect(upper.body.orderId).toBe(idFirst);
      expect(upper.body.items).toHaveLength(2);

      const lower = await request(app).get(`/api/v1/orders/${idFirst.toLowerCase()}`).set(auth(staffToken));
      expect(lower.status).toBe(200);
      expect(lower.body.orderId).toBe(idFirst);
    });

    it('404 with legacy message for an unknown id, 400 for a malformed one', async () => {
      const missing = await request(app).get('/api/v1/orders/ORD999999').set(auth(adminToken));
      expect(missing.status).toBe(404);
      expect(missing.body.message).toBe('Order not found');
      expect(missing.body.error.code).toBe('NOT_FOUND');

      expect((await request(app).get('/api/v1/orders/abc').set(auth(adminToken))).status).toBe(400);
      expect((await request(app).get('/api/v1/orders/ORD1001x').set(auth(adminToken))).status).toBe(400);
    });
  });

  describe('price snapshot (§49 / docs 07)', () => {
    it('menu price changes never rewrite existing orders; new orders use the new price', async () => {
      const t1 = nextTable();
      const before = await createOrder(t1, [{ foodId: MENU.SNAP, quantity: 1 }]);
      expect(before.status).toBe(200);
      expect(before.body.total).toBe(120);

      const priceChange = await request(app)
        .put(`/api/v1/menu/${MENU.SNAP}`)
        .set(auth(adminToken))
        .send({ price: 150 });
      expect(priceChange.status).toBe(200);

      const existing = await request(app).get(`/api/v1/orders/${before.body.orderId}`).set(auth(staffToken));
      expect(existing.body.total).toBe(120);
      expect(existing.body.items[0].foodItem.price).toBe(120);
      expect(existing.body.items[0].subtotal).toBe(120);

      const t2 = nextTable();
      const after = await createOrder(t2, [{ foodId: MENU.SNAP, quantity: 1 }]);
      expect(after.body.total).toBe(150);
      expect(after.body.items[0].foodItem.price).toBe(150);

      await request(app).put(`/api/v1/menu/${MENU.SNAP}`).set(auth(adminToken)).send({ price: 120 });
    });

    it('order history survives menu deletion (FK SetNull keeps name/category/price snapshots)', async () => {
      const tableNumber = nextTable();
      const created = await createOrder(tableNumber, [{ foodId: MENU.GONE, quantity: 2 }]);
      expect(created.status).toBe(200);

      const removed = await request(app).delete(`/api/v1/menu/${MENU.GONE}`).set(auth(adminToken));
      expect(removed.status).toBe(200);

      const after = await request(app).get(`/api/v1/orders/${created.body.orderId}`).set(auth(staffToken));
      expect(after.status).toBe(200);
      expect(after.body.total).toBe(160);
      expect(after.body.items[0].foodItem).toEqual({
        id: null,
        name: 'P6 Gone',
        category: 'Snacks',
        price: 80,
        available: true,
      });
    });
  });

  describe('PUT /api/v1/orders/:orderId/status (lifecycle)', () => {
    it('walks PENDING → PREPARING → READY → SERVED → COMPLETED and frees the table', async () => {
      const tableNumber = nextTable();
      const created = await createOrder(tableNumber, [{ foodId: MENU.MAIN, quantity: 1 }]);
      const orderId = created.body.orderId as string;

      for (const status of ['PREPARING', 'READY', 'SERVED'] as const) {
        const res = await request(app)
          .put(`/api/v1/orders/${orderId}/status`)
          .set(auth(staffToken))
          .send({ status });
        expect(res.status).toBe(200);
        expect(res.body.status).toBe(status);
      }

      expect((await request(app).post(`/api/v1/orders/${orderId}/pay`).set({ Authorization: `Bearer ${staffToken}` }).send({ method: 'CASH' })).status).toBe(200);

      const table = await prisma.restaurantTable.findUnique({ where: { tableNumber } });
      expect(table?.status).toBe('AVAILABLE');
    });

    it('CANCELLED frees the table (Java manageOrders case 4)', async () => {
      const tableNumber = nextTable();
      const created = await createOrder(tableNumber, [{ foodId: MENU.DEC, quantity: 2 }]);
      const res = await request(app)
        .put(`/api/v1/orders/${created.body.orderId}/status`)
        .set(auth(staffToken))
        .send({ status: 'CANCELLED' });
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('CANCELLED');

      const table = await prisma.restaurantTable.findUnique({ where: { tableNumber } });
      expect(table?.status).toBe('AVAILABLE');
    });

    it('rejects invalid transitions with 409 INVALID_ORDER_STATUS_TRANSITION (docs 07 state machine)', async () => {
      const tableNumber = nextTable();
      const created = await createOrder(tableNumber, [{ foodId: MENU.MAIN, quantity: 1 }]);
      const orderId = created.body.orderId as string;

      const skip = await request(app)
        .put(`/api/v1/orders/${orderId}/status`)
        .set(auth(staffToken))
        .send({ status: 'READY' });
      expect(skip.status).toBe(409);
      expect(skip.body.error.code).toBe('INVALID_ORDER_STATUS_TRANSITION');
      expect(skip.body.message).toBe('Cannot change order status from PENDING to READY.');

      const jump = await request(app)
        .put(`/api/v1/orders/${orderId}/status`)
        .set(auth(staffToken))
        .send({ status: 'COMPLETED' });
      expect(jump.status).toBe(409);

      for (const status of ['PREPARING', 'READY', 'SERVED'] as const) {
        await request(app).put(`/api/v1/orders/${orderId}/status`).set(auth(staffToken)).send({ status });
      }
      const completed = await request(app).post(`/api/v1/orders/${orderId}/pay`).set({ Authorization: `Bearer ${staffToken}` }).send({ method: 'CASH' });
      expect(completed.status).toBe(200);

      const terminal = await request(app)
        .put(`/api/v1/orders/${orderId}/status`)
        .set(auth(staffToken))
        .send({ status: 'CANCELLED' });
      expect(terminal.status).toBe(409);
      expect(terminal.body.error.code).toBe('INVALID_ORDER_STATUS_TRANSITION');
    });

    it('same-status resend is an idempotent no-op (200, state unchanged)', async () => {
      const created = await createOrder(nextTable(), [{ foodId: MENU.MAIN, quantity: 1 }]);
      const first = await request(app)
        .put(`/api/v1/orders/${created.body.orderId}/status`)
        .set(auth(staffToken))
        .send({ status: 'PENDING' });
      expect(first.status).toBe(200);
      expect(first.body.status).toBe('PENDING');
      const again = await request(app)
        .put(`/api/v1/orders/${created.body.orderId}/status`)
        .set(auth(adminToken))
        .send({ status: 'PENDING' });
      expect(again.status).toBe(200);
      expect(again.body.status).toBe('PENDING');
    });

    it('RBAC + errors: ADMIN/STAFF allowed, CUSTOMER 403, unauth 401, unknown 404, bad enum 400', async () => {
      const tableNumber = nextTable();
      const created = await createOrder(tableNumber, [{ foodId: MENU.MAIN, quantity: 1 }]);
      const orderId = created.body.orderId as string;

      const byAdmin = await request(app)
        .put(`/api/v1/orders/${orderId}/status`)
        .set(auth(adminToken))
        .send({ status: 'PREPARING' });
      expect(byAdmin.status).toBe(200);

      expect(
        (await request(app).put(`/api/v1/orders/${orderId}/status`).set(auth(customerToken)).send({ status: 'READY' }))
          .status,
      ).toBe(403);
      expect(
        (await request(app).put(`/api/v1/orders/${orderId}/status`).send({ status: 'READY' })).status,
      ).toBe(401);
      expect(
        (await request(app).put('/api/v1/orders/ORD999999/status').set(auth(adminToken)).send({ status: 'READY' }))
          .status,
      ).toBe(404);
      expect(
        (await request(app).put(`/api/v1/orders/${orderId}/status`).set(auth(adminToken)).send({ status: 'DONE' }))
          .status,
      ).toBe(400);
      expect(
        (await request(app).put(`/api/v1/orders/${orderId}/status`).set(auth(adminToken)).send({})).status,
      ).toBe(400);
    });
  });

  describe('concurrency', () => {
    it('two simultaneous creates on one table: exactly one wins, no partial rows (§29)', async () => {
      const tableNumber = nextTable();
      const [a, b] = await Promise.all([
        createOrder(tableNumber, [{ foodId: MENU.MAIN, quantity: 1 }]),
        createOrder(tableNumber, [{ foodId: MENU.DEC, quantity: 1 }]),
      ]);

      const statuses = [a.status, b.status].sort();
      expect(statuses).toEqual([200, 409]);
      const winner = a.status === 200 ? a : b;
      const loser = a.status === 409 ? a : b;
      expect(loser.body.error.code).toBe('TABLE_UNAVAILABLE');
      expect(winner.body.status).toBe('PENDING');
      expect(await prisma.order.count({ where: { tableNumber } })).toBe(1);
      const table = await prisma.restaurantTable.findUnique({ where: { tableNumber } });
      expect(table?.status).toBe('OCCUPIED');
    });

    it('documented limitation: a plain retry after success gets 409 — never a silent duplicate order', async () => {
      const tableNumber = nextTable();
      const payload = [{ foodId: MENU.MAIN, quantity: 1 }];
      expect((await createOrder(tableNumber, payload)).status).toBe(200);
      const retry = await createOrder(tableNumber, payload);
      expect(retry.status).toBe(409);
      expect(await prisma.order.count({ where: { tableNumber } })).toBe(1);
    });

    it('simultaneous status changes never corrupt state (one wins or both valid serially)', async () => {
      const tableNumber = nextTable();
      const created = await createOrder(tableNumber, [{ foodId: MENU.MAIN, quantity: 1 }]);
      const orderId = created.body.orderId as string;

      const [a, b] = await Promise.all([
        request(app).put(`/api/v1/orders/${orderId}/status`).set(auth(staffToken)).send({ status: 'PREPARING' }),
        request(app).put(`/api/v1/orders/${orderId}/status`).set(auth(adminToken)).send({ status: 'CANCELLED' }),
      ]);

      for (const res of [a, b]) {
        expect([200, 409]).toContain(res.status);
        if (res.status === 409) {
          expect(['INVALID_ORDER_STATUS_TRANSITION', 'CONFLICT']).toContain(res.body.error.code);
        }
      }
      const row = await prisma.order.findUnique({ where: { orderId } });
      expect(['PREPARING', 'CANCELLED']).toContain(row?.status);
      expect(row?.status).not.toBe('PENDING');
    });
  });

  it('a customer sees only their own orders', async () => {
    const theirs = await createOrder(nextTable(), [{ foodId: MENU.MAIN, quantity: 1 }]);
    const own = await createOrder(nextTable(), [{ foodId: MENU.MAIN, quantity: 1 }], customerToken);
    const list = await request(app).get('/api/v1/orders').set(auth(customerToken));
    const ids = (list.body as Array<{ orderId: string }>).map((o) => o.orderId);
    expect(ids).toContain(own.body.orderId);
    expect(ids).not.toContain(theirs.body.orderId);
    const peek = await request(app).get(`/api/v1/orders/${theirs.body.orderId}`).set(auth(customerToken));
    expect(peek.status).toBe(404);
  });
});
