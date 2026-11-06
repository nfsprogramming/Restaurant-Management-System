import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { createRateLimiter } from '../src/middleware/rateLimit.js';

function buildApp(limit: number) {
  const app = express();
  app.use(express.json());
  app.post('/limited', createRateLimiter({ windowMs: 60_000, limit }), (_req, res) => {
    res.json({ ok: true });
  });
  app.use(errorHandler);
  return app;
}

describe('login rate limiting (createRateLimiter)', () => {
  it('allows requests under the limit and blocks the next one with 429', async () => {
    const app = buildApp(3);
    const results = [];
    for (let i = 0; i < 4; i += 1) {
      results.push(await request(app).post('/limited').send({}));
    }
    expect(results.slice(0, 3).map((r) => r.status)).toEqual([200, 200, 200]);
    expect(results[3]?.status).toBe(429);
    expect(results[3]?.body.error.code).toBe('RATE_LIMITED');
    expect(results[3]?.body.success).toBe(false);
  });

  it('emits standard RateLimit headers', async () => {
    const app = buildApp(5);
    const res = await request(app).post('/limited').send({});
    const headerNames = Object.keys(res.headers).filter((name) =>
      name.toLowerCase().startsWith('ratelimit'),
    );
    expect(headerNames.length).toBeGreaterThan(0);
  });
});
