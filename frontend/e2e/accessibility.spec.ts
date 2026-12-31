import { expect, test } from '@playwright/test';
import { ADMIN, STAFF, login } from './helpers';

/**
 * Phase 19 §33 — browser verification of the accessibility/print/reduced-motion
 * commitments (Phase 18 HIGH-08/10/11) against the real deployed app.
 */
test.describe('accessibility commitments', () => {
  test('toast and status bar are polite live regions', async ({ page }) => {
    await login(page, ADMIN);

    const toastRegion = page.locator('.toast-region');
    await expect(toastRegion).toHaveAttribute('role', 'status');
    await expect(toastRegion).toHaveAttribute('aria-live', 'polite');
    await expect(toastRegion).toHaveAttribute('aria-atomic', 'false');

    const statusBar = page.locator('.status-bar');
    await expect(statusBar).toHaveAttribute('role', 'status');
    await expect(statusBar).toHaveAttribute('aria-live', 'polite');
  });

  test('login form is fully keyboard operable in reading order', async ({ page }) => {
    await page.goto('/login');

    // Type the whole login with the keyboard only (no mouse interaction)
    await page.getByLabel('Username').focus();
    await page.keyboard.type(ADMIN.username);
    await page.keyboard.press('Tab');
    await expect(page.getByLabel('Password')).toBeFocused();
    await page.keyboard.type(ADMIN.password);

    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeFocused();

    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/dashboard$/, { timeout: 15_000 });
  });

  test('prefers-reduced-motion disables animation and transitions', async ({ page }) => {
    await login(page, ADMIN);
    await page.emulateMedia({ reducedMotion: 'reduce' });

    // Computed values on a real interactive element honour the media query
    const duration = await page.evaluate(() => {
      const btn = document.querySelector('.btn, .nav-item, .panel') as HTMLElement | null;
      if (!btn) return null;
      const style = getComputedStyle(btn);
      return {
        transition: style.transitionDuration,
        animation: style.animationDuration,
      };
    });
    expect(duration).not.toBeNull();
    // Browsers serialise durations in seconds (0.01ms -> "1e-05s")
    expect(parseFloat(duration?.transition ?? '9')).toBeLessThanOrEqual(0.001);
    expect(parseFloat(duration?.animation ?? '9')).toBeLessThanOrEqual(0.001);

    // And the stylesheet actually declares the rule (not a one-off override)
    const hasRule = await page.evaluate(() => {
      for (const sheet of Array.from(document.styleSheets)) {
        try {
          for (const rule of Array.from(sheet.cssRules ?? [])) {
            if (
              rule instanceof CSSMediaRule &&
              rule.conditionText?.includes('prefers-reduced-motion') &&
              rule.cssText.includes('transition-duration')
            ) {
              return true;
            }
          }
        } catch {
          // cross-origin sheets are irrelevant to the app bundle
        }
      }
      return false;
    });
    expect(hasRule, 'a prefers-reduced-motion rule must exist in the stylesheets').toBe(true);
  });

  test('print media hides application chrome and renders a white invoice', async ({
    page,
  }) => {
    await login(page, ADMIN);
    await page.emulateMedia({ media: 'print' });

    await expect(page.locator('.sidebar')).toBeHidden();
    await expect(page.locator('.topbar')).toBeHidden();
    await expect(page.locator('.status-bar')).toBeHidden();

    const background = await page.evaluate(
      () => getComputedStyle(document.body).backgroundColor,
    );
    expect(background).toBe('rgb(255, 255, 255)');
    await page.emulateMedia({ media: 'screen' });
  });

  test('drawer traps focus and closes on Escape', async ({ page }) => {
    // STAFF owns the create-order drawer (ADMIN is spec-barred from it)
    await login(page, STAFF);
    await page.locator('.sidebar').getByRole('link', { name: 'Orders', exact: true }).click();
    await page.getByRole('button', { name: 'New order' }).first().click();

    const drawer = page.getByRole('dialog');
    await expect(drawer).toBeVisible();
    await expect(drawer).toHaveAttribute('aria-modal', 'true');

    // Focus starts inside the drawer (focus trap initialises on open)
    const insideDrawer = await page.evaluate(
      () => !!document.activeElement?.closest('[role="dialog"]'),
    );
    expect(insideDrawer).toBe(true);

    // Tab repeatedly: focus must never escape the dialog
    for (let i = 0; i < 15; i += 1) {
      await page.keyboard.press('Tab');
      const escaped = await page.evaluate(
        () =>
          document.activeElement instanceof HTMLElement &&
          !document.activeElement.closest('[role="dialog"]'),
      );
      expect(escaped, `focus escaped the drawer after ${i + 1} tabs`).toBe(false);
    }

    // Escape closes the dialog
    await page.keyboard.press('Escape');
    await expect(drawer).toHaveCount(0);
  });
});
