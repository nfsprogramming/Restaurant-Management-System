import type { AuthUser } from './auth.types.js';

declare global {
  namespace Express {
    interface Request {
      /** Correlation id (sanitized X-Request-Id or generated UUID). */
      id: string;
      /** Set by authenticate middleware; undefined on anonymous requests. */
      user?: AuthUser;
    }
  }
}

export {};
