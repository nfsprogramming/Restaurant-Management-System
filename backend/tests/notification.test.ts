import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { pingDatabase, prisma } from '../src/config/database.js';
import { handleDomainEvent } from '../src/services/notification.service.js';
import { publish, subscribe, type DomainEvent } from '../src/services/event.service.js';

const ready = await pingDatabase(4000);
const describeDb = ready ? describe : describe.skip;

if (!ready) {
  console.warn('[tests] DATABASE_URL unreachable — notification API tests SKIPPED');
}

const app = createApp(); // also registers the dispatcher (idempotent)

/**
 * Fixtures: tables 9861–9863 / menu 9861–9862 — disjoint from every other
 * test file. Notification counts are GLOBAL per user (leftovers from earlier
 * suites exist), so every assertion is a delta or reads state it just wrote.
 * Audience = every ADMIN+STAFF user (the §51 matrix; orders have no owner,
 * so CUSTOMER receives nothing).
 *
 * Cleanup deletes notifications by the orderId carried in their data payload
 * (fixtures + synthetic event payloads) before their orders — payments first
 * (Payment.orderId FK is Restrict).
 */
const MENU = { A: 9861, B: 9862 };
const T = { ONE: 9861, TWO: 9862, THREE: 9863 };
const ALL_TABLES = Object.values(T);
/** Order-id strings referenced in notification data — all cleaned up. */
const SYNTH = { CREATED: 'ORD-SYNTH-P11', ERR: 'ORD-ERR-P11', RET: 'ORD-RET-P11' };

let adminToken = '';
let staffToken = '';
let customerToken = '';
/** Number of ADMIN+STAFF users = recipients of every domain event. */
let audience = 0;
/** Fixture order ids captured from API responses. */
let orderOne = '';
let orderTwo = '';

async function tokenFor(username: string, password: string): Promise<string> {
  const res = await request(app).post('/api/v1/auth/login').send({ username, password });
  expect(res.status).toBe(200);
  return res.body.token as string;
}

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
const list = (token: string, query = '') => request(app).get(`/api/v1/notifications${query}`).set(auth(token));
const unread = (token: string) => request(app).get('/api/v1/notifications/unread-count').set(auth(token));

interface ListBody {
  items: Array<{
    id: number;
    eventId: string;
    type: string;
    title: string;
    message: string;
    data: Record<string, unknown> | null;
    readAt: string | null;
    createdAt: string;
  }>;
  page: number;
  limit: number;
  total: number;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function unreadCount(token: string): Promise<number> {
  const res = await unread(token);
  expect(res.status).toBe(200);
  return res.body.data.count as number;
}

/**
 * NOTE on counts: every event writes ONE row per recipient (audience total =
 * N rows), but each recipient's own unread/list grows by exactly +1 per event.
 */
let flowTotalBase = 0;

describeDb('notification API (requires a reachable DATABASE_URL)', () => {
  beforeAll(async () => {
    adminToken = await tokenFor('admin', 'admin123');
    staffToken = await tokenFor('staff', 'staff123');
    customerToken = await tokenFor('customer', 'customer123');
    audience = await prisma.user.count({ where: { role: { in: ['ADMIN', 'STAFF'] } } });
    expect(audience).toBeGreaterThan(0);

    await prisma.restaurantTable.createMany({
      data: ALL_TABLES.map((tableNumber) => ({ tableNumber, capacity: 4, status: 'AVAILABLE' as const })),
    });
    await prisma.menuItem.createMany({
      data: [
        { id: MENU.A, name: 'P11 A', category: 'Mains', price: 100, available: true },
        { id: MENU.B, name: 'P11 B', category: 'Desserts', price: 50, available: true },
      ],
    });
  });

  afterAll(async () => {
    const orderIds = [orderOne, orderTwo, SYNTH.CREATED, SYNTH.ERR, SYNTH.RET].filter(Boolean);
    await prisma.notification.deleteMany({
      where: { OR: orderIds.map((id) => ({ data: { path: ['orderId'], equals: id } })) },
    });
    await prisma.payment.deleteMany({ where: { orderId: { in: [orderOne, orderTwo].filter(Boolean) } } });
    await prisma.order.deleteMany({ where: { tableNumber: { in: ALL_TABLES } } });
    await prisma.menuItem.deleteMany({ where: { id: { in: [MENU.A, MENU.B] } } });
    await prisma.restaurantTable.deleteMany({ where: { tableNumber: { in: ALL_TABLES } } });
  });

  describe('RBAC + route surface', () => {
    it('every endpoint requires authentication (401 without a token)', async () => {
      expect((await request(app).get('/api/v1/notifications')).status).toBe(401);
      expect((await request(app).get('/api/v1/notifications/unread-count')).status).toBe(401);
      expect((await request(app).get('/api/v1/notifications/1')).status).toBe(401);
      expect((await request(app).patch('/api/v1/notifications/1/read')).status).toBe(401);
      expect((await request(app).post('/api/v1/notifications/read-all')).status).toBe(401);
      expect((await request(app).delete('/api/v1/notifications/1')).status).toBe(401);
    });

    it('CUSTOMER may read its own (always empty) feed — no role gate, ownership is the scope', async () => {
      const res = await list(customerToken);
      expect(res.status).toBe(200);
      expect(res.body.data.items).toEqual([]); // orders have no owner link → customers get nothing (§51)
      expect((await unread(customerToken)).body.data).toEqual({ count: 0 });
    });

    it('users cannot forge notifications: POST /notifications does not exist (404)', async () => {
      const res = await request(app)
        .post('/api/v1/notifications')
        .set(auth(staffToken))
        .send({ title: 'forged', message: 'body-forged' });
      expect(res.status).toBe(404);
    });

    it('no realtime transport endpoints exist: /events 404, id-shaped paths coerce 400', async () => {
      // SSE/WS would live under new paths — they do not exist (polling only, §75).
      expect((await request(app).get('/api/v1/events').set(auth(staffToken))).status).toBe(404);
      // /:id catches anything here — non-numeric ids are VALIDATION_ERROR, never a stream.
      expect((await request(app).get('/api/v1/notifications/xyz').set(auth(staffToken))).status).toBe(400);
      expect((await request(app).get('/api/v1/notifications/stream').set(auth(staffToken))).status).toBe(400);
    });
  });

  describe('business flow → notifications (real events, no fake rows)', () => {
    it('order create / status change / payment each deliver +1 unread per event (audience = ADMIN+STAFF)', async () => {
      const baseStaff = await unreadCount(staffToken);
      const adminBefore = await unreadCount(adminToken);
      flowTotalBase = (await list(staffToken)).body.data.total as number;

      const created = await request(app)
        .post('/api/v1/orders')
        .set(auth(staffToken))
        .send({ tableNumber: T.ONE, items: [{ foodId: MENU.A, quantity: 2 }] });
      expect(created.status).toBe(200);
      orderOne = created.body.orderId as string;
      expect(await unreadCount(staffToken)).toBe(baseStaff + 1); // ORDER_CREATED

      const preparing = await request(app)
        .put(`/api/v1/orders/${orderOne}/status`)
        .set(auth(staffToken))
        .send({ status: 'PREPARING' });
      expect(preparing.status).toBe(200);
      expect(await unreadCount(staffToken)).toBe(baseStaff + 2); // ORDER_STATUS_CHANGED

      // Idempotent same-status resend: 200, but no event → no notification.
      const resend = await request(app)
        .put(`/api/v1/orders/${orderOne}/status`)
        .set(auth(staffToken))
        .send({ status: 'PREPARING' });
      expect(resend.status).toBe(200);
      expect(await unreadCount(staffToken)).toBe(baseStaff + 2);

      const pay = await request(app)
        .post(`/api/v1/orders/${orderOne}/pay`)
        .set(auth(staffToken))
        .send({ method: 'CASH' });
      expect(pay.status).toBe(200);
      // Payment is its own path: PAYMENT_SUCCESS only, no duplicate status event.
      expect(await unreadCount(staffToken)).toBe(baseStaff + 3);

      const baseTwo = await unreadCount(staffToken);
      const second = await request(app)
        .post('/api/v1/orders')
        .set(auth(staffToken))
        .send({ tableNumber: T.TWO, items: [{ foodId: MENU.B, quantity: 1 }] });
      expect(second.status).toBe(200);
      orderTwo = second.body.orderId as string;
      expect(await unreadCount(staffToken)).toBe(baseTwo + 1);

      const cancel = await request(app)
        .put(`/api/v1/orders/${orderTwo}/status`)
        .set(auth(staffToken))
        .send({ status: 'CANCELLED' });
      expect(cancel.status).toBe(200);
      expect(await unreadCount(staffToken)).toBe(baseTwo + 2);

      // ADMIN received its own copy of all 5 events (rows total = 5 × audience).
      expect(await unreadCount(adminToken)).toBe(adminBefore + 5);
      const totalNow = (await list(staffToken)).body.data.total as number;
      expect(totalNow).toBe(flowTotalBase + 5); // exactly: serial file, no other writers
    });

    it('list is the new-API envelope {data:{items,page,limit,total}}; rows are well-formed', async () => {
      const res = await list(staffToken);
      expect(res.status).toBe(200);
      expect(Object.keys(res.body).sort()).toEqual(['data', 'success']);
      expect(res.body.success).toBe(true);
      expect(Object.keys(res.body.data).sort()).toEqual(['items', 'limit', 'page', 'total']);
      expect(res.body.data.page).toBe(1);
      expect(res.body.data.limit).toBe(20);
      expect(res.body.data.total).toBe(flowTotalBase + 5); // 5 flow events, still all present
      expect(res.body.data.items.length).toBeGreaterThan(0);
      expect(res.body.data.items.length).toBeLessThanOrEqual(20);

      const items = (res.body.data as ListBody).items;
      for (const item of items) {
        expect(Object.keys(item).sort()).toEqual([
          'createdAt',
          'data',
          'eventId',
          'id',
          'message',
          'readAt',
          'title',
          'type',
        ]);
        expect(['ORDER_CREATED', 'ORDER_STATUS_CHANGED', 'PAYMENT_SUCCESS']).toContain(item.type);
        expect(item.title).toBeTruthy();
        expect(item.message).toBeTruthy();
        expect(item.eventId).toMatch(UUID_RE);
        expect(Number.isNaN(Date.parse(item.createdAt))).toBe(false); // ISO-8601
        // readAt: null (unread) or a valid timestamp (leftovers from earlier
        // suites may already be read — this run's rows are asserted below).
        expect(item.readAt === null || Number.isNaN(Date.parse(item.readAt)) === false).toBe(true);
      }

      // This run's 5 flow rows sit at the top of the feed and are all unread.
      const flowRows = items.filter((item) => [orderOne, orderTwo].includes(String(item.data?.orderId)));
      expect(flowRows).toHaveLength(5);
      for (const row of flowRows) expect(row.readAt).toBeNull();

      // Newest first: the last flow event (O2 CANCELLED) heads the feed.
      const first = (res.body.data as ListBody).items[0]!;
      expect(first.type).toBe('ORDER_STATUS_CHANGED');
      expect(first.data).toMatchObject({ orderId: orderTwo, to: 'CANCELLED' });
      expect(first.title).toContain(orderTwo); // templates: orderId lives in the title
      expect(first.message).toContain('Table 9862'); // and the table in the message
    });

    it('pagination: limit=1 pages walk distinct rows; bad coercion params are 400, unknown keys ignored', async () => {
      const p1 = await list(staffToken, '?page=1&limit=1');
      const p2 = await list(staffToken, '?page=2&limit=1');
      expect(p1.status).toBe(200);
      expect(p2.status).toBe(200);
      expect(p1.body.data.items).toHaveLength(1);
      expect(p1.body.data.limit).toBe(1);
      expect((p1.body.data as ListBody).items[0]!.id).not.toBe((p2.body.data as ListBody).items[0]!.id);
      expect(p1.body.data.total).toBe(p2.body.data.total);

      const junk = await list(staffToken, '?page=1&limit=5&sort=id;DROP%20TABLE%20%22Order%22&evil=x');
      expect(junk.status).toBe(200); // unknown keys parsed-then-ignored, never honored
      expect(junk.body.data.limit).toBe(5);

      const coerced = await list(staffToken, "?page=1%27%20OR%20%271%27%3D%271");
      expect(coerced.status).toBe(400); // not a number → VALIDATION_ERROR
      const outOfRange = await list(staffToken, '?limit=1000');
      expect(outOfRange.status).toBe(400);
    });
  });

  describe('ownership (§18 — no IDOR)', () => {
    it("one user's id is 404 for everyone else (missing and forbidden are indistinguishable)", async () => {
      const staffFirst = (await list(staffToken)).body.data.items[0] as ListBody['items'][0];
      const adminFirst = (await list(adminToken)).body.data.items[0] as ListBody['items'][0];
      expect(staffFirst.id).not.toBe(adminFirst.id); // global ids, per-user rows

      // staff → admin's row: every verb 404, and the row survives untouched.
      expect((await list(staffToken, `/${adminFirst.id}`)).status).toBe(404);
      expect((await request(app).patch(`/api/v1/notifications/${adminFirst.id}/read`).set(auth(staffToken))).status).toBe(404);
      expect((await request(app).delete(`/api/v1/notifications/${adminFirst.id}`).set(auth(staffToken))).status).toBe(404);

      // customer → any row: 404 on all verbs.
      expect((await list(customerToken, `/${staffFirst.id}`)).status).toBe(404);
      expect((await request(app).patch(`/api/v1/notifications/${staffFirst.id}/read`).set(auth(customerToken))).status).toBe(404);
      expect((await request(app).delete(`/api/v1/notifications/${staffFirst.id}`).set(auth(customerToken))).status).toBe(404);

      const owner = await list(adminToken, `/${adminFirst.id}`);
      expect(owner.status).toBe(200);
      expect(owner.body.data.id).toBe(adminFirst.id);

      const missing = await list(staffToken, '/99999999');
      expect(missing.status).toBe(404);
    });
  });

  describe('read state', () => {
    it('mark read is idempotent and isolated per user; unread-count shape is {count}', async () => {
      const staffBefore = await unreadCount(staffToken);
      const adminBefore = await unreadCount(adminToken);
      const first = (await list(staffToken)).body.data.items[0] as ListBody['items'][0];

      const read = await request(app).patch(`/api/v1/notifications/${first.id}/read`).set(auth(staffToken));
      expect(read.status).toBe(200);
      expect(read.body.data.readAt).not.toBeNull();
      expect(read.body.data.id).toBe(first.id);
      expect(await unreadCount(staffToken)).toBe(staffBefore - 1);

      // Second PATCH: same row, same readAt — no error, no double-decrement.
      const again = await request(app).patch(`/api/v1/notifications/${first.id}/read`).set(auth(staffToken));
      expect(again.status).toBe(200);
      expect(again.body.data.readAt).toBe(read.body.data.readAt);
      expect(await unreadCount(staffToken)).toBe(staffBefore - 1);

      // Another user's counter is untouched (own-scope only).
      expect(await unreadCount(adminToken)).toBe(adminBefore);
    });

    it('dispatcher delivery is idempotent: replaying the exact same event inserts nothing new', async () => {
      const event: DomainEvent<'restaurant.order.created'> = {
        eventId: randomUUID(),
        eventType: 'restaurant.order.created',
        occurredAt: new Date().toISOString(),
        payload: { orderId: SYNTH.CREATED, tableNumber: 9999, itemCount: 1 },
      };

      expect(await prisma.notification.count({ where: { eventId: event.eventId } })).toBe(0);
      await handleDomainEvent(event); // first delivery
      const afterFirst = await prisma.notification.count({ where: { eventId: event.eventId } });
      expect(afterFirst).toBe(audience); // one row per recipient

      await handleDomainEvent(event); // replay — UNIQUE(eventId,userId) skips every insert
      expect(await prisma.notification.count({ where: { eventId: event.eventId } })).toBe(afterFirst);
    });

    it('a failing subscriber can never break publish (§71) — business write still lands', async () => {
      const off = subscribe('restaurant.order.status_changed', () => {
        throw new Error('simulated subscriber failure');
      });
      try {
        const event = await publish('restaurant.order.status_changed', {
          orderId: SYNTH.ERR,
          tableNumber: 9999,
          from: 'PENDING',
          to: 'PREPARING',
        });
        expect(event.eventId).toMatch(UUID_RE);
        expect(new Date(event.occurredAt).toISOString()).toBe(event.occurredAt);
        // The dispatcher (registered first) still delivered despite the later throw.
        expect(await prisma.notification.count({ where: { eventId: event.eventId } })).toBe(audience);
      } finally {
        off();
      }
    });

    it('read-all clears the caller only (staff → 0, admin unchanged)', async () => {
      const adminBefore = await unreadCount(adminToken);
      const res = await request(app).post('/api/v1/notifications/read-all').set(auth(staffToken));
      expect(res.status).toBe(200);
      expect(res.body.data.updated).toBeGreaterThan(0); // flows + synthetics were unread
      expect(await unreadCount(staffToken)).toBe(0);
      expect(await unreadCount(adminToken)).toBe(adminBefore);
    });

    it('delete removes an own row (then 404); foreign ids never delete anything', async () => {
      // Put a fresh unread row in staff's feed via a real event.
      const event: DomainEvent<'restaurant.order.created'> = {
        eventId: randomUUID(),
        eventType: 'restaurant.order.created',
        occurredAt: new Date().toISOString(),
        payload: { orderId: SYNTH.RET, tableNumber: 9999, itemCount: 1 },
      };
      await handleDomainEvent(event);
      const own = (await list(staffToken)).body.data.items[0] as ListBody['items'][0];
      expect(own.eventId).toBe(event.eventId);

      const adminRow = (await list(adminToken)).body.data.items[0] as ListBody['items'][0];
      expect((await request(app).delete(`/api/v1/notifications/${adminRow.id}`).set(auth(staffToken))).status).toBe(404);

      const del = await request(app).delete(`/api/v1/notifications/${own.id}`).set(auth(staffToken));
      expect(del.status).toBe(200);
      expect(del.body.data).toEqual({ id: own.id });
      expect((await list(staffToken, `/${own.id}`)).status).toBe(404);
      expect((await request(app).delete(`/api/v1/notifications/${own.id}`).set(auth(staffToken))).status).toBe(404);
      // Admin's copy of the same event is unaffected (its own row).
      expect((await list(adminToken, `/${adminRow.id}`)).status).toBe(200);
    });
  });
});
