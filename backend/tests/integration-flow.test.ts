import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { pingDatabase, prisma } from '../src/config/database.js';

const ready = await pingDatabase(4000);
const describeDb = ready ? describe : describe.skip;

if (!ready) {
  console.warn('[tests] DATABASE_URL unreachable — integration flow SKIPPED');
}

const app = createApp();

/**
 * Phase 13 §89 — full cross-module integration test (the critical path):
 * admin login -> menu item (+derived category) -> table -> staff order ->
 * kitchen queue -> validated lifecycle -> bill -> payment -> table release ->
 * notifications -> reports -> menu price-change immutability -> cleanup.
 *
 * Fixtures: menu 9871-9872 / tables 9871-9872 (disjoint from every other
 * file). All report/notification assertions are exact deltas captured
 * before this flow runs — no other file executes concurrently
 * (fileParallelism: false).
 */
const MENU = { A: 9871, B: 9872 };
const T = { ONE: 9871, TWO: 9872 };
const ITEM_PRICE = 250;
const QTY = 2;
const SUBTOTAL = ITEM_PRICE * QTY; // 500
const GST = 25; // 5%
const FINAL = SUBTOTAL + GST; // 525
/** Events produced by this flow: created + PREPARING + READY + SERVED + payment. */
const EVENTS = 5;

let adminToken = '';
let staffToken = '';
let customerToken = '';
let orderId = '';
/** Count of ADMIN+STAFF users = recipients of every domain event. */
let audience = 0;
/** Report baselines captured BEFORE the order exists. */
let dashBefore: { totalOrders: number; totalRevenue: number };
let salesBefore: { totalOrders: number; completedOrders: number; totalRevenue: number };

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

async function tokenFor(username: string, password: string): Promise<string> {
  const res = await request(app).post('/api/v1/auth/login').send({ username, password });
  expect(res.status).toBe(200);
  return res.body.token as string;
}

async function cleanup(): Promise<void> {
  const orders = await prisma.order.findMany({
    where: { tableNumber: { in: [T.ONE, T.TWO] } },
    select: { orderId: true },
  });
  const ids = orders.map((o) => o.orderId);
  if (ids.length > 0) {
    await prisma.notification.deleteMany({ where: { OR: ids.map((id) => ({ data: { path: ['orderId'], equals: id } })) } });
    await prisma.payment.deleteMany({ where: { orderId: { in: ids } } });
  }
  await prisma.order.deleteMany({ where: { tableNumber: { in: [T.ONE, T.TWO] } } });
  await prisma.menuItem.deleteMany({ where: { id: { in: [MENU.A, MENU.B] } } });
  await prisma.restaurantTable.deleteMany({ where: { tableNumber: { in: [T.ONE, T.TWO] } } });
}

beforeAll(async () => {
  await cleanup();
  adminToken = await tokenFor('admin', 'admin123');
  staffToken = await tokenFor('staff', 'staff123');
  customerToken = await tokenFor('customer', 'customer123');
  audience = await prisma.user.count({ where: { role: { in: ['ADMIN', 'STAFF'] } } });
  expect(audience).toBeGreaterThanOrEqual(2);

  const dash = await request(app).get('/api/v1/reports/dashboard').set(auth(adminToken));
  expect(dash.status).toBe(200);
  dashBefore = {
    totalOrders: dash.body.totalOrders as number,
    totalRevenue: dash.body.totalRevenue as number,
  };
  const sales = await request(app).get('/api/v1/reports/sales').set(auth(adminToken));
  expect(sales.status).toBe(200);
  salesBefore = {
    totalOrders: sales.body.totalOrders as number,
    completedOrders: sales.body.completedOrders as number,
    totalRevenue: sales.body.totalRevenue as number,
  };
});

afterAll(async () => {
  await cleanup();
});

describeDb('Phase 13 — full integration flow (critical path)', () => {
  it('admin creates a menu item; category list derives the new name', async () => {
    const create = await request(app)
      .post('/api/v1/menu')
      .set(auth(adminToken))
      .send({ id: MENU.A, name: 'Integration Steak', category: 'IntegrationCat', price: ITEM_PRICE, available: true });
    expect([200, 201]).toContain(create.status);
    expect(create.body.price).toBe(ITEM_PRICE);

    const cats = await request(app).get('/api/v1/categories').set(auth(adminToken));
    expect(cats.status).toBe(200);
    expect(cats.body.data).toContain('IntegrationCat');
  });

  it('admin creates a table; it starts AVAILABLE', async () => {
    const res = await request(app)
      .post('/api/v1/tables')
      .set(auth(adminToken))
      .send({ tableNumber: T.ONE, capacity: 4 });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('AVAILABLE');
  });

  it('staff creates an order: server prices, PENDING, table OCCUPIED', async () => {
    const res = await request(app)
      .post('/api/v1/orders')
      .set(auth(staffToken))
      .send({ tableNumber: T.ONE, items: [{ foodId: MENU.A, quantity: QTY }] });
    expect(res.status).toBe(200);
    orderId = res.body.orderId as string;
    expect(orderId).toMatch(/^ORD\d+$/);
    expect(res.body.status).toBe('PENDING');
    expect(res.body.total).toBe(SUBTOTAL);
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0].foodItem.price).toBe(ITEM_PRICE);
    expect(res.body.items[0].quantity).toBe(QTY);
    expect(res.body.items[0].subtotal).toBe(SUBTOTAL);

    const table = await request(app).get(`/api/v1/tables/${T.ONE}`).set(auth(staffToken));
    expect(table.body.status).toBe('OCCUPIED');
  });

  it('kitchen queue contains the order (the orders table IS the queue)', async () => {
    const res = await request(app).get('/api/v1/kitchen/orders').set(auth(staffToken));
    expect(res.status).toBe(200);
    const ids = (res.body as Array<{ orderId: string }>).map((o) => o.orderId);
    expect(ids).toContain(orderId);
  });

  it('invalid lifecycle jump rejected (409), then PENDING -> PREPARING -> READY -> SERVED', async () => {
    const jump = await request(app)
      .put(`/api/v1/orders/${orderId}/status`)
      .set(auth(staffToken))
      .send({ status: 'READY' });
    expect(jump.status).toBe(409);
    expect(jump.body.error.code).toBe('INVALID_ORDER_STATUS_TRANSITION');

    for (const status of ['PREPARING', 'READY', 'SERVED']) {
      const res = await request(app)
        .put(`/api/v1/orders/${orderId}/status`)
        .set(auth(staffToken))
        .send({ status });
      expect(res.status, status).toBe(200);
      expect(res.body.status).toBe(status);
    }
  });

  it('bill is computed from order items: subtotal 500, GST 5%, final 525', async () => {
    const res = await request(app).get(`/api/v1/orders/${orderId}/bill`).set(auth(staffToken));
    expect(res.status).toBe(200);
    expect(res.body.subtotal).toBe(SUBTOTAL);
    expect(res.body.gst).toBe(GST);
    expect(res.body.discount).toBe(0);
    expect(res.body.finalTotal).toBe(FINAL);
    expect(res.body.status).toBe('SERVED');
  });

  it('payment completes the order, frees the table, returns server amount', async () => {
    const res = await request(app)
      .post(`/api/v1/orders/${orderId}/pay`)
      .set(auth(staffToken))
      .send({ method: 'CASH' });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(Number(res.body.payment.amount)).toBe(FINAL);
    expect(res.body.payment.method).toBe('CASH');
    expect(res.body.order.status).toBe('COMPLETED');

    const table2 = await request(app).get(`/api/v1/tables/${T.ONE}`).set(auth(staffToken));
    expect(table2.body.status).toBe('AVAILABLE');

    const bill = await request(app).get(`/api/v1/orders/${orderId}/bill`).set(auth(staffToken));
    expect(bill.body.status).toBe('COMPLETED');
  });

  it('menu price change does NOT touch historical order or bill (price snapshot)', async () => {
    const update = await request(app)
      .put(`/api/v1/menu/${MENU.A}`)
      .set(auth(adminToken))
      .send({ price: 999 });
    expect(update.status).toBe(200);
    expect(update.body.price).toBe(999);

    const order = await request(app).get(`/api/v1/orders/${orderId}`).set(auth(staffToken));
    expect(order.body.total).toBe(SUBTOTAL);
    expect(order.body.items[0].foodItem.price).toBe(ITEM_PRICE); // snapshot survives menu change
    expect(order.body.items[0].subtotal).toBe(SUBTOTAL);

    const bill = await request(app).get(`/api/v1/orders/${orderId}/bill`).set(auth(staffToken));
    expect(bill.body.subtotal).toBe(SUBTOTAL);
    expect(bill.body.finalTotal).toBe(FINAL);
  });

  it('notifications: every ADMIN+STAFF user has exactly 5 rows for this order', async () => {
    const rows = await prisma.notification.count({
      where: { data: { path: ['orderId'], equals: orderId } },
    });
    expect(rows).toBe(audience * EVENTS);

    const feed = await request(app).get('/api/v1/notifications').set(auth(customerToken));
    expect(feed.status).toBe(200);
    const custRows = (feed.body.data.items as Array<{ data: { orderId?: string } | null }>).filter(
      (n) => n.data?.orderId === orderId,
    );
    expect(custRows).toHaveLength(0); // CUSTOMER never receives events (no owner link)
  });

  it('reports moved by exactly this order: +1 order, +1 completed, +525 revenue', async () => {
    const dash = await request(app).get('/api/v1/reports/dashboard').set(auth(adminToken));
    expect(dash.status).toBe(200);
    expect(dash.body.totalOrders - dashBefore.totalOrders).toBe(1);
    expect(Number(dash.body.totalRevenue) - dashBefore.totalRevenue).toBe(FINAL);

    const sales = await request(app).get('/api/v1/reports/sales').set(auth(adminToken));
    expect(sales.status).toBe(200);
    expect(sales.body.totalOrders - salesBefore.totalOrders).toBe(1);
    expect(sales.body.completedOrders - salesBefore.completedOrders).toBe(1);
    expect(Number(sales.body.totalRevenue) - salesBefore.totalRevenue).toBe(FINAL);
  });

  it('RBAC spot-checks on cross-module routes', async () => {
    const custOrders = await request(app).get('/api/v1/orders').set(auth(customerToken));
    expect(custOrders.status).toBe(200); // reads = any role (no owner field)

    const custDash = await request(app).get('/api/v1/reports/dashboard').set(auth(customerToken));
    expect(custDash.status).toBe(403);

    const custKitchen = await request(app).get('/api/v1/kitchen/orders').set(auth(customerToken));
    expect(custKitchen.status).toBe(403);

    const custStatus = await request(app)
      .put(`/api/v1/orders/${orderId}/status`)
      .set(auth(customerToken))
      .send({ status: 'CANCELLED' });
    expect(custStatus.status).toBe(403);

    const custPay = await request(app)
      .post(`/api/v1/orders/${orderId}/pay`)
      .set(auth(customerToken))
      .send({ method: 'CASH' });
    expect(custPay.status).toBe(403);
  });

  it('cleanup leaves zero fixture rows (orders/payments/menu/tables/notifications)', async () => {
    await cleanup();
    const [orders, menus, tables, notifs, payments] = await Promise.all([
      prisma.order.count({ where: { tableNumber: { in: [T.ONE, T.TWO] } } }),
      prisma.menuItem.count({ where: { id: { in: [MENU.A, MENU.B] } } }),
      prisma.restaurantTable.count({ where: { tableNumber: { in: [T.ONE, T.TWO] } } }),
      prisma.notification.count({ where: { data: { path: ['orderId'], equals: orderId } } }),
      prisma.payment.count({ where: { orderId } }),
    ]);
    expect({ orders, menus, tables, notifs, payments }).toEqual({
      orders: 0,
      menus: 0,
      tables: 0,
      notifs: 0,
      payments: 0,
    });
  });
});
