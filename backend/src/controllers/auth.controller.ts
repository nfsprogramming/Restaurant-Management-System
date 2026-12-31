import type { RequestHandler } from 'express';
import { login, revokeSessions } from '../services/auth.service.js';
import type { LoginInput } from '../validators/auth.validators.js';

/**
 * POST /api/v1/auth/login
 * Response shape is intentionally flat ({success, user, token}) to match the
 * frontend contract that was built against the original in-memory API
 * (frontend/src/api/types.ts LoginResponse).
 */
export const loginHandler: RequestHandler = async (req, res, next) => {
  try {
    const { username, password } = req.body as LoginInput;
    const result = await login(username, password);
    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
};

/** GET /api/v1/auth/me — safe authenticated user, no password fields. */
export const meHandler: RequestHandler = (req, res, next) => {
  try {
    const user = req.user;
    if (!user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }
    res.json({ success: true, data: { id: user.id, username: user.username, role: user.role } });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/v1/auth/logout
 * Java cleared its in-memory session. The Node backend is stateless JWT: the
 * server acknowledges the logout and the client must discard its token.
 * The token itself cannot be revoked server-side (documented in the contract).
 */
export const logoutHandler: RequestHandler = async (req, res, next) => {
  try {
    if (req.user) await revokeSessions(req.user.id);
    res.json({ success: true, message: 'Logged out' });
  } catch (err) {
    next(err);
  }
};
