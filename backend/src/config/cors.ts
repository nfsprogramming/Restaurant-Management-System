import type { CorsOptions } from 'cors';

/**
 * Fail-closed CORS configuration (release hardening Phase 1/4).
 *
 * Rules:
 * - CORS_ORIGIN is a comma-separated list of bare origins (scheme://host[:port])
 *   or the wildcard `*`.
 * - NODE_ENV=production refuses: empty lists, any wildcard entry, non-canonical
 *   entries (paths, trailing slashes), and plain http:// for non-loopback hosts
 *   (http is permitted only for localhost verification stacks).
 * - Outside production the wildcard remains allowed (safe local development).
 *
 * Error messages name the variable and the offending entry; they never echo
 * other configuration values (JWT_SECRET, DATABASE_URL, SENTRY_DSN).
 */

export const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export function parseAllowedOrigins(raw: string): string[] {
  return raw
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}

function fail(message: string): never {
  throw new Error(`Invalid environment configuration: ${message}`);
}

/**
 * A bare origin: parses as an absolute http(s) URL whose canonical
 * `url.origin` equals the entry exactly (no path, query, or trailing slash).
 */
export function isCanonicalOrigin(entry: string): boolean {
  try {
    const url = new URL(entry);
    return (
      (url.protocol === 'https:' || url.protocol === 'http:') && url.origin === entry
    );
  } catch {
    return false;
  }
}

/**
 * Validates CORS_ORIGIN for the given environment and returns the parsed
 * origin list. Throws an actionable Error on any violation.
 */
export function assertValidCorsOrigin(raw: string, nodeEnv: string): string[] {
  const entries = parseAllowedOrigins(raw);

  if (entries.length === 0) {
    fail(
      'CORS_ORIGIN is empty — CORS_ORIGIN must be an explicit origin list when NODE_ENV=production (e.g. https://app.example.com) or * for development',
    );
  }

  const hasWildcard = entries.includes('*');

  if (nodeEnv !== 'production') {
    // Development/test: wildcard is allowed. Explicit entries must still be
    // canonical so typos fail at startup instead of silently denying traffic.
    if (!hasWildcard) {
      for (const entry of entries) {
        if (!isCanonicalOrigin(entry)) {
          fail(
            `CORS_ORIGIN entry "${entry}" is not a bare origin — expected scheme://host[:port] with no path or trailing slash`,
          );
        }
      }
    }
    return entries;
  }

  // Production: explicit canonical origins only.
  if (hasWildcard) {
    fail('CORS_ORIGIN must be an explicit origin list when NODE_ENV=production');
  }
  for (const entry of entries) {
    if (!isCanonicalOrigin(entry)) {
      fail(
        `CORS_ORIGIN entry "${entry}" is not a bare origin — expected scheme://host[:port] with no path or trailing slash`,
      );
    }
    const url = new URL(entry);
    if (url.protocol === 'http:' && !LOOPBACK_HOSTS.has(url.hostname)) {
      fail(
        `CORS_ORIGIN entry "${entry}" uses plain http:// — production origins must be https:// (http is allowed only for localhost verification stacks)`,
      );
    }
  }
  return entries;
}

/**
 * Builds the Express `cors` options for a (pre-validated) CORS_ORIGIN value.
 * `credentials` stays false: authentication is a bearer header, never cookies,
 * so credentialed CORS is never required.
 */
export function createCorsOptions(raw: string): CorsOptions {
  const allowedOrigins = parseAllowedOrigins(raw);
  return {
    origin: (origin, callback) => {
      if (
        !origin ||
        allowedOrigins.includes('*') ||
        allowedOrigins.includes(origin)
      ) {
        callback(null, true);
        return;
      }
      callback(null, false);
    },
    credentials: false,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  };
}
