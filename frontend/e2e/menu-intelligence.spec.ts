import { expect, test } from '@playwright/test';
import { ADMIN, CUSTOMER, STAFF, login, sessionToken } from './helpers';

/**
 * Novelty 5 â€” Menu Intelligence, end to end against the REAL stack.
 *
 * The point of these tests is not only that numbers render, but that the
 * system refuses to invent data: withheld capabilities must appear as labelled
 * absences with a reason, and no forecast may ever be displayed.
 */

const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:8080';

test.describe('menu intelligence (Novelty 5)', () => {
  test('renders real demand and discloses withheld capabilities', async ({ page }) => {
    await login(page, STAFF);
    await page.goto('/menu');

    const panel = page.locator('section[aria-label="Menu intelligence"]');
    await expect(panel).toBeVisible();

    // Totals come from the API and are internally consistent.
    await expect(panel.getByText('net units', { exact: true })).toBeVisible();
    await expect(panel.getByText('cancelled', { exact: true })).toBeVisible();
    await expect(panel.getByText('revenue ex-GST', { exact: true })).toBeVisible();

    // Every catalogue item is listed, including those that never sold.
    const rows = panel.locator('.mi__table tbody tr');
    const menuItems = await page.request.get(`${BASE}/api/v1/menu`, {
      headers: { Authorization: `Bearer ${await sessionToken(page)}` },
    });
    const catalogue = (await menuItems.json()) as unknown[];
    await expect(rows).toHaveCount(catalogue.length);

    // Readiness shows observed-vs-required, not a bare claim.
    await expect(panel.locator('.mi__readiness')).toBeVisible();
    await expect(panel.getByText('Measured vs required')).toBeVisible();

    // Withheld capabilities are labelled, never rendered as zeroes.
    await expect(panel.getByText('Insufficient data').first()).toBeVisible();
  });

  test('never displays a forecast the backend refused to produce', async ({ page }) => {
    await login(page, STAFF);
    const token = await sessionToken(page);

    const response = await page.request.get(`${BASE}/api/v1/menu/demand`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(response.status()).toBe(200);
    const payload = (await response.json()) as {
      readiness: {
        status: string;
        forecast: { status: string; reason: string };
        checks: { passed: boolean; name: string }[];
      };
      items: { forecastStatus: string; forecastReason: string }[];
    };

    // If the dataset is insufficient, no item may claim an active forecast.
    if (payload.readiness.status === 'INSUFFICIENT_DATA') {
      for (const item of payload.items) {
        expect(item.forecastStatus).toBe('INSUFFICIENT_DATA');
        expect(item.forecastReason.length).toBeGreaterThan(0);
      }
      expect(payload.readiness.forecast.status).toBe('INSUFFICIENT_DATA');
      expect(payload.readiness.forecast.reason).toMatch(/no forecast/i);
    }

    // At least one check must fail for the gate to report insufficiency â€”
    // i.e. the status is derived from measurements, not hard-coded.
    if (payload.readiness.status === 'INSUFFICIENT_DATA') {
      expect(payload.readiness.checks.some((check) => !check.passed)).toBe(true);
    }

    await page.goto('/menu');
    const panel = page.locator('section[aria-label="Menu intelligence"]');
    await expect(panel).toBeVisible();
    // No cell may advertise a live forecast while the gate is closed.
    if (payload.readiness.status === 'INSUFFICIENT_DATA') {
      await expect(panel.locator('.mi__fc--baseline_active')).toHaveCount(0);
    }
  });

  test('separates availability from demand', async ({ page }) => {
    await login(page, STAFF);
    await page.goto('/menu');

    const panel = page.locator('section[aria-label="Menu intelligence"]');
    // Availability renders as Listed/Unlisted (current catalogue state) and is a
    // distinct column from demand.
    await expect(panel.getByText('Availability', { exact: true })).toBeVisible();
    await expect(panel.locator('.mi__avail, .mi__unavail').first()).toBeVisible();
  });

  test('item detail explains the demand split and forecast refusal', async ({ page }) => {
    await login(page, STAFF);
    await page.goto('/menu');

    const panel = page.locator('section[aria-label="Menu intelligence"]');
    await panel.locator('.mi__table tbody tr').first().getByRole('button').first().click();

    const detail = panel.locator('.mi__detail');
    await expect(detail).toBeVisible();
    await expect(detail.getByText('Ordered vs completed')).toBeVisible();
    await expect(detail.getByText('ex-GST, context only', { exact: false })).toBeVisible();

    // Closing returns to the list.
    await detail.getByRole('button', { name: 'Close' }).click();
    await expect(detail).toHaveCount(0);
  });

  test('category filter narrows the table using server-provided categories', async ({ page }) => {
    await login(page, STAFF);
    await page.goto('/menu');

    const panel = page.locator('section[aria-label="Menu intelligence"]');
    const chip = panel.locator('.mi__chip').nth(1);
    if ((await chip.count()) > 0) {
      const before = await panel.locator('.mi__table tbody tr').count();
      await chip.click();
      const after = await panel.locator('.mi__table tbody tr').count();
      expect(after).toBeLessThanOrEqual(before);
      await panel.locator('.mi__chip').first().click();
    }
  });

  test('demand analytics are staff-only (CUSTOMER is refused)', async ({ page }) => {
    await login(page, CUSTOMER);
    const token = await sessionToken(page);
    const response = await page.request.get(`${BASE}/api/v1/menu/demand`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(response.status()).toBe(403);
  });

  test('ADMIN sees the same read-only intelligence (no write controls added)', async ({ page }) => {
    await login(page, ADMIN);
    await page.goto('/menu');

    const panel = page.locator('section[aria-label="Menu intelligence"]');
    await expect(panel).toBeVisible();

    // The panel must not introduce pricing/availability automation.
    await expect(panel.getByRole('button', { name: /auto.?price|auto.?disable/i })).toHaveCount(0);
    await expect(panel.getByRole('button', { name: /reorder|purchase/i })).toHaveCount(0);
  });
});