import type { RequestHandler } from 'express';
import { UnauthorizedError } from '../errors/AppError.js';
import { prisma } from '../config/database.js';
import { verifyAccessToken } from '../utils/token.js';

/**
 * Requires a valid Bearer token.
 * - Missing/invalid/expired token → 401
 * - Verifies signature, then re-loads the user from the database so the role
 *   used for authorization always comes from the trusted store (never from
 *   client-controlled data).
 */
export const authenticate: RequestHandler = async (req, _res, next) => {
  try {
    const header = req.header('authorization');
    if (!header || !/^Bearer\s+/i.test(header)) {
      throw new UnauthorizedError('Authentication required');
    }
    const token = header.replace(/^Bearer\s+/i, '').trim();
    if (!token) throw new UnauthorizedError('Authentication required');

    const payload = await verifyAccessToken(token);

    const user = await prisma.user.findUnique({
      where: { id: Number(payload.sub) },
      select: { id: true, username: true, role: true, tokenVersion: true },
    });
    if (!user) throw new UnauthorizedError('Invalid credentials');
    if ((payload.ver ?? 0) !== user.tokenVersion) throw new UnauthorizedError('Session expired');

    req.user = { id: user.id, username: user.username, role: user.role };
    next();
  } catch (err) {
    next(err);
  }
};
