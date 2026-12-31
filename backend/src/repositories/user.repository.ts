import { prisma } from '../config/database.js';
import type { Role } from '../types/auth.types.js';
import type { ListUsersQuery } from '../validators/user.validators.js';

interface UserRecord {
  id: number;
  username: string;
  role: Role;
}

export interface CreateUserRecord {
  username: string;
  passwordHash: string;
  role: Role;
}

const safeSelect = { id: true, username: true, role: true } as const;

export async function listUsers(query: ListUsersQuery): Promise<{ rows: UserRecord[]; total: number }> {
  const where = {
    ...(query.search !== undefined ? { username: { contains: query.search, mode: 'insensitive' as const } } : {}),
    ...(query.role !== undefined ? { role: query.role } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.user.findMany({
      where,
      select: safeSelect,
      orderBy: { [query.sort]: query.order },
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
    prisma.user.count({ where }),
  ]);
  return { rows, total };
}

export function findUserById(id: number): Promise<UserRecord | null> {
  return prisma.user.findUnique({ where: { id }, select: safeSelect });
}

export function createUser(record: CreateUserRecord): Promise<UserRecord> {
  return prisma.user.create({
    data: { username: record.username, password: record.passwordHash, role: record.role },
    select: safeSelect,
  });
}

export function updateUserRole(id: number, role: Role): Promise<UserRecord> {
  return prisma.user.update({ where: { id }, data: { role }, select: safeSelect });
}

export function updateUserPassword(id: number, passwordHash: string): Promise<UserRecord> {
  return prisma.user.update({
    where: { id },
    data: { password: passwordHash, tokenVersion: { increment: 1 } },
    select: safeSelect,
  });
}

export function deleteUser(id: number): Promise<UserRecord> {
  return prisma.user.delete({ where: { id }, select: safeSelect });
}
