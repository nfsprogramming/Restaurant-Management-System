import { http } from './client';
import type { ApiEnvelope, ListUsersQuery, Role, User, UserPage } from './types';

/** GET /users — ADMIN only. Server-side search, role filter, sort and pagination. */
export async function listUsers(query: ListUsersQuery = {}): Promise<UserPage> {
  const response = await http.get<ApiEnvelope<UserPage>>('/users', { ...query });
  return response.data;
}

/** POST /users — ADMIN only. */
export async function createUser(input: { username: string; password: string; role: Role }): Promise<User> {
  const response = await http.post<ApiEnvelope<User>>('/users', input);
  return response.data;
}

/**
 * PATCH /users/:id — ADMIN only. The backend refuses an admin changing their
 * own role (403) — surface that rule in the UI instead of retrying.
 */
export async function updateUser(
  id: number,
  patch: { role?: Role; password?: string },
): Promise<User> {
  const response = await http.patch<ApiEnvelope<User>>(`/users/${id}`, patch);
  return response.data;
}

/** DELETE /users/:id — ADMIN only. Cannot delete own account. */
export async function deleteUser(id: number): Promise<User> {
  const response = await http.del<ApiEnvelope<User>>(`/users/${id}`);
  return response.data;
}
