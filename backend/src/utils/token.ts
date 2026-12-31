import { errors as joseErrors, jwtVerify, SignJWT } from 'jose';
import { env } from '../config/env.js';
import { UnauthorizedError } from '../errors/AppError.js';
import { isRole, type AuthUser, type TokenPayload } from '../types/auth.types.js';

const secret = new TextEncoder().encode(env.JWT_SECRET);

/**
 * Sign an HS256 access token. Claims: sub (user id), username, role, iat, exp.
 * Passwords and other sensitive data are never included.
 */
export async function signAccessToken(user: AuthUser, version = 0): Promise<string> {
  return new SignJWT({ username: user.username, role: user.role, ver: version })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(String(user.id))
    .setIssuedAt()
    .setExpirationTime(env.JWT_EXPIRES_IN)
    .sign(secret);
}

/**
 * Verify signature + expiration. Rejects unsigned, tampered, expired,
 * or structurally invalid tokens with UnauthorizedError (401).
 */
export async function verifyAccessToken(token: string): Promise<TokenPayload> {
  try {
    const { payload } = await jwtVerify(token, secret, { algorithms: ['HS256'] });

    if (!payload.sub || !isRole(payload.role) || typeof payload.username !== 'string') {
      throw new UnauthorizedError('Invalid token');
    }

    return {
      sub: payload.sub,
      username: payload.username,
      role: payload.role,
      ver: typeof payload.ver === 'number' ? payload.ver : 0,
      iat: payload.iat,
      exp: payload.exp,
    };
  } catch (err) {
    if (err instanceof UnauthorizedError) throw err;
    if (err instanceof joseErrors.JWTExpired) throw new UnauthorizedError('Session expired');
    throw new UnauthorizedError('Invalid token');
  }
}
