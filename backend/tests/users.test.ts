import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { pingDatabase, prisma } from '../src/config/database.js';
import { comparePassword } from '../src/utils/password.js';

const ready = await pingDatabase(4000);
const describeDb = ready ? describe : describe.skip;

if (!ready) {
  console.warn('[tests] DATABASE_URL unreachable — user API tests SKIPPED');
}

const app = createApp();
const PREFIX = 'p4u';

let adminToken = '';
let staffToken = '';

async function tokenFor(username: string, password: string): Promise<string> {
  const res = await request(app).post('/api/v1/auth/login').send({ username, password });
  expect(res.status).toBe(200);
  return res.body.token as string;
}

const adminAuth = () => ({ Authorization: `Bearer ${adminToken}` });
const staffAuth = () => ({ Authorization: `Bearer ${staffToken}` });

describeDb('users API (requires a reachable DATABASE_URL)', () => {
  beforeAll(async () => {
    adminToken = await tokenFor('admin', 'admin123');
    staffToken = await tokenFor('staff', 'staff123');
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { username: { startsWith: PREFIX } } });
  });

  describe('GET /api/v1/users', () => {
    it('returns the envelope {items,page,limit,total} with safe users only', async () => {
      const res = await request(app).get('/api/v1/users').set(adminAuth());
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(Array.isArray(res.body.data.items)).toBe(true);
      expect(res.body.data.page).toBe(1);
      expect(res.body.data.limit).toBe(20);
      expect(res.body.data.total).toBeGreaterThanOrEqual(3);
      expect(res.text).not.toContain('password');
      for (const item of res.body.data.items) {
        expect(Object.keys(item).sort()).toEqual(['id', 'role', 'username']);
      }
    });

    it('paginates with page/limit', async () => {
      const res = await request(app).get('/api/v1/users?page=1&limit=2').set(adminAuth());
      expect(res.status).toBe(200);
      expect(res.body.data.items).toHaveLength(2);
      expect(res.body.data.limit).toBe(2);
    });

    it('filters by search (case-insensitive username contains)', async () => {
      const res = await request(app).get('/api/v1/users?search=ADMIN').set(adminAuth());
      expect(res.status).toBe(200);
      expect(res.body.data.items.length).toBeGreaterThanOrEqual(1);
      expect(res.body.data.items.some((u: { username: string }) => u.username === 'admin')).toBe(true);
    });

    it('filters by role (staff listing = ?role=STAFF)', async () => {
      const res = await request(app).get('/api/v1/users?role=STAFF').set(adminAuth());
      expect(res.status).toBe(200);
      expect(res.body.data.items.length).toBeGreaterThanOrEqual(1);
      expect(res.body.data.items.every((u: { role: string }) => u.role === 'STAFF')).toBe(true);
    });

    it('sorts by username ascending', async () => {
      const res = await request(app).get('/api/v1/users?sort=username&order=asc&limit=50').set(adminAuth());
      expect(res.status).toBe(200);
      const names = res.body.data.items.map((u: { username: string }) => u.username);
      expect([...names].sort()).toEqual(names);
    });

    it('rejects an invalid role filter with 400', async () => {
      const res = await request(app).get('/api/v1/users?role=BOSS').set(adminAuth());
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('RBAC: anonymous 401, STAFF 403, CUSTOMER 403', async () => {
      const customerToken = await tokenFor('customer', 'customer123');
      expect((await request(app).get('/api/v1/users')).status).toBe(401);
      expect((await request(app).get('/api/v1/users').set(staffAuth())).status).toBe(403);
      expect(
        (await request(app).get('/api/v1/users').set({ Authorization: `Bearer ${customerToken}` })).status,
      ).toBe(403);
    });
  });

  describe('GET /api/v1/users/:id', () => {
    it('returns the safe user for an existing id', async () => {
      const res = await request(app).get('/api/v1/users/1').set(adminAuth());
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({ id: 1, username: 'admin', role: 'ADMIN' });
      expect(res.text).not.toContain('password');
    });

    it('404 for an unknown id', async () => {
      const res = await request(app).get('/api/v1/users/999999').set(adminAuth());
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    });

    it('400 for a non-numeric id', async () => {
      const res = await request(app).get('/api/v1/users/abc').set(adminAuth());
      expect(res.status).toBe(400);
    });
  });

  describe('POST /api/v1/users', () => {
    it('creates a user (201), hashes the password, never echoes it', async () => {
      const res = await request(app)
        .post('/api/v1/users')
        .set(adminAuth())
        .send({ username: 'p4u-new1', password: 'Str0ngPass!', role: 'STAFF' });
      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.username).toBe('p4u-new1');
      expect(res.body.data.role).toBe('STAFF');
      expect(res.body.data).not.toHaveProperty('password');
      expect(res.text).not.toContain('Str0ngPass!');

      const row = await prisma.user.findUnique({ where: { username: 'p4u-new1' } });
      expect(row?.password).toMatch(/^\$2[aby]\$/);
      expect(await comparePassword('Str0ngPass!', row!.password)).toBe(true);

      const login = await request(app)
        .post('/api/v1/auth/login')
        .send({ username: 'p4u-new1', password: 'Str0ngPass!' });
      expect(login.status).toBe(200);
      expect(login.body.user.role).toBe('STAFF');
    });

    it('409 on duplicate username (native unique constraint)', async () => {
      const res = await request(app)
        .post('/api/v1/users')
        .set(adminAuth())
        .send({ username: 'p4u-new1', password: 'AnotherPass1', role: 'CUSTOMER' });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('CONFLICT');
      expect(res.body.message).toBe('Username already exists');
    });

    it('400 on weak password (min 8)', async () => {
      const res = await request(app)
        .post('/api/v1/users')
        .set(adminAuth())
        .send({ username: 'p4u-weak', password: 'short', role: 'STAFF' });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('400 on invalid role and on malformed username', async () => {
      const badRole = await request(app)
        .post('/api/v1/users')
        .set(adminAuth())
        .send({ username: 'p4u-role', password: 'ValidPass1', role: 'BOSS' });
      expect(badRole.status).toBe(400);

      const badName = await request(app)
        .post('/api/v1/users')
        .set(adminAuth())
        .send({ username: 'bad user!', password: 'ValidPass1', role: 'STAFF' });
      expect(badName.status).toBe(400);
    });

    it('401 anonymous, 403 STAFF', async () => {
      const anon = await request(app)
        .post('/api/v1/users')
        .send({ username: 'p4u-anon', password: 'ValidPass1', role: 'STAFF' });
      expect(anon.status).toBe(401);

      const staff = await request(app)
        .post('/api/v1/users')
        .set(staffAuth())
        .send({ username: 'p4u-staff', password: 'ValidPass1', role: 'STAFF' });
      expect(staff.status).toBe(403);
    });
  });

  describe('PATCH /api/v1/users/:id', () => {
    it('changes a role', async () => {
      const created = await request(app)
        .post('/api/v1/users')
        .set(adminAuth())
        .send({ username: 'p4u-fix1', password: 'FirstPass1', role: 'CUSTOMER' });
      expect(created.status).toBe(201);
      const id = created.body.data.id as number;

      const res = await request(app)
        .patch(`/api/v1/users/${id}`)
        .set(adminAuth())
        .send({ role: 'STAFF' });
      expect(res.status).toBe(200);
      expect(res.body.data.role).toBe('STAFF');
      expect(res.body.data.username).toBe('p4u-fix1');
    });

    it('resets a password (old stops working, new works)', async () => {
      const created = await request(app)
        .post('/api/v1/users')
        .set(adminAuth())
        .send({ username: 'p4u-fix2', password: 'FirstPass1', role: 'CUSTOMER' });
      const id = created.body.data.id as number;

      const patch = await request(app)
        .patch(`/api/v1/users/${id}`)
        .set(adminAuth())
        .send({ password: 'SecondPass2' });
      expect(patch.status).toBe(200);
      expect(patch.text).not.toContain('SecondPass2');

      const oldLogin = await request(app)
        .post('/api/v1/auth/login')
        .send({ username: 'p4u-fix2', password: 'FirstPass1' });
      expect(oldLogin.status).toBe(401);

      const newLogin = await request(app)
        .post('/api/v1/auth/login')
        .send({ username: 'p4u-fix2', password: 'SecondPass2' });
      expect(newLogin.status).toBe(200);
    });

    it('403 when an admin tries to change their own role (no self-demotion)', async () => {
      const res = await request(app).patch('/api/v1/users/1').set(adminAuth()).send({ role: 'STAFF' });
      expect(res.status).toBe(403);
      expect(res.body.message).toContain('your own role');
    });

    it('400 for an empty patch, 404 for an unknown id', async () => {
      const empty = await request(app).patch('/api/v1/users/2').set(adminAuth()).send({});
      expect(empty.status).toBe(400);

      const missing = await request(app)
        .patch('/api/v1/users/999999')
        .set(adminAuth())
        .send({ role: 'STAFF' });
      expect(missing.status).toBe(404);
    });

    it('403 for STAFF callers', async () => {
      const res = await request(app).patch('/api/v1/users/4').set(staffAuth()).send({ role: 'STAFF' });
      expect(res.status).toBe(403);
    });
  });
});
