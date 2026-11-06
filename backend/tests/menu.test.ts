import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { pingDatabase, prisma } from '../src/config/database.js';

const ready = await pingDatabase(4000);
const describeDb = ready ? describe : describe.skip;

if (!ready) {
  console.warn('[tests] DATABASE_URL unreachable — menu API tests SKIPPED');
}

const app = createApp();

let adminToken = '';
let staffToken = '';
let customerToken = '';

async function tokenFor(username: string, password: string): Promise<string> {
  const res = await request(app).post('/api/v1/auth/login').send({ username, password });
  expect(res.status).toBe(200);
  return res.body.token as string;
}

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

/** Test fixtures use ids in the 9000+ range so seeds (101-107) stay untouched. */
const FIXTURE_IDS = { first: 9501, search: 9510, category: 9520, auto: 9530, delete: 9540, toggle: 9550 };

describeDb('menu API (requires a reachable DATABASE_URL)', () => {
  beforeAll(async () => {
    adminToken = await tokenFor('admin', 'admin123');
    staffToken = await tokenFor('staff', 'staff123');
    customerToken = await tokenFor('customer', 'customer123');
  });

  afterAll(async () => {
    await prisma.orderItem.deleteMany({ where: { foodItemId: { gte: 9500 } } });
    await prisma.menuItem.deleteMany({ where: { id: { gte: 9500 } } });
  });

  describe('GET /api/v1/menu (legacy: raw array)', () => {
    it('returns a raw array of items with price as a JSON number', async () => {
      const res = await request(app).get('/api/v1/menu').set(auth(adminToken));
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
      expect(res.body.length).toBeGreaterThanOrEqual(7);
      const biriyani = res.body.find((m: { id: number }) => m.id === 101);
      expect(biriyani).toMatchObject({ id: 101, name: 'Chicken Biriyani', category: 'Main Course', available: true });
      expect(typeof biriyani.price).toBe('number');
      expect(biriyani.price).toBe(180);
      expect(res.text).not.toContain('createdAt');
    });

    it('searches by name (case-insensitive contains)', async () => {
      const res = await request(app).get('/api/v1/menu?search=BIRIYANI').set(auth(adminToken));
      expect(res.status).toBe(200);
      expect(res.body).toHaveLength(1);
      expect(res.body[0].name).toBe('Chicken Biriyani');
    });

    it('filters by category (exact)', async () => {
      const res = await request(app).get('/api/v1/menu?category=Starter').set(auth(adminToken));
      expect(res.status).toBe(200);
      expect(res.body.length).toBeGreaterThanOrEqual(2);
      expect(res.body.every((m: { category: string }) => m.category === 'Starter')).toBe(true);
    });

    it('filters by availability', async () => {
      await request(app)
        .post('/api/v1/menu')
        .set(auth(adminToken))
        .send({ id: FIXTURE_IDS.toggle, name: 'P4 Hidden', category: 'Starter', price: 10, available: false });
      const res = await request(app).get('/api/v1/menu?available=false').set(auth(adminToken));
      expect(res.status).toBe(200);
      expect(res.body.some((m: { id: number }) => m.id === FIXTURE_IDS.toggle)).toBe(true);
      expect(res.body.every((m: { available: boolean }) => m.available === false)).toBe(true);
    });

    it('sorts by price descending', async () => {
      const res = await request(app).get('/api/v1/menu?sort=price&order=desc').set(auth(adminToken));
      expect(res.status).toBe(200);
      const prices = res.body.map((m: { price: number }) => m.price);
      expect([...prices].sort((a, b) => b - a)).toEqual(prices);
    });

    it('requires authentication (401 anonymous) but allows STAFF and CUSTOMER reads', async () => {
      expect((await request(app).get('/api/v1/menu')).status).toBe(401);
      expect((await request(app).get('/api/v1/menu').set(auth(staffToken))).status).toBe(200);
      expect((await request(app).get('/api/v1/menu').set(auth(customerToken))).status).toBe(200);
    });

    it('400 on an invalid available value', async () => {
      const res = await request(app).get('/api/v1/menu?available=maybe').set(auth(adminToken));
      expect(res.status).toBe(400);
    });
  });

  describe('GET /api/v1/menu/:id', () => {
    it('returns one item', async () => {
      const res = await request(app).get('/api/v1/menu/102').set(auth(adminToken));
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ id: 102, name: 'Fried Rice', price: 140 });
    });

    it('404 unknown id, 400 non-numeric id', async () => {
      expect((await request(app).get('/api/v1/menu/999999').set(auth(adminToken))).status).toBe(404);
      expect((await request(app).get('/api/v1/menu/abc').set(auth(adminToken))).status).toBe(400);
    });
  });

  describe('POST /api/v1/menu (ADMIN)', () => {
    it('creates with a client-supplied id — Java console parity, price stays a number', async () => {
      const res = await request(app)
        .post('/api/v1/menu')
        .set(auth(adminToken))
        .send({ id: FIXTURE_IDS.first, name: 'P4 Burger', category: 'Snacks', price: 99.5, available: true });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ id: FIXTURE_IDS.first, name: 'P4 Burger', category: 'Snacks', available: true });
      expect(typeof res.body.price).toBe('number');
      expect(res.body.price).toBe(99.5);

      const row = await prisma.menuItem.findUnique({ where: { id: FIXTURE_IDS.first } });
      expect(row).not.toBeNull();
      expect(Number(row!.price)).toBe(99.5);
    });

    it('advances the sequence past an explicit id (next auto-id is unique)', async () => {
      const res = await request(app)
        .post('/api/v1/menu')
        .set(auth(adminToken))
        .send({ name: 'P4 Auto', category: 'Snacks', price: 55 });
      expect(res.status).toBe(200);
      expect(typeof res.body.id).toBe('number');
      expect(res.body.id).toBeGreaterThan(FIXTURE_IDS.first);
    });

    it('409 on duplicate id ("Duplicate ID Detected")', async () => {
      const res = await request(app)
        .post('/api/v1/menu')
        .set(auth(adminToken))
        .send({ id: FIXTURE_IDS.first, name: 'Dup', category: 'Snacks', price: 10 });
      expect(res.status).toBe(409);
      expect(res.body.message).toBe('Duplicate ID Detected');
    });

    it('400 on negative price, empty name, missing price', async () => {
      const negative = await request(app)
        .post('/api/v1/menu')
        .set(auth(adminToken))
        .send({ name: 'Bad', category: 'Snacks', price: -5 });
      expect(negative.status).toBe(400);

      const emptyName = await request(app)
        .post('/api/v1/menu')
        .set(auth(adminToken))
        .send({ name: '   ', category: 'Snacks', price: 10 });
      expect(emptyName.status).toBe(400);

      const missingPrice = await request(app)
        .post('/api/v1/menu')
        .set(auth(adminToken))
        .send({ name: 'NoPrice', category: 'Snacks' });
      expect(missingPrice.status).toBe(400);
      expect(missingPrice.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('RBAC: 401 anonymous, 403 STAFF, 403 CUSTOMER', async () => {
      const payload = { name: 'RBAC', category: 'Snacks', price: 5 };
      expect((await request(app).post('/api/v1/menu').send(payload)).status).toBe(401);
      expect((await request(app).post('/api/v1/menu').set(auth(staffToken)).send(payload)).status).toBe(403);
      expect((await request(app).post('/api/v1/menu').set(auth(customerToken)).send(payload)).status).toBe(403);
    });
  });

  describe('PUT /api/v1/menu/:id (ADMIN, partial update)', () => {
    it('updates price and availability together', async () => {
      const res = await request(app)
        .put(`/api/v1/menu/${FIXTURE_IDS.first}`)
        .set(auth(adminToken))
        .send({ price: 120, available: false });
      expect(res.status).toBe(200);
      expect(res.body.price).toBe(120);
      expect(res.body.available).toBe(false);
      expect(res.body.name).toBe('P4 Burger');
    });

    it('400 for an empty body or negative price, 404 for unknown id', async () => {
      const empty = await request(app).put(`/api/v1/menu/${FIXTURE_IDS.first}`).set(auth(adminToken)).send({});
      expect(empty.status).toBe(400);

      const negative = await request(app)
        .put(`/api/v1/menu/${FIXTURE_IDS.first}`)
        .set(auth(adminToken))
        .send({ price: -1 });
      expect(negative.status).toBe(400);

      const missing = await request(app)
        .put('/api/v1/menu/999999')
        .set(auth(adminToken))
        .send({ price: 10 });
      expect(missing.status).toBe(404);
    });

    it('ignores a client-supplied id in the body (frontend sends it)', async () => {
      const res = await request(app)
        .put(`/api/v1/menu/${FIXTURE_IDS.first}`)
        .set(auth(adminToken))
        .send({ id: 1, name: 'P4 Burger Deluxe' });
      expect(res.status).toBe(200);
      expect(res.body.id).toBe(FIXTURE_IDS.first);
      expect(res.body.name).toBe('P4 Burger Deluxe');
    });

    it('RBAC: 403 STAFF, 403 CUSTOMER, 401 anonymous', async () => {
      expect((await request(app).put(`/api/v1/menu/${FIXTURE_IDS.first}`).send({ price: 1 })).status).toBe(401);
      expect(
        (await request(app).put(`/api/v1/menu/${FIXTURE_IDS.first}`).set(auth(staffToken)).send({ price: 1 })).status,
      ).toBe(403);
      expect(
        (await request(app).put(`/api/v1/menu/${FIXTURE_IDS.first}`).set(auth(customerToken)).send({ price: 1 })).status,
      ).toBe(403);
    });
  });

  describe('DELETE /api/v1/menu/:id (ADMIN, legacy {success:true})', () => {
    it('hard-deletes and returns the legacy shape; item is gone afterwards', async () => {
      const created = await request(app)
        .post('/api/v1/menu')
        .set(auth(adminToken))
        .send({ id: FIXTURE_IDS.delete, name: 'P4 Gone', category: 'Snacks', price: 5 });
      expect(created.status).toBe(200);

      const res = await request(app).delete(`/api/v1/menu/${FIXTURE_IDS.delete}`).set(auth(adminToken));
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ success: true });

      expect((await request(app).get(`/api/v1/menu/${FIXTURE_IDS.delete}`).set(auth(adminToken))).status).toBe(404);
    });

    it('404 when deleting twice', async () => {
      const res = await request(app).delete(`/api/v1/menu/${FIXTURE_IDS.delete}`).set(auth(adminToken));
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    });

    it('RBAC: 403 STAFF, 401 anonymous', async () => {
      expect((await request(app).delete(`/api/v1/menu/${FIXTURE_IDS.toggle}`).set(auth(staffToken))).status).toBe(403);
      expect((await request(app).delete(`/api/v1/menu/${FIXTURE_IDS.toggle}`)).status).toBe(401);
    });
  });
});
