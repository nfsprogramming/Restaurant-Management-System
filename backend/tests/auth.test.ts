import express from 'express';
import { decodeJwt, jwtVerify, SignJWT } from 'jose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { env } from '../src/config/env.js';
import { pingDatabase } from '../src/config/database.js';
import { authenticate } from '../src/middleware/authenticate.js';
import { authorize } from '../src/middleware/authorize.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { createApp } from '../src/app.js';

const ready = await pingDatabase(4000);
const describeDb = ready ? describe : describe.skip;

if (!ready) {
  console.warn('[tests] DATABASE_URL unreachable — authentication tests SKIPPED');
}

const app = createApp();
const jwtSecret = new TextEncoder().encode(env.JWT_SECRET);

async function loginAs(username: string, password: string) {
  return request(app).post('/api/v1/auth/login').send({ username, password });
}

describeDb('authentication (requires a reachable DATABASE_URL)', () => {
  describe('POST /api/v1/auth/login', () => {
    it('accepts valid admin credentials and returns {success, user, token}', async () => {
      const res = await loginAs('admin', 'admin123');
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.user).toEqual({ id: 1, username: 'admin', role: 'ADMIN' });
      expect(typeof res.body.token).toBe('string');
      expect(res.body.token.split('.')).toHaveLength(3);
    });

    it('never returns the password or the literal password value', async () => {
      const res = await loginAs('admin', 'admin123');
      expect(res.body.user).not.toHaveProperty('password');
      expect(res.text).not.toContain('admin123');
      expect(res.text).not.toContain('password');
    });

    it('rejects a wrong password with a generic 401', async () => {
      const res = await loginAs('admin', 'wrong-password');
      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
      expect(res.body.message).toBe('Invalid credentials');
      expect(res.text).not.toContain('wrong-password');
    });

    it('rejects an unknown user with the IDENTICAL message (no user enumeration)', async () => {
      const wrongPassword = await loginAs('admin', 'nope');
      const unknownUser = await loginAs('ghost-user', 'nope');
      expect(unknownUser.status).toBe(401);
      expect(wrongPassword.status).toBe(401);
      expect(unknownUser.body.message).toBe(wrongPassword.body.message);
      expect(unknownUser.body.error.code).toBe(wrongPassword.body.error.code);
    });

    it('rejects SQL-injection style usernames without matching anyone', async () => {
      const res = await loginAs("' OR 1=1 --", "' OR 1=1 --");
      expect(res.status).toBe(401);
      expect(res.body.message).toBe('Invalid credentials');
    });

    it('ignores a client-supplied role — token role comes from the database', async () => {
      const res = await request(app)
        .post('/api/v1/auth/login')
        .send({ username: 'customer', password: 'customer123', role: 'ADMIN' });
      expect(res.status).toBe(200);
      const claims = decodeJwt(res.body.token);
      expect(claims.role).toBe('CUSTOMER');
      expect(res.body.user.role).toBe('CUSTOMER');
    });

    it('rejects a malformed request body with 400', async () => {
      const res = await request(app).post('/api/v1/auth/login').send({ username: 'admin' });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('issues verifiable HS256 tokens with sub/role/exp claims and no password', async () => {
      const login = await loginAs('staff', 'staff123');
      const { payload } = await jwtVerify(login.body.token, jwtSecret, { algorithms: ['HS256'] });
      expect(payload.sub).toBe('2');
      expect(payload.role).toBe('STAFF');
      expect(payload.username).toBe('staff');
      expect(typeof payload.exp).toBe('number');
      expect(JSON.stringify(payload)).not.toContain('password');
    });
  });

  describe('GET /api/v1/auth/me', () => {
    it('401 without a token', async () => {
      const res = await request(app).get('/api/v1/auth/me');
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });

    it('401 with a garbage token', async () => {
      const res = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', 'Bearer not.a.jwt');
      expect(res.status).toBe(401);
    });

    it('401 with a tampered signature', async () => {
      const login = await loginAs('admin', 'admin123');
      const token: string = login.body.token;
      const parts = token.split('.');
      const header = parts[0]!;
      const payload = parts[1]!;
      const signature = parts[2]!;
      const idx = Math.floor(signature.length / 2);
      const swapped = signature[idx] === 'A' ? 'B' : 'A';
      const tamperedSig = signature.slice(0, idx) + swapped + signature.slice(idx + 1);
      const res = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${header}.${payload}.${tamperedSig}`);
      expect(res.status).toBe(401);
    });

    it('401 with a tampered payload (claims modified after signing)', async () => {
      const login = await loginAs('customer', 'customer123');
      const token: string = login.body.token;
      const parts = token.split('.');
      const header = parts[0]!;
      const signature = parts[2]!;
      const forgedPayload = Buffer.from(
        JSON.stringify({ sub: '1', username: 'customer', role: 'ADMIN' }),
      ).toString('base64url');
      const res = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${header}.${forgedPayload}.${signature}`);
      expect(res.status).toBe(401);
    });

    it('401 with a token signed by the WRONG secret (forged role claim)', async () => {
      const forged = await new SignJWT({ username: 'attacker', role: 'ADMIN' })
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject('999')
        .setIssuedAt()
        .setExpirationTime('1h')
        .sign(new TextEncoder().encode('a-completely-different-32-char-secret-key!'));
      const res = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${forged}`);
      expect(res.status).toBe(401);
    });

    it('401 with an expired token (Session expired)', async () => {
      const expired = await new SignJWT({ username: 'admin', role: 'ADMIN' })
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject('1')
        .setIssuedAt(Math.floor(Date.now() / 1000) - 7200)
        .setExpirationTime(Math.floor(Date.now() / 1000) - 3600)
        .sign(jwtSecret);
      const res = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${expired}`);
      expect(res.status).toBe(401);
      expect(res.body.message).toBe('Session expired');
    });

    it('401 when the token subject no longer exists in the database', async () => {
      const ghost = await new SignJWT({ username: 'deleted', role: 'ADMIN' })
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject('999999')
        .setIssuedAt()
        .setExpirationTime('1h')
        .sign(jwtSecret);
      const res = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${ghost}`);
      expect(res.status).toBe(401);
    });

    it('200 with safe user data for a valid token', async () => {
      const login = await loginAs('admin', 'admin123');
      const res = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${login.body.token}`);
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({ id: 1, username: 'admin', role: 'ADMIN' });
      expect(res.text).not.toContain('password');
    });
  });

  describe('POST /api/v1/auth/logout', () => {
    it('200 with a valid token (stateless — client discards the token)', async () => {
      const login = await loginAs('admin', 'admin123');
      const res = await request(app)
        .post('/api/v1/auth/logout')
        .set('Authorization', `Bearer ${login.body.token}`);
      expect(res.status).toBe(200);
      expect(res.body.message).toBe('Logged out');
    });

    it('401 without a token', async () => {
      const res = await request(app).post('/api/v1/auth/logout');
      expect(res.status).toBe(401);
    });
  });
});

describeDb('RBAC authorize() (requires a reachable DATABASE_URL)', () => {
  const rbacApp = express();
  rbacApp.use(express.json());
  rbacApp.get('/admin-only', authenticate, authorize('ADMIN'), (_req, res) => {
    res.json({ ok: true });
  });
  rbacApp.get('/staff-or-admin', authenticate, authorize('ADMIN', 'STAFF'), (_req, res) => {
    res.json({ ok: true });
  });
  rbacApp.use(errorHandler);

  async function tokenFor(username: string, password: string): Promise<string> {
    const res = await loginAs(username, password);
    expect(res.status).toBe(200);
    return res.body.token as string;
  }

  it('anonymous → 401', async () => {
    const res = await request(rbacApp).get('/admin-only');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('CUSTOMER on an ADMIN route → 403', async () => {
    const token = await tokenFor('customer', 'customer123');
    const res = await request(rbacApp)
      .get('/admin-only')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('STAFF on an ADMIN route → 403', async () => {
    const token = await tokenFor('staff', 'staff123');
    const res = await request(rbacApp)
      .get('/admin-only')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
  });

  it('ADMIN on an ADMIN route → allowed', async () => {
    const token = await tokenFor('admin', 'admin123');
    const res = await request(rbacApp)
      .get('/admin-only')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
  });

  it('STAFF on a STAFF-or-ADMIN route → allowed', async () => {
    const token = await tokenFor('staff', 'staff123');
    const res = await request(rbacApp)
      .get('/staff-or-admin')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
  });

  it('CUSTOMER on a STAFF-or-ADMIN route → 403', async () => {
    const token = await tokenFor('customer', 'customer123');
    const res = await request(rbacApp)
      .get('/staff-or-admin')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
  });
});
