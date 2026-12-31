import type { RequestHandler } from 'express';
import { ForbiddenError, UnauthorizedError } from '../errors/AppError.js';
import type { Role } from '../types/auth.types.js';

/**
 * Role gate — use after authenticate().
 * - No authenticated user → 401 (handled by authenticate, guarded here too)
 * - Authenticated but role not allowed → 403
 *
 * Usage: authorize('ADMIN') or authorize('ADMIN', 'STAFF')
 */
export const authorize = (...allowed: Role[]): RequestHandler => {
  return (req, _res, next) => {
    const user = req.user;
    if (!user) {
      next(new UnauthorizedError('Authentication required'));
      return;
    }
    if (!allowed.includes(user.role)) {
      next(new ForbiddenError('Insufficient role'));
      return;
    }
    next();
  };
};
