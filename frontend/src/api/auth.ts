import { http } from './client';
import type { ApiEnvelope, LoginResponse, User } from './types';

export function login(username: string, password: string): Promise<LoginResponse> {
  return http.post<LoginResponse>('/auth/login', { username, password });
}

/** Session validation — GET /auth/me (envelope). */
export async function me(): Promise<User> {
  const response = await http.get<ApiEnvelope<User>>('/auth/me');
  return response.data;
}

export const getMe = me;

/** Server-side logout. Best-effort: the JWT is stateless, so failures are ignored. */
export async function logout(token?: string): Promise<void> {
  try {
    const options = token ? { headers: { Authorization: `Bearer ${token}` } } : undefined;
    await http.post<void>('/auth/logout', undefined, options);
  } catch {
    // Stateless logout: if token already expired or network failed, local state still clears
  }
}
