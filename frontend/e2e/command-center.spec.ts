import { expect, test } from '@playwright/test';
import { ADMIN, login } from './helpers';

/**
 * Command Center (Novelty 10) rendered against the DEPLOYED stack.
 *
 * Covers the live mount points of the card-based novelties:
 *  - N7  Operations copilot card (copilot answers from live services)
 *  - N9  Operational pressure card (measured signals + freshness)
 *  - N10 Attention queue (observed items or explicit empty state)
 *  - N6  Inventory & waste card (capability declarations withheld)
 */
test.describe('command center (live backend)', () => {
  test('renders the operational snapshot with every novelty card', async ({ page }) => {
    await login(page, ADMIN);
    await page.goto('/command-center');

    // N10 shell: all card panels are present (headings, not raw text — the
    // copilot card also contains an sr-only label with similar wording).
    await expect(page.getByRole('heading', { name: 'Operations copilot' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Operational pressure' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Attention', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Inventory & waste' })).toBeVisible();

    // A live snapshot must not show the offline/degraded banner.
    await expect(page.locator('.command-center__banner')).toHaveCount(0);

    // N9: the pressure panel renders measured signals from the real payload.
    await expect(page.getByLabel('Pressure by signal')).toBeVisible();
    await expect(page.locator('.cc-freshness').first()).toBeVisible();

    // N6: capability declarations are disclosed, not hidden — the live count
    // is whatever the backend actually declares (14 at time of writing).
    await expect(page.getByText(/\d+ capability declarations withheld/)).toBeVisible();
  });

  test('attention queue shows observed items or states an explicit empty snapshot', async ({ page }) => {
    await login(page, ADMIN);
    await page.goto('/command-center');

    // Either the queue has items, or the empty state says so — never blank.
    const empty = page.getByText('Nothing needs attention');
    const item = page.locator('.cc-attention__title').first();
    await expect(empty.or(item)).toBeVisible();
  });

  test('copilot answers a quick action from live services and cites evidence', async ({ page }) => {
    await login(page, ADMIN);
    await page.goto('/command-center');

    await page.getByRole('button', { name: 'How busy is the kitchen?' }).click();

    // The answer card carries intent furniture and an evidence list —
    // no answer without facts (Novelty 7 invariant).
    await expect(page.getByText(/Evidence \(/)).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('.copilot__intent').getByText('kitchen load')).toBeVisible();
  });
});
