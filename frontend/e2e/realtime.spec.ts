import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { ADMIN, CUSTOMER, STAFF, login } from './helpers';

async function createOrderFromDrawer(page: Page): Promise<string> {
  await page.locator('.sidebar').getByRole('link', { name: 'Orders', exact: true }).click();
  await page.getByRole('button', { name: 'New order' }).first().click();
  const drawer = page.getByRole('dialog');
  const tableSelect = drawer.getByLabel('Table');
  const options = await tableSelect.locator('option').allTextContents();
  const available = options.find((label) => label.includes('(Available)'));
  expect(available, 'an AVAILABLE table is required').toBeTruthy();
  await tableSelect.selectOption({ label: available as string });
  await drawer.getByRole('button', { name: /^Add one / }).first().click();
  await drawer.getByRole('button', { name: 'Place order' }).click();
  // Login welcome toast may still be visible — wait for the one with the id
  const orderToast = page.locator('.toast-region .toast__message', { hasText: /ORD\d+/ });
  await expect(orderToast.first()).toBeVisible({ timeout: 15_000 });
  const orderId = /ORD\d+/.exec((await orderToast.first().textContent()) ?? '')?.[0];
  expect(orderId).toBeTruthy();
  return orderId as string;
}

test.describe('realtime (Phase 19 §33)', () => {
  test('an order event reaches a second, independently authenticated client', async ({
    browser,
  }) => {
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();

    try {
      // Client A (staff — the only non-customer role allowed to create orders)
      // and Client B (admin) sign in separately
      await login(pageA, STAFF);
      await login(pageB, ADMIN);

      // Client B is watching the orders board (realtime channel + 8s poll)
      await pageB.locator('.sidebar').getByRole('link', { name: 'Orders', exact: true }).click();
      await expect(pageB).toHaveURL(/\/orders$/);

      // Client A creates an order through the real UI and lands on its detail page
      const orderId = await createOrderFromDrawer(pageA);
      await expect(pageA.locator('.page-header__title')).toHaveText(`Order ${orderId}`, {
        timeout: 15_000,
      });
      await pageA.locator('.sidebar').getByRole('link', { name: 'Orders', exact: true }).click();

      // Both clients converge on the new order without manual refresh
      await expect(
        pageA.getByRole('row').filter({ hasText: orderId }),
      ).toBeVisible({ timeout: 20_000 });
      await expect(
        pageB.getByRole('row').filter({ hasText: orderId }),
      ).toBeVisible({ timeout: 20_000 });

      // Client B's notification bell picked up the unread fan-out
      // (label uses an em dash: "Notifications — N unread")
      await expect(pageB.locator('.bell')).toHaveAttribute(
        'aria-label',
        /Notifications\s*[-–—]\s*[1-9]\d*\s*unread/,
        { timeout: 20_000 },
      );
    } finally {
      await ctxA.close();
      await ctxB.close();
    }
  });

  test('clients only receive data their role is authorized for', async ({ browser }) => {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    try {
      await login(page, CUSTOMER);
      const base = new URL(page.url()).origin;
      const token = await page.evaluate(() => {
        try {
          return (JSON.parse(localStorage.getItem('rms.session') ?? '{}') as { token?: string })
            .token;
        } catch {
          return '';
        }
      });
      expect(token).not.toBe('');

      const get = (path: string) =>
        page.request.get(`${base}${path}`, { headers: { Authorization: `Bearer ${token}` } });

      // Admin-only surfaces are refused for the customer role
      const users = await get('/api/v1/users');
      expect(users.status()).toBe(403);
      const reports = await get('/api/v1/reports/sales');
      expect(reports.status()).toBe(403);

      // Staff/admin notification fan-out must not leak into a customer feed
      const notifications = await get('/api/v1/notifications');
      expect(notifications.status()).toBe(200);
      const body = (await notifications.json()) as {
        data?: { items?: unknown[] } | unknown[];
        success?: boolean;
      };
      const items = Array.isArray(body.data)
        ? body.data
        : ((body.data as { items?: unknown[] })?.items ?? []);
      expect(items.length, 'customer notification feed must be empty').toBe(0);
    } finally {
      await ctx.close();
    }
  });
});

