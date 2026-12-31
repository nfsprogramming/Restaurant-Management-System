import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { pingDatabase, prisma } from '../src/config/database.js';

const ready = await pingDatabase(4000);
const describeDb = ready ? describe : describe.skip;

if (!ready) {
  console.warn('[tests] DATABASE_URL unreachable — fuzz/abuse tests SKIPPED');
}

const app = createApp();

/**
 * Phase 13 §101/§102 — API fuzz + business-logic abuse:
 * every invalid input fails safely (400/401/403/404, never 5xx), money and
 * status always come from the server, protected fields cannot be mass-
 * assigned, roles cannot be escalated, pagination/sort are whitelisted.
 * Fixture: menu 9891-9892 / table 9891 (disjoint range).
 */
const MENU = { A: 9891, B: 9892, C: 9893 };
const T = { ONE: 9891 };

let adminToken = '';
let staffToken = '';
let customerToken = '';

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

async function tokenFor(username: string, password: string): Promise<string> {
  const res = await request(app).post('/api/v1/auth/login').send({ username, password });
  expect(res.status).toBe(200);
  return res.body.token as string;
}

async function cleanup(): Promise<void> {
  const orders = await prisma.order.findMany({
    where: { tableNumber: T.ONE },
    select: { orderId: true },
  });
  const ids = orders.map((o) => o.orderId);
  if (ids.length > 0) {
    await prisma.notification.deleteMany({ where: { OR: ids.map((id) => ({ data: { path: ['orderId'], equals: id } })) } });
    await prisma.payment.deleteMany({ where: { orderId: { in: ids } } });
  }
  await prisma.order.deleteMany({ where: { tableNumber: T.ONE } });
  await prisma.menuItem.deleteMany({ where: { id: { in: [MENU.A, MENU.B, MENU.C] } } });
  await prisma.restaurantTable.deleteMany({ where: { tableNumber: T.ONE } });
}

beforeAll(async () => {
  await cleanup();
  adminToken = await tokenFor('admin', 'admin123');
  staffToken = await tokenFor('staff', 'staff123');
  customerToken = await tokenFor('customer', 'customer123');
});

afterAll(async () => {
  await cleanup();
});

describeDb('Phase 13 — fuzz: invalid identifiers fail safely (never 5xx)', () => {
  const badIds = ['/orders/0', '/orders/-1', '/orders/999999999999', '/orders/ORD<script>', '/orders/ORD1%3B%3BDROP', '/menu/-1', '/menu/abc', '/users/999999999', '/notifications/0', '/tables/0', '/tables/abcd'];
  it('invalid ids on GET routes return 400 or 404 only', async () => {
    for (const p of badIds) {
      const res = await request(app).get(`/api/v1${p}`).set(auth(adminToken));
      expect([400, 404], `${p} -> ${res.status}`).toContain(res.status);
      expect(res.status).toBeLessThan(500);
    }
  });

  it('invalid ids on mutation routes return 400/401/403/404 only', async () => {
    const cases: Array<[string, string]> = [
      ['put', '/api/v1/orders/ORDXX/status'],
      ['put', '/api/v1/menu/-1'],
      ['delete', '/api/v1/menu/-1'],
      ['put', '/api/v1/tables/0/status'],
      ['post', '/api/v1/orders/ORDXX/pay'],
      ['get', '/api/v1/orders/..%2F..%2Fetc%2Fpasswd/bill'],
    ];
    for (const [method, p] of cases) {
      const req = method === 'put' ? request(app).put(p) : method === 'delete' ? request(app).delete(p) : method === 'post' ? request(app).post(p) : request(app).get(p);
      const res = await req.set(auth(adminToken)).send({ status: 'CANCELLED', method: 'CASH' });
      expect([400, 401, 403, 404], `${method} ${p} -> ${res.status}`).toContain(res.status);
      expect(res.status).toBeLessThan(500);
    }
  });
});

describeDb('Phase 13 — fuzz: enums, numbers, pagination, sort', () => {
  it('unknown enum values are rejected with 400', async () => {
    const cases: Array<[string, string, Record<string, unknown>]> = [
      ['put', '/api/v1/orders/ORD1001/status', { status: 'HACKED' }],
      ['post', '/api/v1/orders/ORD1001/pay', { method: 'BITCOIN' }],
      ['put', '/api/v1/tables/1/status', { status: 'DESTROYED' }],
      ['patch', '/api/v1/users/1', { role: 'SUPERADMIN' }],
    ];
    for (const [method, p, body] of cases) {
      let res: { status: number };
      if (method === 'put') res = await request(app).put(p).set(auth(adminToken)).send(body);
      else if (method === 'post') res = await request(app).post(p).set(auth(adminToken)).send(body);
      else if (method === 'patch') res = await request(app).patch(p).set(auth(adminToken)).send(body);
      else res = await request(app).delete(p).set(auth(adminToken)).send(body);
      expect([400, 404], `${method} ${p} -> ${res.status}`).toContain(res.status);
    }
    // POST /users with bad role must be a validation error, not a created admin
    const postUser = await request(app)
      .post('/api/v1/users')
      .set(auth(adminToken))
      .send({ username: 'fuzzuser1', password: 'password123', role: 'SUPERADMIN' });
    expect(postUser.status).toBe(400);
    const exists = await prisma.user.findUnique({ where: { username: 'fuzzuser1' } });
    expect(exists).toBeNull();
  });

  it('negative/zero/huge quantities rejected; item bounds enforced', async () => {
    await request(app)
      .post('/api/v1/tables')
      .set(auth(adminToken))
      .send({ tableNumber: T.ONE, capacity: 2 });
    await request(app)
      .post('/api/v1/menu')
      .set(auth(adminToken))
      .send({ id: MENU.A, name: 'Fuzz Item', category: 'FuzzCat', price: 10, available: true });

    for (const quantity of [-5, 0, 1.5, 1000]) {
      const res = await request(app)
        .post('/api/v1/orders')
        .set(auth(staffToken))
        .send({ tableNumber: T.ONE, items: [{ foodId: MENU.A, quantity }] });
      expect(res.status, `quantity=${quantity}`).toBe(400);
    }
    // nothing was created by the rejected attempts
    const orders = await prisma.order.count({ where: { tableNumber: T.ONE } });
    expect(orders).toBe(0);
    const table = await prisma.restaurantTable.findUnique({ where: { tableNumber: T.ONE } });
    expect(table?.status).toBe('AVAILABLE');
  });

  it('pagination and sort parameters are whitelisted (400 on garbage)', async () => {
    const bad = [
      '/api/v1/users?limit=0',
      '/api/v1/users?limit=101',
      '/api/v1/users?limit=abc',
      '/api/v1/users?page=0',
      '/api/v1/users?sort=password',
      '/api/v1/users?order=ASCENDING',
      '/api/v1/menu?sort=secretColumn',
      '/api/v1/notifications?limit=-1',
      '/api/v1/notifications?page=first',
    ];
    for (const p of bad) {
      const res = await request(app).get(p).set(auth(adminToken));
      expect(res.status, `${p} -> ${res.status}`).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
  });
});

describeDb('Phase 13 — abuse: mass assignment, money, roles', () => {
  it('client cannot inject price/total/status/role fields (server wins)', async () => {
    // menu create with protected extras: server uses the declared fields only
    const menuRes = await request(app)
      .post('/api/v1/menu')
      .set(auth(adminToken))
      .send({
        id: MENU.B,
        name: 'MassAssign Item',
        category: 'FuzzCat',
        price: 10,
        available: true,
        createdAt: '1999-01-01',
        ownerId: 999,
        restaurantId: 1,
      });
    expect([200, 201]).toContain(menuRes.status);
    expect(menuRes.body.ownerId).toBeUndefined();
    expect(menuRes.body.createdAt).toBeUndefined();
    expect(menuRes.body.available).toBe(true); // declared field honored

    // order create: extra money/status fields are stripped — total is server math
    const orderRes = await request(app)
      .post('/api/v1/orders')
      .set(auth(staffToken))
      .send({
        tableNumber: T.ONE,
        items: [{ foodId: MENU.B, quantity: 3, price: 0.01, subtotal: 0 }],
        total: 0.03,
        status: 'COMPLETED',
        discount: 100,
        tax: 0,
      });
    expect(orderRes.status).toBe(200);
    expect(orderRes.body.total).toBe(30); // 10 x 3 — client's 0.03 ignored
    expect(orderRes.body.status).toBe('PENDING'); // client's COMPLETED ignored
    const order = await prisma.order.findUnique({ where: { orderId: orderRes.body.orderId as string } });
    expect(order).not.toBeNull();

    // pay body: amount/orderId/transactionId are never accepted
    const payRes = await request(app)
      .post(`/api/v1/orders/${order!.orderId}/pay`)
      .set(auth(staffToken))
      .send({ method: 'CASH', amount: 0.01, orderId: 'ORD9999', transactionId: 'FAKE-TXN' });
    expect(payRes.status).toBe(200);
    expect(Number(payRes.body.payment.amount)).toBe(31.5); // server bill: round(30 x 1.05)
    expect(payRes.body.payment.transactionId).not.toBe('FAKE-TXN');
    expect(payRes.body.payment.orderId).toBe(order!.orderId);
  });

  it('role escalation attempts fail (403 for non-admin, unknown fields stripped)', async () => {
    // staff/customer cannot touch users at all
    for (const token of [staffToken, customerToken]) {
      const patch = await request(app)
        .patch('/api/v1/users/4')
        .set(auth(token))
        .send({ role: 'ADMIN' });
      expect(patch.status).toBe(403);
      const create = await request(app)
        .post('/api/v1/users')
        .set(auth(token))
        .send({ username: 'escalation1', password: 'password123', role: 'ADMIN' });
      expect(create.status).toBe(403);
    }
    // customer role unchanged in DB
    const customer = await prisma.user.findUnique({ where: { username: 'customer' } });
    expect(customer?.role).toBe('CUSTOMER');

    // self role-change protection: admin cannot change own role (documented 403)
    const admin = await prisma.user.findUnique({ where: { username: 'admin' } });
    const self = await request(app)
      .patch(`/api/v1/users/${admin!.id}`)
      .set(auth(adminToken))
      .send({ role: 'STAFF' });
    expect(self.status).toBe(403);

    await prisma.user.upsert({
      where: { username: 'fuzz-admin' },
      update: {},
      create: { username: 'fuzz-admin', password: 'unused-hash', role: 'ADMIN' },
    });
    // admin patching ANOTHER admin with unknown protected fields: extras stripped
    const target = await prisma.user.findFirst({
      where: { username: { not: 'admin' }, role: 'ADMIN' },
      orderBy: { id: 'asc' },
    });
    expect(target).not.toBeNull();
    const patch = await request(app)
      .patch(`/api/v1/users/${target!.id}`)
      .set(auth(adminToken))
      .send({ role: 'ADMIN', passwordHash: 'injected', isAdmin: false, id: 999 });
    expect([200, 400]).toContain(patch.status);
    if (patch.status === 200) {
      expect(patch.body.data.passwordHash).toBeUndefined();
      expect(patch.body.data.id).toBe(target!.id);
      expect(patch.body.data.role).toBe('ADMIN');
    }
    const after = await prisma.user.findUnique({ where: { id: target!.id } });
    expect(after?.password).not.toBe('injected');
    expect(after?.role).toBe('ADMIN');
  });

  it('login cannot inject a role claim (documented auth rule)', async () => {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ username: 'customer', password: 'customer123', role: 'ADMIN' });
    expect(res.status).toBe(200);
    expect(res.body.user.role).toBe('CUSTOMER');
  });

  it('hostile strings do not crash any text endpoint (stored as data, never executed)', async () => {
    const hostile = '<script>alert(1)</script>"><img src=x onerror=alert(1)>';
    const create = await request(app)
      .post('/api/v1/menu')
      .set(auth(adminToken))
      .send({ id: MENU.C, name: hostile, category: 'FuzzCat', price: 1, available: true });
    expect([200, 201]).toContain(create.status);

    const list = await request(app).get('/api/v1/menu').set(auth(adminToken));
    expect(list.status).toBe(200);
    const row = (list.body as Array<{ id: number; name: string }>).find((m) => m.id === MENU.C);
    expect(row?.name).toBe(hostile); // round-trips as inert JSON text

    const cats = await request(app).get('/api/v1/categories').set(auth(adminToken));
    expect(cats.status).toBe(200);
  });
});
