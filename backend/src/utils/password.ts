import bcrypt from 'bcryptjs';
import { env } from '../config/env.js';

/**
 * Hash a plaintext password with bcrypt (work factor from BCRYPT_ROUNDS).
 * Java stored plaintext passwords; this is a documented, deliberate security change.
 */
export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, env.BCRYPT_ROUNDS);
}

export async function comparePassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}
