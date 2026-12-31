import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { pingDatabase, prisma } from '../src/config/database.js';

const ready = await pingDatabase(4000);
const describeDb = ready ? describe : describe.skip;

if (!ready) {
  console.warn('[tests] DATABASE_URL unreachable — category API tests SKIPPED');
}

const app = createApp();
const TEMP_ID = 9601;
let adminToken = '';

describeDb('categories API (requires a reachable DATABASE_URL)', () => {
  beforeAll(async () => {
    const login = await request(app).post('/api/v1/auth/login').send({ username: 'admin', password: 'admin123' });
    expect(login.status).toBe(200);
    adminToken = login.body.token;
  });

  afterAll(async () => {
    await prisma.menuItem.deleteMany({ where: { id: TEMP_ID } });
  });

  it('returns the envelope with distinct seeded category names', async () => {
    const res = await request(app).get('/api/v1/categories').set({ Authorization: `Bearer ${adminToken}` });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toContain('Main Course');
    expect(res.body.data).toContain('Starter');
    expect(res.body.data).toContain('Beverage');
    expect(res.body.data.every((c: unknown) => typeof c === 'string')).toBe(true);
    expect(new Set(res.body.data).size).toBe(res.body.data.length);
  });

  it('is sorted ascending and has no duplicates', async () => {
    const res = await request(app).get('/api/v1/categories').set({ Authorization: `Bearer ${adminToken}` });
    const names = res.body.data as string[];
    expect([...names].sort()).toEqual(names);
  });

  it('derives new categories from menu items (no Category table needed)', async () => {
    const created = await request(app)
      .post('/api/v1/menu')
      .set({ Authorization: `Bearer ${adminToken}` })
      .send({ id: TEMP_ID, name: 'P4 Temp Cat Item', category: 'ZZZ Temp Cat', price: 1 });
    expect(created.status).toBe(200);

    const res = await request(app).get('/api/v1/categories').set({ Authorization: `Bearer ${adminToken}` });
    expect(res.body.data).toContain('ZZZ Temp Cat');
  });

  it('requires authentication (401 anonymous)', async () => {
    const res = await request(app).get('/api/v1/categories');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });
});
