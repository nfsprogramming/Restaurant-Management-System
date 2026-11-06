import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { pingDatabase, prisma } from '../src/config/database.js';

const ready = await pingDatabase(4000);
const describeDb = ready ? describe : describe.skip;

if (!ready) {
  console.warn('[tests] DATABASE_URL unreachable — concurrency tests SKIPPED');
}

const app = createApp();

/**
 * Phase 13 §45/§103 — race-condition tests against the real Postgres:
 * double payment, double table claim, conflicting status transitions,
 * double delete. Fixtures: menu 9881 / tables 9881-9884 (disjoint range).
 * All races rely on row-level CAS inside prisma.$transaction
 * (updateStatusIfCurrent / claimTable WHERE status = <expected>).
 */
const MENU_C = 9881;
const T = { PAY: 9881, CLAIM: 9882, STATUS: 9883, DELETE: 9884 };

let adminToken = '';
let staffToken = '';

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

async function tokenFor(username: string, password: string): Promise<string> {
  const res = await request(app).post('/api/v1/auth/login').send({ username, password });
  expect(res.status).toBe(200);
  return res.body.token as string;
}

async function cleanup(): Promise<void> {
  const orders = await prisma.order.findMany({
    where: { tableNumber: { in: Object.values(T) } },
    select: { orderId: true },
  });
  const ids = orders.map((o) => o.orderId);
  if (ids.length > 0) {
    await prisma.notification.deleteMany({ where: { OR: ids.map((id) => ({ data: { path: ['orderId'], equals: id } })) } });
    await prisma.payment.deleteMany({ where: { orderId: { in: ids } } });
  }
  await prisma.order.deleteMany({ where: { tableNumber: { in: Object.values(T) } } });
  await prisma.menuItem.deleteMany({ where: { id: MENU_C } });
  await prisma.restaurantTable.deleteMany({ where: { tableNumber: { in: Object.values(T) } } });
}

async function seedTable(tableNumber: number): Promise<void> {
  await prisma.restaurantTable.upsert({
    where: { tableNumber },
    create: { tableNumber, capacity: 4, status: 'AVAILABLE' },
    update: { status: 'AVAILABLE' },
  });
}

async function seedMenu(): Promise<void> {
  await prisma.menuItem.upsert({
    where: { id: MENU_C },
    create: { id: MENU_C, name: 'Concurrency Item', category: 'ConcurrencyCat', price: 100, available: true },
    update: { available: true, price: 100 },
  });
}

beforeAll(async () => {
  await cleanup();
  adminToken = await tokenFor('admin', 'admin123');
  staffToken = await tokenFor('staff', 'staff123');
  await seedMenu();
});

afterAll(async () => {
  await cleanup();
});

describeDb('Phase 13 — concurrency (races against row CAS)', () => {
  it('two concurrent payments on the same order: exactly one succeeds, one payment row', async () => {
    await seedTable(T.PAY);
    const created = await request(app)
      .post('/api/v1/orders')
      .set(auth(staffToken))
      .send({ tableNumber: T.PAY, items: [{ foodId: MENU_C, quantity: 1 }] });
    expect(created.status).toBe(200);
    const orderId = created.body.orderId as string;

    const results = await Promise.all([
      request(app).post(`/api/v1/orders/${orderId}/pay`).set(auth(staffToken)).send({ method: 'CASH' }),
      request(app).post(`/api/v1/orders/${orderId}/pay`).set(auth(staffToken)).send({ method: 'UPI' }),
    ]);
    const statuses = results.map((r) => r.status).sort((a, b) => a - b);
    expect(statuses).toEqual([200, 400]);

    const payments = await prisma.payment.findMany({ where: { orderId } });
    expect(payments).toHaveLength(1);

    const order = await prisma.order.findUnique({ where: { orderId } });
    expect(order?.status).toBe('COMPLETED');

    const table = await prisma.restaurantTable.findUnique({ where: { tableNumber: T.PAY } });
    expect(table?.status).toBe('AVAILABLE');
  });

  it('two concurrent orders on the same AVAILABLE table: exactly one claims it', async () => {
    await seedTable(T.CLAIM);
    const [a, b] = await Promise.all([
      request(app)
        .post('/api/v1/orders')
        .set(auth(staffToken))
        .send({ tableNumber: T.CLAIM, items: [{ foodId: MENU_C, quantity: 1 }] }),
      request(app)
        .post('/api/v1/orders')
        .set(auth(staffToken))
        .send({ tableNumber: T.CLAIM, items: [{ foodId: MENU_C, quantity: 2 }] }),
    ]);
    const statuses = [a.status, b.status].sort((x, y) => x - y);
    expect(statuses).toEqual([200, 409]); // loser = TableUnavailableError (Java message)

    const orders = await prisma.order.count({ where: { tableNumber: T.CLAIM } });
    expect(orders).toBe(1);

    const table = await prisma.restaurantTable.findUnique({ where: { tableNumber: T.CLAIM } });
    expect(table?.status).toBe('OCCUPIED');
  });

  it('concurrent conflicting transitions never corrupt state (no 5xx, valid final status)', async () => {
    await seedTable(T.STATUS);
    const created = await request(app)
      .post('/api/v1/orders')
      .set(auth(staffToken))
      .send({ tableNumber: T.STATUS, items: [{ foodId: MENU_C, quantity: 1 }] });
    expect(created.status).toBe(200);
    const orderId = created.body.orderId as string;

    // Fire N alternating valid-from-PENDING transitions simultaneously.
    // Depending on interleaving each request either wins its CAS (200),
    // loses to a concurrent commit (409 CONFLICT), or is rejected by the
    // transition matrix (409) — never a 5xx, never a non-status value.
    const attempts = Array.from({ length: 6 }, (_, i) =>
      request(app)
        .put(`/api/v1/orders/${orderId}/status`)
        .set(auth(staffToken))
        .send({ status: i % 2 === 0 ? 'PREPARING' : 'CANCELLED' }),
    );
    const results = await Promise.all(attempts);
    for (const r of results) {
      expect([200, 409]).toContain(r.status);
    }
    expect(results.some((r) => r.status === 200)).toBe(true);

    const final = await prisma.order.findUnique({ where: { orderId } });
    expect(['PREPARING', 'CANCELLED']).toContain(final?.status);
    const table = await prisma.restaurantTable.findUnique({ where: { tableNumber: T.STATUS } });
    // table stays OCCUPIED for PREPARING, is freed only by CANCELLED/COMPLETED
    expect(['OCCUPIED', 'AVAILABLE']).toContain(table?.status);
    if (final?.status === 'CANCELLED') expect(table?.status).toBe('AVAILABLE');
  });

  it('concurrent double DELETE on the same menu item: no 5xx, item gone', async () => {
    await seedTable(T.DELETE);
    await prisma.menuItem.upsert({
      where: { id: 9882 },
      create: { id: 9882, name: 'Double Delete Item', category: 'ConcurrencyCat', price: 50, available: true },
      update: { available: true },
    });

    const results = await Promise.all([
      request(app).delete('/api/v1/menu/9882').set(auth(adminToken)),
      request(app).delete('/api/v1/menu/9882').set(auth(adminToken)),
    ]);
    for (const r of results) {
      expect([200, 404]).toContain(r.status);
    }
    expect(results.some((r) => r.status === 200)).toBe(true);

    const gone = await request(app).get('/api/v1/menu/9882').set(auth(adminToken));
    expect(gone.status).toBe(404);
  });

  it('concurrent double table-status change: final state is one of the requests (no lost update)', async () => {
    await seedTable(T.DELETE);
    const results = await Promise.all([
      request(app).put(`/api/v1/tables/${T.DELETE}/status`).set(auth(adminToken)).send({ status: 'RESERVED' }),
      request(app).put(`/api/v1/tables/${T.DELETE}/status`).set(auth(adminToken)).send({ status: 'OCCUPIED' }),
    ]);
    for (const r of results) {
      expect([200, 404, 409]).toContain(r.status);
    }
    const final = await prisma.restaurantTable.findUnique({ where: { tableNumber: T.DELETE } });
    expect(['RESERVED', 'OCCUPIED']).toContain(final?.status);
  });
});
