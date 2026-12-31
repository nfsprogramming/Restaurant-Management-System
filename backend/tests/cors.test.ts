import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import {
  assertValidCorsOrigin,
  createCorsOptions,
  isCanonicalOrigin,
  parseAllowedOrigins,
} from '../src/config/cors.js';

const app = createApp();

// tests/setup.ts pins CORS_ORIGIN to a localhost origin for the whole suite
// (backend-node/.env lists http://localhost:5199 as well).
const ALLOWED_ORIGIN = 'http://localhost:5199';
const REJECTED_ORIGIN = 'https://evil.example.com';

describe('CORS config parsing', () => {
  it('splits and trims a comma-separated origin list', () => {
    expect(parseAllowedOrigins(' http://a.test , http://b.test ,')).toEqual([
      'http://a.test',
      'http://b.test',
    ]);
  });

  it('recognises bare origins only', () => {
    expect(isCanonicalOrigin('https://app.example.com')).toBe(true);
    expect(isCanonicalOrigin('https://app.example.com/')).toBe(false);
    expect(isCanonicalOrigin('https://app.example.com/path')).toBe(false);
    expect(isCanonicalOrigin('not-a-url')).toBe(false);
    expect(isCanonicalOrigin('*')).toBe(false);
  });

  it('rejects an empty production list and accepts an explicit one', () => {
    expect(() => assertValidCorsOrigin('', 'production')).toThrow(/CORS_ORIGIN is empty/);
    expect(
      assertValidCorsOrigin('https://app.example.com', 'production'),
    ).toEqual(['https://app.example.com']);
  });

  it('rejects wildcard CORS in production but allows it in development', () => {
    expect(() => assertValidCorsOrigin('*', 'production')).toThrow(/explicit origin list/);
    expect(assertValidCorsOrigin('*', 'development')).toEqual(['*']);
  });
});

describe('CORS HTTP behavior (release hardening Phase 6)', () => {
  it('grants CORS to an explicitly allowed origin', async () => {
    const res = await request(app)
      .get('/health')
      .set('Origin', ALLOWED_ORIGIN);
    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe(ALLOWED_ORIGIN);
  });

  it('does not grant CORS to an unexpected origin', async () => {
    const res = await request(app)
      .get('/health')
      .set('Origin', REJECTED_ORIGIN);
    // The response is still served (no auth leak by CORS alone) but carries no
    // ACAO header, so a browser on that origin cannot read it.
    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('never enables credentialed CORS', async () => {
    const res = await request(app)
      .get('/health')
      .set('Origin', ALLOWED_ORIGIN);
    expect(res.headers['access-control-allow-credentials']).toBeUndefined();
    const options = createCorsOptions(ALLOWED_ORIGIN);
    expect(options.credentials).toBe(false);
  });

  it('answers preflight for an allowed origin with the allowed methods', async () => {
    const res = await request(app)
      .options('/api/v1/auth/login')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Access-Control-Request-Method', 'POST');
    expect([200, 204]).toContain(res.status);
    expect(res.headers['access-control-allow-origin']).toBe(ALLOWED_ORIGIN);
    expect(res.headers['access-control-allow-methods']).toContain('POST');
  });

  it('denies preflight for a disallowed origin', async () => {
    const res = await request(app)
      .options('/api/v1/auth/login')
      .set('Origin', REJECTED_ORIGIN)
      .set('Access-Control-Request-Method', 'POST');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
    expect(res.headers['access-control-allow-methods']).toBeUndefined();
  });

  it('serves requests without an Origin header (non-browser clients)', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
  });
});
