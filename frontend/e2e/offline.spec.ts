import { expect, test } from '@playwright/test';
import { ADMIN, login } from './helpers';

/**
 * Offline transport behavior (Novelty 8) against the real stack:
 * the single status badge must follow the API — Live while reachable,
 * Offline (with the offline styling) when every request fails, and
 * back to Live once the transport recovers. Queue draining itself is
 * covered by the unit suite (src/offline/offline.test.ts).
 */
test.describe('offline connectivity badge', () => {
  test('follows the API: Live → Offline when unreachable → Live on recovery', async ({ page }) => {
    await login(page, ADMIN);
    const badge = page.locator('.api-status-group .api-status').first();

    await expect(badge.getByText('Live')).toBeVisible({ timeout: 15_000 });

    // Cut the transport — every /api request (including the health probe).
    await page.route(/\/api\//, (route) => route.abort());
    await badge.click(); // force an immediate re-probe instead of waiting for the 30s poll
    await expect(badge.getByText('Offline')).toBeVisible({ timeout: 15_000 });
    await expect(badge).toHaveClass(/api-status--offline/);

    // Recovery — restore the transport and re-probe.
    await page.unroute(/\/api\//);
    await badge.click();
    await expect(badge.getByText('Live')).toBeVisible({ timeout: 15_000 });
    await expect(badge).not.toHaveClass(/api-status--offline/);
  });

  test('the app shell still renders while the API is unreachable', async ({ page }) => {
    await login(page, ADMIN);
    await page.route(/\/api\//, (route) => route.abort());

    // Navigate with the transport down: the shell and navigation must remain
    // usable (cached/optimistic UI), not a blank screen.
    await page.goto('/dashboard');
    await expect(page.locator('.sidebar')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Command Center' })).toBeVisible();
    await expect(page.locator('.api-status').first().getByText('Offline')).toBeVisible({
      timeout: 15_000,
    });
  });
});
