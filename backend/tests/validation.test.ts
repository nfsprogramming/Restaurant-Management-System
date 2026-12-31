import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { validate } from '../src/middleware/validate.js';
import { loginSchema } from '../src/validators/auth.validators.js';

const app = express();
app.use(express.json());
app.post('/login-test', validate({ body: loginSchema }), (req, res) => {
  res.json({ ok: true, body: req.body });
});
app.use(errorHandler);

describe('login validation (Zod)', () => {
  it('accepts valid credentials and trims username (Java parity)', async () => {
    const res = await request(app)
      .post('/login-test')
      .send({ username: '  admin  ', password: 'admin123' });
    expect(res.status).toBe(200);
    expect(res.body.body.username).toBe('admin');
    expect(res.body.body.password).toBe('admin123');
  });

  it('rejects a missing password with 400 VALIDATION_ERROR + field details', async () => {
    const res = await request(app).post('/login-test').send({ username: 'admin' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.details).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: 'body.password' })]),
    );
  });

  it('rejects an empty body entirely (missing credentials)', async () => {
    const res = await request(app).post('/login-test').send({});
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects a non-string username', async () => {
    const res = await request(app)
      .post('/login-test')
      .send({ username: 12345, password: 'x' });
    expect(res.status).toBe(400);
    expect(res.body.details?.some((d: { path: string }) => d.path === 'body.username')).toBe(true);
  });

  it('rejects an empty username after trimming', async () => {
    const res = await request(app).post('/login-test').send({ username: '   ', password: 'x' });
    expect(res.status).toBe(400);
  });

  it('rejects passwords longer than the 72-character bcrypt limit', async () => {
    const res = await request(app)
      .post('/login-test')
      .send({ username: 'admin', password: 'a'.repeat(73) });
    expect(res.status).toBe(400);
  });

  it('strips unknown fields such as a client-supplied role (privilege escalation attempt)', async () => {
    const res = await request(app)
      .post('/login-test')
      .send({ username: 'customer', password: 'customer123', role: 'ADMIN', isAdmin: true });
    expect(res.status).toBe(200);
    expect(res.body.body.role).toBeUndefined();
    expect(res.body.body.isAdmin).toBeUndefined();
  });
});
