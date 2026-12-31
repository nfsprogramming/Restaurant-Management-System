import { logger } from '../config/logger.js';
import { ConflictError, ForbiddenError, NotFoundError } from '../errors/AppError.js';
import { toSafeUser, type SafeUserDto } from '../models/dto.js';
import * as userRepo from '../repositories/user.repository.js';
import { hashPassword } from '../utils/password.js';
import type { AuthUser } from '../types/auth.types.js';
import type { CreateUserInput, ListUsersQuery, UpdateUserInput } from '../validators/user.validators.js';

export interface UserPage {
  items: SafeUserDto[];
  page: number;
  limit: number;
  total: number;
}

function isPrismaCode(err: unknown, code: string): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === code;
}

/**
 * User management is a Node-only module: Java has no user creation flow
 * (see PHASE-4-COMPATIBILITY-AUDIT.md). All callers are route-guarded ADMIN.
 */
export async function listUsers(query: ListUsersQuery): Promise<UserPage> {
  const { rows, total } = await userRepo.listUsers(query);
  return {
    items: rows.map(toSafeUser),
    page: query.page,
    limit: query.limit,
    total,
  };
}

export async function getUserById(id: number) {
  const row = await userRepo.findUserById(id);
  if (!row) throw new NotFoundError('User');
  return toSafeUser(row);
}

export async function createUser(input: CreateUserInput) {
  try {
    const row = await userRepo.createUser({
      username: input.username,
      passwordHash: await hashPassword(input.password),
      role: input.role,
    });
    logger.info({ event: 'USER_CREATED', userId: row.id, role: row.role }, 'user created');
    return toSafeUser(row);
  } catch (err) {
    if (isPrismaCode(err, 'P2002')) throw new ConflictError('Username already exists');
    throw err;
  }
}

/** Business rule: an admin must not change their own role (no self-demotion). */
export async function updateUser(actor: AuthUser, id: number, input: UpdateUserInput) {
  if (input.role !== undefined && id === actor.id) {
    throw new ForbiddenError('You cannot change your own role');
  }
  try {
    let row = await userRepo.findUserById(id);
    if (!row) throw new NotFoundError('User');
    if (input.role !== undefined) row = await userRepo.updateUserRole(id, input.role);
    if (input.password !== undefined) {
      row = await userRepo.updateUserPassword(id, await hashPassword(input.password));
    }
    logger.info({ event: 'USER_UPDATED', userId: id, fields: Object.keys(input) }, 'user updated');
    return toSafeUser(row);
  } catch (err) {
    if (isPrismaCode(err, 'P2025')) throw new NotFoundError('User');
    throw err;
  }
}

/** Business rule: an admin cannot delete their own account. */
export async function deleteUser(actor: AuthUser, id: number) {
  if (id === actor.id) {
    throw new ForbiddenError('You cannot delete your own account');
  }
  try {
    const row = await userRepo.deleteUser(id);
    logger.info({ event: 'USER_DELETED', userId: id }, 'user deleted');
    return toSafeUser(row);
  } catch (err) {
    if (isPrismaCode(err, 'P2025')) throw new NotFoundError('User');
    throw err;
  }
}
