export const ROLES = ['ADMIN', 'STAFF', 'CUSTOMER'] as const;

export type Role = (typeof ROLES)[number];

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value);
}

/** Safe authenticated user — never contains password material. */
export interface AuthUser {
  id: number;
  username: string;
  role: Role;
}

export type SafeUser = AuthUser;

/** Claims carried by the HS256 access token. */
export interface TokenPayload {
  sub: string;
  username: string;
  role: Role;
  ver?: number;
  iat?: number;
  exp?: number;
}
