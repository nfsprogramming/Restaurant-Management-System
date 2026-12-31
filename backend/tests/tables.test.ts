import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { pingDatabase, prisma } from '../src/config/database.js';
import { assertTableAvailable } from '../src/services/table.service.js';

const ready = await pingDatabase(4000);
const describeDb = ready ? describe : describe.skip;

if (!ready) {
  console.warn('[tests] DATABASE_URL unreachable — table API tests SKIPPED');
}

const app = createApp();
const FIXTURE = 9501; // test tables live in the 9000+ range — seeds (1-10) are never mutated

let adminToken = '';
let staffToken = '';
let customerToken = '';

async function tokenFor(username: string, password: string): Promise<string> {
  const res = await request(app).post('/api/v1/auth/login').send({ username, password });
  expect(res.status).toBe(200);
  return res.body.token as string;
}

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

describeDb('tables API (requires a reachable DATABASE_URL)', () => {
  beforeAll(async () => {
    adminToken = await tokenFor('admin', 'admin123');
    staffToken = await tokenFor('staff', 'staff123');
    customerToken = await tokenFor('customer', 'customer123');

    // Restore the seeded floor before the legacy assertions. Suites run
    // sequentially (vitest fileParallelism: false), but earlier suites claim
    // seed tables and leave residue, which made the seed-state and
    // `?status=AVAILABLE` counts depend on execution order instead of the API.
    await prisma.restaurantTable.updateMany({
      where: { tableNumber: { in: [1, 3, 5, 6, 7, 8, 9, 10] } },
      data: { status: 'AVAILABLE' },
    });
    await prisma.restaurantTable.updateMany({ where: { tableNumber: 2 }, data: { status: 'OCCUPIED' } });
    await prisma.restaurantTable.updateMany({ where: { tableNumber: 4 }, data: { status: 'RESERVED' } });
  });

  afterAll(async () => {
    await prisma.restaurantTable.deleteMany({ where: { tableNumber: { gte: 9000 } } });
  });

  describe('GET /api/v1/tables (legacy: raw array)', () => {
    it('returns a raw array of {tableNumber, capacity, status} sorted by number', async () => {
      const res = await request(app).get('/api/v1/tables').set(auth(adminToken));
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
      expect(res.body.length).toBeGreaterThanOrEqual(10);
      const numbers = res.body.map((t: { tableNumber: number }) => t.tableNumber);
      expect([...numbers].sort((a, b) => a - b)).toEqual(numbers);
      for (const row of res.body) {
        expect(Object.keys(row).sort()).toEqual(['capacity', 'status', 'tableNumber']);
      }
    });

    it('preserves the seeded states (doc 16 / api authoritative seed)', async () => {
      const res = await request(app).get('/api/v1/tables').set(auth(adminToken));
      const byNumber = new Map<number, { tableNumber: number; capacity: number; status: string }>(res.body.map((t: { tableNumber: number }) => [t.tableNumber, t]));
      expect(byNumber.get(1)).toEqual({ tableNumber: 1, capacity: 2, status: 'AVAILABLE' });
      expect(byNumber.get(2)).toEqual({ tableNumber: 2, capacity: 2, status: 'OCCUPIED' });
      expect(byNumber.get(4)).toEqual({ tableNumber: 4, capacity: 4, status: 'RESERVED' });
      expect(byNumber.get(7)).toEqual({ tableNumber: 7, capacity: 6, status: 'AVAILABLE' });
    });

    it('filters by status (?status=AVAILABLE = Java displayAvailableTables)', async () => {
      const res = await request(app).get('/api/v1/tables?status=AVAILABLE').set(auth(adminToken));
      expect(res.status).toBe(200);
      expect(res.body.length).toBeGreaterThanOrEqual(7);
      expect(res.body.every((t: { status: string }) => t.status === 'AVAILABLE')).toBe(true);
      expect(res.body.some((t: { tableNumber: number }) => t.tableNumber === 1)).toBe(true);
      expect(res.body.some((t: { tableNumber: number }) => t.tableNumber === 2)).toBe(false);
    });

    it('400 on an invalid status filter value', async () => {
      const res = await request(app).get('/api/v1/tables?status=DIRTY').set(auth(adminToken));
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('reads require authentication but allow every role (customer checkout lists tables)', async () => {
      expect((await request(app).get('/api/v1/tables')).status).toBe(401);
      expect((await request(app).get('/api/v1/tables').set(auth(customerToken))).status).toBe(200);
      expect((await request(app).get('/api/v1/tables').set(auth(staffToken))).status).toBe(200);
    });
  });

  describe('GET /api/v1/tables/:tableNumber', () => {
    it('returns one raw table', async () => {
      const res = await request(app).get('/api/v1/tables/1').set(auth(adminToken));
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ tableNumber: 1, capacity: 2, status: 'AVAILABLE' });
    });

    it('404 with the legacy message for an unknown number, 400 for a non-numeric one', async () => {
      const missing = await request(app).get('/api/v1/tables/9999').set(auth(adminToken));
      expect(missing.status).toBe(404);
      expect(missing.body.message).toBe('Table not found');
      expect(missing.body.error.code).toBe('NOT_FOUND');

      expect((await request(app).get('/api/v1/tables/abc').set(auth(adminToken))).status).toBe(400);
    });
  });

  describe('POST /api/v1/tables (ADMIN — Java console manageTables "Add Table")', () => {
    it('creates a table that always starts AVAILABLE (201, status input ignored)', async () => {
      const res = await request(app)
        .post('/api/v1/tables')
        .set(auth(adminToken))
        .send({ tableNumber: FIXTURE, capacity: 3, status: 'OCCUPIED' });
      expect(res.status).toBe(201);
      expect(res.body).toEqual({ tableNumber: FIXTURE, capacity: 3, status: 'AVAILABLE' });

      const row = await prisma.restaurantTable.findUnique({ where: { tableNumber: FIXTURE } });
      expect(row).toMatchObject({ capacity: 3, status: 'AVAILABLE' });
    });

    it('409 on duplicate table number (Java: "Duplicate ID Detected!")', async () => {
      const res = await request(app)
        .post('/api/v1/tables')
        .set(auth(adminToken))
        .send({ tableNumber: FIXTURE, capacity: 4 });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('CONFLICT');
      expect(res.body.message).toBe('Duplicate ID Detected!');
    });

    it('400 for invalid capacity (0, negative, fractional, non-numeric) and bad table numbers', async () => {
      const cases = [
        { tableNumber: 9502, capacity: 0 },
        { tableNumber: 9502, capacity: -4 },
        { tableNumber: 9502, capacity: 2.5 },
        { tableNumber: 9502, capacity: 'four' },
        { tableNumber: 9502 },
        { tableNumber: 0, capacity: 4 },
      ];
      for (const body of cases) {
        const res = await request(app).post('/api/v1/tables').set(auth(adminToken)).send(body);
        expect(res.status, `body=${JSON.stringify(body)}`).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
      }
    });

    it('RBAC: 401 anonymous, 403 STAFF, 403 CUSTOMER (create is admin-only)', async () => {
      const body = { tableNumber: 9503, capacity: 4 };
      expect((await request(app).post('/api/v1/tables').send(body)).status).toBe(401);
      expect((await request(app).post('/api/v1/tables').set(auth(staffToken)).send(body)).status).toBe(403);
      expect((await request(app).post('/api/v1/tables').set(auth(customerToken)).send(body)).status).toBe(403);
    });
  });

  describe('PUT /api/v1/tables/:tableNumber/status (ADMIN + STAFF)', () => {
    it('changes the status and returns the raw updated table', async () => {
      const res = await request(app)
        .put(`/api/v1/tables/${FIXTURE}/status`)
        .set(auth(adminToken))
        .send({ status: 'RESERVED' });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ tableNumber: FIXTURE, capacity: 3, status: 'RESERVED' });

      const row = await prisma.restaurantTable.findUnique({ where: { tableNumber: FIXTURE } });
      expect(row?.status).toBe('RESERVED');
    });

    it('allows any→any transitions (Java has no transition rules) and STAFF callers', async () => {
      const occ = await request(app)
        .put(`/api/v1/tables/${FIXTURE}/status`)
        .set(auth(staffToken))
        .send({ status: 'OCCUPIED' });
      expect(occ.status).toBe(200);
      expect(occ.body.status).toBe('OCCUPIED');

      const res = await request(app)
        .put(`/api/v1/tables/${FIXTURE}/status`)
        .set(auth(staffToken))
        .send({ status: 'RESERVED' }); // OCCUPIED → RESERVED directly, no lifecycle gate
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('RESERVED');
    });

    it('400 on a status outside the enum (api/ skipped this — Node validates like Java console)', async () => {
      const res = await request(app)
        .put(`/api/v1/tables/${FIXTURE}/status`)
        .set(auth(adminToken))
        .send({ status: 'DIRTY' });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');

      const empty = await request(app).put(`/api/v1/tables/${FIXTURE}/status`).set(auth(adminToken)).send({});
      expect(empty.status).toBe(400);
    });

    it('404 with legacy message for unknown table, 400 for non-numeric number', async () => {
      const missing = await request(app)
        .put('/api/v1/tables/9999/status')
        .set(auth(adminToken))
        .send({ status: 'AVAILABLE' });
      expect(missing.status).toBe(404);
      expect(missing.body.message).toBe('Table not found');

      expect(
        (await request(app).put('/api/v1/tables/abc/status').set(auth(adminToken)).send({ status: 'AVAILABLE' }))
          .status,
      ).toBe(400);
    });

    it('mass assignment: extra fields (capacity, tableNumber) are stripped, not applied', async () => {
      const res = await request(app)
        .put(`/api/v1/tables/${FIXTURE}/status`)
        .set(auth(adminToken))
        .send({ status: 'AVAILABLE', capacity: 999, tableNumber: 1 });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ tableNumber: FIXTURE, capacity: 3, status: 'AVAILABLE' });
    });

    it('RBAC: 401 anonymous, 403 CUSTOMER', async () => {
      expect(
        (await request(app).put(`/api/v1/tables/${FIXTURE}/status`).send({ status: 'AVAILABLE' })).status,
      ).toBe(401);
      expect(
        (await request(app)
          .put(`/api/v1/tables/${FIXTURE}/status`)
          .set(auth(customerToken))
          .send({ status: 'AVAILABLE' })).status,
      ).toBe(403);
    });
  });

  describe('DELETE /api/v1/tables/:tableNumber — NOT IMPLEMENTED (Java has no delete)', () => {
    it('no route exists → 404, table remains intact', async () => {
      const res = await request(app).delete(`/api/v1/tables/${FIXTURE}`).set(auth(adminToken));
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
      expect(await prisma.restaurantTable.findUnique({ where: { tableNumber: FIXTURE } })).not.toBeNull();
    });
  });

  describe('assertTableAvailable (Java createOrder rule — Phase 6 assignment integration)', () => {
    it('resolves for an AVAILABLE table', async () => {
      await expect(assertTableAvailable(1)).resolves.toBeUndefined();
    });

    it('rejects OCCUPIED and RESERVED tables with the exact Java message', async () => {
      await expect(assertTableAvailable(2)).rejects.toMatchObject({
        statusCode: 409,
        code: 'TABLE_UNAVAILABLE',
        message: 'Invalid or unavailable table.',
      });
      await expect(assertTableAvailable(4)).rejects.toMatchObject({ code: 'TABLE_UNAVAILABLE' });
    });

    it('rejects a missing table with the same message (Java: null or unavailable → one message)', async () => {
      await expect(assertTableAvailable(99999)).rejects.toMatchObject({
        code: 'TABLE_UNAVAILABLE',
        message: 'Invalid or unavailable table.',
      });
    });
  });
});
