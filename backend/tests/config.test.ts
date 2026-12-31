import { describe, expect, it } from 'vitest';
import { loadEnv } from '../src/config/env.js';

const baseEnv = {
  NODE_ENV: 'test',
  PORT: '5000',
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/db',
  JWT_SECRET: 'x'.repeat(48),
  LOG_LEVEL: 'info',
} as NodeJS.ProcessEnv;

describe('loadEnv', () => {
  it('accepts a valid environment and applies defaults', () => {
    const env = loadEnv(baseEnv);
    expect(env.PORT).toBe(5000);
    expect(env.CORS_ORIGIN).toBe('*');
    expect(env.JWT_EXPIRES_IN).toBe('8h');
    expect(env.BCRYPT_ROUNDS).toBe(12);
    expect(env.RATE_LIMIT_MAX).toBe(10);
    expect(env.RATE_LIMIT_WINDOW_MS).toBe(900_000);
  });

  it('fails fast when DATABASE_URL is missing', () => {
    const { DATABASE_URL: _removed, ...rest } = baseEnv;
    expect(() => loadEnv(rest)).toThrow(/DATABASE_URL/);
  });

  it('fails when JWT_SECRET is shorter than 32 characters', () => {
    expect(() => loadEnv({ ...baseEnv, JWT_SECRET: 'short' })).toThrow(/32 characters/);
  });

  it('fails when JWT_SECRET is missing', () => {
    const { JWT_SECRET: _removed, ...rest } = baseEnv;
    expect(() => loadEnv(rest)).toThrow(/JWT_SECRET/);
  });

  it('fails on a non-numeric PORT', () => {
    expect(() => loadEnv({ ...baseEnv, PORT: 'not-a-number' })).toThrow(/PORT/);
  });

  it('fails on an unknown LOG_LEVEL', () => {
    expect(() => loadEnv({ ...baseEnv, LOG_LEVEL: 'verbose' })).toThrow(/LOG_LEVEL/);
  });

  it('fails on an out-of-range BCRYPT_ROUNDS', () => {
    expect(() => loadEnv({ ...baseEnv, BCRYPT_ROUNDS: '99' })).toThrow(/BCRYPT_ROUNDS/);
  });

  it('fails fast on wildcard CORS when NODE_ENV=production (Phase 13 guard)', () => {
    expect(() =>
      loadEnv({ ...baseEnv, NODE_ENV: 'production', CORS_ORIGIN: '*' }),
    ).toThrow(/CORS_ORIGIN must be an explicit origin list/);
  });

  it('allows explicit CORS origins in production', () => {
    const env = loadEnv({
      ...baseEnv,
      NODE_ENV: 'production',
      CORS_ORIGIN: 'https://app.example.com,https://admin.example.com',
    });
    expect(env.CORS_ORIGIN).toContain('https://app.example.com');
  });

  it('keeps wildcard CORS allowed outside production (dev default)', () => {
    expect(loadEnv({ ...baseEnv, NODE_ENV: 'development' }).CORS_ORIGIN).toBe('*');
  });

  // --- Release hardening Phase 4/5: fail-closed production config ---

  it('fails when production CORS_ORIGIN is empty', () => {
    expect(() =>
      loadEnv({ ...baseEnv, NODE_ENV: 'production', CORS_ORIGIN: '' }),
    ).toThrow(/CORS_ORIGIN/);
  });

  it('fails when production CORS_ORIGIN smuggles a wildcard inside a list', () => {
    expect(() =>
      loadEnv({
        ...baseEnv,
        NODE_ENV: 'production',
        CORS_ORIGIN: 'https://app.example.com,*',
      }),
    ).toThrow(/explicit origin list/);
  });

  it('fails on a production origin with a trailing slash (non-canonical)', () => {
    expect(() =>
      loadEnv({
        ...baseEnv,
        NODE_ENV: 'production',
        CORS_ORIGIN: 'https://app.example.com/',
      }),
    ).toThrow(/bare origin/);
  });

  it('fails on a production origin with a path', () => {
    expect(() =>
      loadEnv({
        ...baseEnv,
        NODE_ENV: 'production',
        CORS_ORIGIN: 'https://app.example.com/admin',
      }),
    ).toThrow(/bare origin/);
  });

  it('fails on plain http production origins that are not loopback', () => {
    expect(() =>
      loadEnv({
        ...baseEnv,
        NODE_ENV: 'production',
        CORS_ORIGIN: 'http://app.example.com',
      }),
    ).toThrow(/https:/);
  });

  it('allows plain http production origins on localhost (verification stack)', () => {
    const env = loadEnv({
      ...baseEnv,
      NODE_ENV: 'production',
      CORS_ORIGIN: 'http://localhost:8080',
    });
    expect(env.CORS_ORIGIN).toBe('http://localhost:8080');
  });

  it('fails when development CORS origins are non-canonical', () => {
    expect(() =>
      loadEnv({ ...baseEnv, NODE_ENV: 'development', CORS_ORIGIN: 'localhost:5173' }),
    ).toThrow(/bare origin/);
  });

  it('fails when DATABASE_URL is not a postgres connection string', () => {
    expect(() =>
      loadEnv({ ...baseEnv, DATABASE_URL: 'mysql://user:pass@localhost/db' }),
    ).toThrow(/DATABASE_URL must be a postgres/);
  });

  it('fails on a malformed JWT_EXPIRES_IN', () => {
    expect(() =>
      loadEnv({ ...baseEnv, JWT_EXPIRES_IN: '8 hours' }),
    ).toThrow(/JWT_EXPIRES_IN/);
  });

  it('rejects placeholder JWT_SECRET in production once a public origin is listed', () => {
    expect(() =>
      loadEnv({
        ...baseEnv,
        NODE_ENV: 'production',
        CORS_ORIGIN: 'https://app.example.com',
        JWT_SECRET: 'local-dev-jwt-secret-0123456789abcdef0123456789abcdef0123456789',
      }),
    ).toThrow(/placeholder/);
  });

  it('tolerates a placeholder JWT_SECRET only when every production origin is loopback', () => {
    const env = loadEnv({
      ...baseEnv,
      NODE_ENV: 'production',
      CORS_ORIGIN: 'http://localhost:8080,http://localhost:5173',
      JWT_SECRET: 'local-dev-jwt-secret-0123456789abcdef0123456789abcdef0123456789',
    });
    expect(env.NODE_ENV).toBe('production');
  });
});
