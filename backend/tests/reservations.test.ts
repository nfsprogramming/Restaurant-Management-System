import request from 'supertest';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { prisma } from '../src/config/database.js';

const app = createApp();
const TABLE = 9700;
const at = new Date(Date.now() + 5 * 86_400_000).toISOString();
async function login(username: string, password: string) {
  const res = await request(app).post('/api/v1/auth/login').send({ username, password });
  return { Authorization: `Bearer ${res.body.token as string}` };
}

describe('reservations', () => {
  let c: { Authorization: string };
  let s: { Authorization: string };
  const book = (guests = 2, who = c) =>
    request(app).post('/api/v1/reservations').set(who).send({ tableNumber: TABLE, guestName: 'Test', guests, startsAt: at });

  beforeAll(async () => {
    await prisma.reservation.deleteMany({ where: { tableNumber: TABLE } });
    await prisma.restaurantTable.upsert({ where: { tableNumber: TABLE }, update: {}, create: { tableNumber: TABLE, capacity: 2 } });
    c = await login('customer', 'customer123');
    s = await login('staff', 'staff123');
  });
  afterAll(async () => {
    await prisma.reservation.deleteMany({ where: { tableNumber: TABLE } });
    await prisma.restaurantTable.delete({ where: { tableNumber: TABLE } });
  });

  it('enforces capacity', async () => {
    expect((await book(3)).status).toBe(409);
  });

  it('lets only one of two simultaneous bookings win, then frees on cancel', async () => {
    const results = await Promise.all([book(), book(2, s)]);
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    const id = results.find((r) => r.status === 201)!.body.id as number;
    const open = await request(app).get('/api/v1/reservations/availability').query({ startsAt: at }).set(c);
    expect(open.body.find((t: { tableNumber: number }) => t.tableNumber === TABLE).status).toBe('RESERVED');
    expect((await request(app).delete(`/api/v1/reservations/${id}`).set(s)).status).toBe(200);
    expect((await book()).status).toBe(201);
  });

  it('logout ends the session', async () => {
    const token = await login('staff', 'staff123');
    await request(app).post('/api/v1/auth/logout').set(token);
    expect((await request(app).get('/api/v1/auth/me').set(token)).status).toBe(401);
  });
});
