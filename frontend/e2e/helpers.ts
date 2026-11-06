import { expect, type Page } from '@playwright/test';

/** Credentials created by the explicit seed step (never run automatically). */
export const ADMIN = { username: 'admin', password: 'admin123' };
export const STAFF = { username: 'staff', password: 'staff123' };
export const CUSTOMER = { username: 'customer', password: 'customer123' };

export interface Account {
  username: string;
  password: string;
}

/** Sign in through the real login form and wait for the redirect home. */
export async function login(page: Page, account: Account): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Username').fill(account.username);
  await page.getByLabel('Password').fill(account.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).not.toHaveURL(/\/login/, { timeout: 15_000 });
}

/** Read the bearer token the app stored for this session (value never logged). */
export async function sessionToken(page: Page): Promise<string> {
  const token = await page.evaluate(() => {
    try {
      const raw = localStorage.getItem('rms.session');
      if (!raw) return '';
      return (JSON.parse(raw) as { token?: string }).token ?? '';
    } catch {
      return '';
    }
  });
  expect(token, 'session token must exist after login').not.toBe('');
  return token;
}

/** Attach a bearer token to an APIRequestContext created from this page. */
export async function authRequestContext(
  page: Page,
  baseURL: string | undefined,
): Promise<{ get: (url: string) => Promise<{ status(): number; body(): Promise<unknown> }> }> {
  const token = await sessionToken(page);
  const ctx = await page.context().request;
  return {
    get: (url: string) =>
      ctx.get(`${baseURL ?? ''}${url}`, { headers: { Authorization: `Bearer ${token}` } }),
  };
}

/** Wait out the centralized 8s poll cycle plus scheduling slack. */
export const POLL_GRACE_MS = 11_000;
