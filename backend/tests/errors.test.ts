import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { AppError, ForbiddenError, UnauthorizedError } from '../src/errors/AppError.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { notFound } from '../src/middleware/notFound.js';

const app = express();
app.use(express.json());

app.get('/boom', () => {
  throw new Error('internal detail: connection string with password');
});
app.get('/forbidden', () => {
  throw new ForbiddenError();
});
app.get('/unauthorized', () => {
  throw new UnauthorizedError('Invalid credentials');
});
app.get('/app-error', () => {
  throw new AppError(418, 'TEAPOT', 'I am a teapot');
});
app.get('/prisma-unique', () => {
  throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
});
app.get('/prisma-fk', () => {
  throw Object.assign(new Error('Foreign key constraint failed'), { code: 'P2003' });
});
app.get('/prisma-not-found', () => {
  throw Object.assign(new Error('Record to update not found'), { code: 'P2025' });
});
app.post('/echo', (req, res) => {
  res.json({ received: req.body });
});
app.use(notFound);
app.use(errorHandler);

describe('error handler contract', () => {
  it('maps unexpected errors to a generic 500 without leaking internals', async () => {
    const res = await request(app).get('/boom');
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL_SERVER_ERROR');
    expect(res.body.message).toBe('Internal server error');
    expect(res.text).not.toContain('connection string');
    expect(res.body.stack).toBeUndefined();
  });

  it('maps ForbiddenError to 403 FORBIDDEN', async () => {
    const res = await request(app).get('/forbidden');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('maps UnauthorizedError to 401 UNAUTHORIZED', async () => {
    const res = await request(app).get('/unauthorized');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
    expect(res.body.message).toBe('Invalid credentials');
  });

  it('maps generic AppError with its own status/code', async () => {
    const res = await request(app).get('/app-error');
    expect(res.status).toBe(418);
    expect(res.body.error.code).toBe('TEAPOT');
  });

  it('maps malformed JSON to 400 INVALID_JSON', async () => {
    const res = await request(app)
      .post('/echo')
      .set('Content-Type', 'application/json')
      .send('{ this is not json');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });

  it('maps Prisma P2002 (unique) to 409 CONFLICT', async () => {
    const res = await request(app).get('/prisma-unique');
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFLICT');
  });

  it('maps Prisma P2003 (foreign key) to 409 CONFLICT — dependency rule', async () => {
    const res = await request(app).get('/prisma-fk');
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFLICT');
  });

  it('maps Prisma P2025 (record not found) to 404 NOT_FOUND', async () => {
    const res = await request(app).get('/prisma-not-found');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('error envelope always carries a top-level message for the frontend client', async () => {
    const res = await request(app).get('/forbidden');
    expect(typeof res.body.message).toBe('string');
    expect(res.body.success).toBe(false);
    expect(res.body.error.message).toBe(res.body.message);
  });
});
