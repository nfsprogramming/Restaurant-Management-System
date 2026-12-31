import { expect, test } from '@playwright/test';
import { ADMIN, login } from './helpers';

/**
 * Phase 19 §29 — critical flows against the REAL deployed stack.
 * Only implemented routes are tested (there is no /copilot or /settings).
 */
test.describe('authentication + navigation', () => {
  test('admin login lands on the dashboard with live data', async ({ page }) => {
    await login(page, ADMIN);
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.locator('.page-header__title')).toContainText(ADMIN.username);
    // Dashboard panels are rendered from the API, not placeholders
    await expect(page.getByRole('heading', { name: 'Active orders' })).toBeVisible();
    await expect(page.getByText('Live service overview', { exact: false })).toBeVisible();
  });

  test('invalid credentials are rejected with a live-region alert', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('Username').fill(ADMIN.username);
    await page.getByLabel('Password').fill('not-the-password');
    await page.getByRole('button', { name: 'Sign in' }).click();
    const alert = page.getByRole('alert');
    await expect(alert).toBeVisible();
    await expect(alert).toContainText('Invalid username or password');
    await expect(page).toHaveURL(/\/login$/);
  });

  test('sidebar navigates every implemented staff page', async ({ page }) => {
    await login(page, ADMIN);

    const routes: Array<{ nav: string; heading: string; url: RegExp }> = [
      { nav: 'Orders', heading: 'Orders', url: /\/orders$/ },
      { nav: 'Kitchen', heading: 'Kitchen display', url: /\/kitchen$/ },
      { nav: 'Tables', heading: 'Table map', url: /\/tables$/ },
      { nav: 'Menu', heading: 'Menu management', url: /\/menu$/ },
      { nav: 'Billing', heading: 'Billing', url: /\/billing$/ },
      { nav: 'Users & roles', heading: 'Users & roles', url: /\/users$/ },
      { nav: 'Reports', heading: 'Reports & Analytics', url: /\/reports$/ },
      { nav: 'Notifications', heading: 'Notifications', url: /\/notifications$/ },
    ];

    const sidebar = page.locator('.sidebar');
    for (const route of routes) {
      await sidebar.getByRole('link', { name: route.nav, exact: true }).click();
      await expect(page).toHaveURL(route.url);
      await expect(page.locator('.page-header__title')).toHaveText(route.heading, {
        timeout: 15_000,
      });
      // Page must render its real content, not an error state
      await expect(page.getByText('Something went wrong')).toHaveCount(0);
    }
  });

  test('menu page reads seeded data from the real database', async ({ page }) => {
    await login(page, ADMIN);
    await page.locator('.sidebar').getByRole('link', { name: 'Menu', exact: true }).click();
    await expect(page).toHaveURL(/\/menu$/);
    // Seeded menu items are visible — proves DB -> API -> UI path works end to end.
    // Scoped to the admin menu table: the Novelty-5 intelligence panel also
    // renders item names (demand-detail buttons), which would otherwise make
    // an unscoped getByText match twice (strict-mode violation).
    const menuTable = page.locator('table.data-table');
    await expect(menuTable.getByText('Chicken Biriyani')).toBeVisible();
    await expect(menuTable.getByText('Fresh Lime')).toBeVisible();
  });

  test('reports are computed server-side from real orders', async ({ page }) => {
    await login(page, ADMIN);
    await page.locator('.sidebar').getByRole('link', { name: 'Reports', exact: true }).click();
    await expect(page).toHaveURL(/\/reports$/);
    await expect(page.getByText('Orders by status')).toBeVisible();
    await expect(page.getByText('Server-authoritative', { exact: false }).first()).toBeVisible();
  });

  test('sign out destroys the session and returns to login', async ({ page }) => {
    await login(page, ADMIN);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login$/);
    const stored = await page.evaluate(() => localStorage.getItem('rms.session'));
    expect(stored).toBeNull();
  });

  test('unauthenticated access is redirected to login', async ({ page }) => {
    await page.goto('/orders');
    await expect(page).toHaveURL(/\/login/);
  });
});
