import { prisma } from '../config/database.js';
import { logger } from '../config/logger.js';
import { UnauthorizedError } from '../errors/AppError.js';
import type { AuthUser, SafeUser } from '../types/auth.types.js';
import { hashPassword, comparePassword } from '../utils/password.js';
import { signAccessToken } from '../utils/token.js';

/**
 * Precomputed bcrypt hash used to equalize timing between "unknown username"
 * and "wrong password" responses (anti user-enumeration).
 */
let dummyHashPromise: Promise<string> | undefined;
function getDummyHash(): Promise<string> {
  dummyHashPromise ??= hashPassword('timing-equalizer-not-a-real-password');
  return dummyHashPromise;
}

export interface LoginResult {
  user: SafeUser;
  token: string;
}

/**
 * Java parity: linear username+password match (case-sensitive), but passwords
 * are verified with bcrypt and failures return one generic error for both
 * unknown users and wrong passwords.
 */
export async function login(username: string, password: string): Promise<LoginResult> {
  const record = await prisma.user.findUnique({
    where: { username },
    select: { id: true, username: true, password: true, role: true, tokenVersion: true },
  });

  const passwordValid = await comparePassword(password, record ? record.password : await getDummyHash());

  if (!record || !passwordValid) {
    logger.warn({ event: 'LOGIN_FAILURE', username }, 'login failed');
    throw new UnauthorizedError('Invalid credentials');
  }

  const user: AuthUser = { id: record.id, username: record.username, role: record.role };
  const token = await signAccessToken(user, record.tokenVersion);
  logger.info({ event: 'LOGIN_SUCCESS', userId: user.id }, 'login succeeded');

  return { user, token };
}

export async function getUserById(id: number): Promise<SafeUser | null> {
  return prisma.user.findUnique({ where: { id }, select: { id: true, username: true, role: true } });
}

/** Ends every session of this account by invalidating previously issued tokens. */
export async function revokeSessions(userId: number): Promise<void> {
  await prisma.user.update({ where: { id: userId }, data: { tokenVersion: { increment: 1 } } });
}
