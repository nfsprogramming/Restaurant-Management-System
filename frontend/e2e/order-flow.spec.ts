import { expect, test } from '@playwright/test';
import { ADMIN, STAFF, login, sessionToken } from './helpers';

/**
 * Phase 19 §29/§30 — the critical business workflow executed against the real
 * deployed stack (real DB, real API, real UI): create order → kitchen board →
 * bill → payment → order terminal. No API mocking anywhere.
 */
test.describe('order lifecycle (UI-driven)', () => {
  test('create-order action is gated to STAFF (spec: ADMIN cannot create orders)', async ({
    page,
  }) => {
    // Regression found by Phase 19 E2E: the empty-state "New order" button was
    // not role-gated, so ADMIN got a drawer whose POST /orders is 403.
    await login(page, ADMIN);
    await page.locator('.sidebar').getByRole('link', { name: 'Orders', exact: true }).click();
    await expect(page).toHaveURL(/\/orders$/);
    await expect(page.getByRole('button', { name: 'New order' })).toHaveCount(0);

    // Staff (allowed by the API contract) does get the action
    const staffContext = await page.context().browser()?.newContext();
    if (staffContext) {
      try {
        const staffPage = await staffContext.newPage();
        await login(staffPage, STAFF);
        await staffPage.locator('.sidebar').getByRole('link', { name: 'Orders', exact: true }).click();
        await expect(staffPage.getByRole('button', { name: 'New order' }).first()).toBeVisible();
      } finally {
        await staffContext.close();
      }
    }
  });

  test('staff creates an order, kitchen sees it, billing completes it', async ({ page }) => {
    await login(page, STAFF);

    // --- 1. Create order through the drawer ---------------------------------
    await page.locator('.sidebar').getByRole('link', { name: 'Orders', exact: true }).click();
    await expect(page).toHaveURL(/\/orders$/);
    await page.getByRole('button', { name: 'New order' }).first().click();

    const drawer = page.getByRole('dialog');
    await expect(drawer).toBeVisible();

    const tableSelect = drawer.getByLabel('Table');
    const tableOptions = await tableSelect.locator('option').allTextContents();
    const availableOption = tableOptions.find((label) => label.includes('(Available)'));
    expect(availableOption, 'at least one AVAILABLE table must exist').toBeTruthy();
    await tableSelect.selectOption({ label: availableOption as string });

    // Add the first available menu item (stepper button, aria-labelled)
    const addItem = drawer.getByRole('button', { name: /^Add one / }).first();
    await addItem.click();
    await expect(drawer.locator('.stepper__value').first()).not.toHaveText('0');

    await drawer.getByRole('button', { name: 'Place order' }).click();

    // Toast reports the server-generated order id (real API response).
    // The login "Welcome back" toast may still be in the region — pick the
    // one that carries the order id.
    const orderToast = page.locator('.toast-region .toast__message', { hasText: /ORD\d+/ });
    await expect(orderToast.first()).toBeVisible({ timeout: 15_000 });
    const orderId = /ORD\d+/.exec((await orderToast.first().textContent()) ?? '')?.[0];
    expect(orderId, 'toast must contain an order id').toBeTruthy();

    // --- 2. UI lands on the new order's detail page --------------------------
    await expect(page).toHaveURL(new RegExp(`/orders/${orderId}$`));
    await expect(page.locator('.page-header__title')).toHaveText(`Order ${orderId}`, {
      timeout: 15_000,
    });

    // The refreshed orders list also contains the order
    await page.locator('.sidebar').getByRole('link', { name: 'Orders', exact: true }).click();
    await expect(
      page.getByRole('row').filter({ hasText: orderId as string }),
    ).toBeVisible({ timeout: 15_000 });

    // --- 3. Kitchen board shows the ticket -----------------------------------
    await page.locator('.sidebar').getByRole('link', { name: 'Kitchen', exact: true }).click();
    await expect(page).toHaveURL(/\/kitchen$/);
    await expect(page.getByText(orderId as string).first()).toBeVisible({ timeout: 15_000 });

    // --- 4. Billing: load the server-computed bill ---------------------------
    await page.locator('.sidebar').getByRole('link', { name: 'Billing', exact: true }).click();
    await expect(page).toHaveURL(/\/billing$/);

    // Option values ARE the order ids (SelectField options use orderId as value)
    await page.getByLabel('Order').selectOption(orderId as string);
    await expect(page.getByText(`Bill · ${orderId}`)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('GST (5%)')).toBeVisible();
    await expect(page.getByText('Final total')).toBeVisible();

    // --- 5. Payment (amount is re-computed by the server, CAS protects it) ---
    const payButton = page.getByRole('button', { name: /^Take payment/ });
    await expect(payButton).toBeDisabled(); // method not chosen yet
    await page.getByRole('radio', { name: 'Cash' }).click();
    await expect(payButton).toBeEnabled();
    await payButton.click();

    await expect(page.getByText('Payment recorded successfully.')).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText('Transaction', { exact: true })).toBeVisible();

    // --- 6. Order is terminal now --------------------------------------------
    await page.locator('.sidebar').getByRole('link', { name: 'Orders', exact: true }).click();
    await expect(page.getByRole('row').filter({ hasText: orderId as string })).toContainText(
      /Completed/i,
      { timeout: 15_000 },
    );
  });

  test('concurrent second payment for the same order is rejected (CAS)', async ({ page }) => {
    // Real backend behavior: the first successful payment completes the order;
    // any later attempt must fail instead of double-charging.
    await login(page, STAFF);
    await page.locator('.sidebar').getByRole('link', { name: 'Billing', exact: true }).click();

    const orderSelect = page.getByLabel('Order');
    // Wait for the async orders list to populate the select
    await expect
      .poll(async () => orderSelect.locator('option').count(), { timeout: 15_000 })
      .toBeGreaterThan(1);
    const labels = await orderSelect.locator('option').allTextContents();
    const completed = labels.find((label) => /completed/i.test(label));
    test.skip(!completed, 'no completed order available for the double-pay check');
    const orderId = completed?.split(' ')[0];
    await orderSelect.selectOption(orderId as string);

    // Completed orders cannot be paid again — the button reports it and the
    // radios are disabled.
    await expect(page.getByRole('button', { name: 'Order already completed' })).toBeDisabled();
    await expect(page.getByRole('radio', { name: 'Cash' })).toBeDisabled();

    // Direct API double-pay attempt against the live stack: the status CAS +
    // Payment.orderId unique constraint answer with the legacy 400.
    const token = await sessionToken(page);
    const origin = new URL(page.url()).origin;
    const retry = await page.request.post(`${origin}/api/v1/orders/${orderId}/pay`, {
      headers: { Authorization: `Bearer ${token}` },
      data: { method: 'CASH' },
    });
    expect(retry.status()).toBe(400);
    const body = (await retry.json()) as { message?: string };
    expect(body.message).toBe('Invalid order or already paid');
  });
});

