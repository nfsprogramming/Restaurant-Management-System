import { expect, request, test } from '@playwright/test';
import { ADMIN, CUSTOMER, STAFF, login, sessionToken } from './helpers';

/**
 * Novelty 4 — Smart Table Allocation, end to end against the REAL stack.
 *
 * The workflow mirrors how staff actually use it:
 *   sign in → open the Digital Twin → open a table → read suitability →
 *   confirm through the EXISTING authoritative path (create order) →
 *   watch the recommendation change because the table is now taken.
 *
 * No mocked data: every assertion reads the deployed backend.
 */

const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:8080';

/**
 * Self-sufficient fixture: earlier specs (order flows, realtime) leave PENDING
 * orders that occupy every table, and `button.floor-table--available` / the
 * recommendation list simply do not exist on a fully occupied floor. Each spec
 * file must establish its own preconditions instead of inheriting residue, so
 * this suite releases the floor before it runs and works standalone or in any
 * order. A fast, explicit precondition check replaces the cryptic locator
 * timeouts a missing tile would otherwise produce.
 */
test.beforeAll(async () => {
  const ctx = await request.newContext({ baseURL: BASE });
  try {
    const login = await ctx.post('/api/v1/auth/login', { data: ADMIN });
    if (login.status() !== 200) throw new Error(`fixture login failed: ${login.status()}`);
    const raw = (await login.json()) as { token?: string; data?: { token?: string } };
    const token = raw.data?.token ?? raw.token;
    if (!token) throw new Error('fixture login returned no token');
    const headers = { Authorization: `Bearer ${token}` };

    // 1. Release orders that keep tables busy (ignore rows that refuse the
    //    transition - COMPLETED/PAID orders do not hold tables anyway).
    const orders = await ctx.get('/api/v1/orders', { headers });
    if (orders.status() === 200) {
      const list = (await orders.json()) as { orderId: string; status: string }[];
      for (const order of list) {
        if (['PENDING', 'PREPARING', 'READY', 'SERVED'].includes(order.status)) {
          await ctx.put(`/api/v1/orders/${order.orderId}/status`, {
            headers,
            data: { status: 'CANCELLED' },
          });
        }
      }
    }

    // 2. Restore an offerable floor.
    const tables = await ctx.get('/api/v1/tables', { headers });
    if (tables.status() !== 200) throw new Error(`fixture could not list tables: ${tables.status()}`);
    for (const table of (await tables.json()) as { tableNumber: number; status: string }[]) {
      if (table.status !== 'AVAILABLE') {
        await ctx.put(`/api/v1/tables/${table.tableNumber}/status`, {
          headers,
          data: { status: 'AVAILABLE' },
        });
      }
    }

    // 3. Fail fast with a real reason if the floor is still not offerable.
    const probe = await ctx.get('/api/v1/tables/allocation?partySize=2', { headers });
    const body = (await probe.json()) as { recommendations?: unknown[] };
    if (probe.status() !== 200 || !body.recommendations || body.recommendations.length === 0) {
      throw new Error(
        `table-allocation fixture precondition failed: status=${probe.status()} recommendations=${body.recommendations?.length}`,
      );
    }
  } finally {
    await ctx.dispose();
  }
});

test.describe('smart table allocation (Novelty 4)', () => {
  test('suitability is explained per table and never auto-assigns', async ({ page }) => {
    await login(page, STAFF);
    await page.goto('/digital-twin');

    const panel = page.locator('section[aria-label="Smart table allocation"]');

    // Open an AVAILABLE table straight from the floor map. The panel lives in
    // the table detail drawer, so it only exists once a table is selected.
    const availableTile = page.locator('button.floor-table--available').first();
    await expect(availableTile).toBeVisible();
    await availableTile.click();

    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(panel).toBeVisible();
    await expect(panel.getByText('Smart table allocation')).toBeVisible();

    // Every recommendation carries a human explanation, never a bare score.
    const rows = panel.locator('.alloc-row');
    await expect(rows.first()).toBeVisible();
    await expect(panel.locator('.alloc-reasons li').first()).toBeVisible();
    await expect(panel.getByText(/suitable table/)).toBeVisible();

    // The method disclosure states there is no opaque score and that
    // reservation conflict detection is unsupported (honest, not invented).
    await panel.locator('summary', { hasText: 'How this was decided' }).click();
    await expect(panel.getByText('none — no opaque score is produced')).toBeVisible();
    await expect(panel.getByText('NOT_SUPPORTED').first()).toBeVisible();

    // Read-only: the allocation surface must expose no assignment control.
    await expect(page.getByRole('button', { name: /^Assign/ })).toHaveCount(0);
  });

  test('party size filters candidates by real capacity', async ({ page }) => {
    await login(page, STAFF);
    await page.goto('/digital-twin');

    const tile = page.locator('button.floor-table--available').first();
    await tile.click();

    const panel = page.locator('section[aria-label="Smart table allocation"]');
    const party = panel.getByLabel('Party size');
    await party.fill('6');
    await party.press('Enter');

    // Only tables that can physically seat six are recommended, and each
    // advertised capacity must be >= 6 (verified from the row text).
    // Scope to the RECOMMENDATION list: the rejected list also renders
    // .alloc-row elements (inside a collapsed <details>), and those are
    // precisely the tables that failed the capacity constraint.
    await expect(panel.locator('.alloc-row').first()).toBeVisible();
    const capacities = await panel
      .locator('.alloc-list')
      .first()
      .locator('.alloc-row__cap')
      .allTextContents();
    expect(capacities.length).toBeGreaterThan(0);
    for (const text of capacities) {
      const capacity = Number(text.replace(/\D+/g, ''));
      expect(capacity).toBeGreaterThanOrEqual(6);
    }
  });

  test('a table stops being recommended once an order claims it', async ({ page }) => {
    await login(page, STAFF);

    // Ask the backend which table it recommends for a party of two.
    const token = await sessionToken(page);
    const before = await page.request.get(`${BASE}/api/v1/tables/allocation?partySize=2`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(before.status()).toBe(200);
    const payload = (await before.json()) as {
      recommendations: { tableNumber: number }[];
    };
    const target = payload.recommendations[0]?.tableNumber;
    expect(target).toBeDefined();

    // Confirm through the EXISTING authoritative path (not the panel).
    const menu = await page.request.get(`${BASE}/api/v1/menu`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const items = (await menu.json()) as { id: number; available: boolean }[];
    const food = items.find((item) => item.available);
    expect(food).toBeDefined();

    const created = await page.request.post(`${BASE}/api/v1/orders`, {
      headers: { Authorization: `Bearer ${token}` },
      data: { tableNumber: target, items: [{ foodId: food!.id, quantity: 1 }] },
    });
    expect(created.status()).toBe(200);

    // The recommendation must now exclude it, and explain the occupied table.
    const after = await page.request.get(`${BASE}/api/v1/tables/allocation?partySize=2`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const updated = (await after.json()) as {
      recommendations: { tableNumber: number }[];
      rejected: { tableNumber: number; currentOrder: { orderId: string } | null }[];
    };

    expect(updated.recommendations.map((r) => r.tableNumber)).not.toContain(target);
    const rejected = updated.rejected.find((r) => r.tableNumber === target);
    expect(rejected?.currentOrder?.orderId).toBeTruthy();

    // Cleanup: release the table so the suite leaves the floor as it found it.
    const orders = await page.request.get(`${BASE}/api/v1/orders`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const list = (await orders.json()) as { orderId: string; tableNumber: number; status: string }[];
    const mine = list.find((o) => o.tableNumber === target && o.status !== 'CANCELLED');
    if (mine) {
      await page.request.put(`${BASE}/api/v1/orders/${mine.orderId}/status`, {
        headers: { Authorization: `Bearer ${token}` },
        data: { status: 'CANCELLED' },
      });
    }
    await page.request.put(`${BASE}/api/v1/tables/${target}/status`, {
      headers: { Authorization: `Bearer ${token}` },
      data: { status: 'AVAILABLE' },
    });
  });

  test('allocation is staff-only (CUSTOMER is refused)', async ({ page }) => {
    await login(page, CUSTOMER);
    const token = await sessionToken(page);

    const response = await page.request.get(`${BASE}/api/v1/tables/allocation?partySize=2`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(response.status()).toBe(403);
  });

  test('ADMIN sees the same advisory panel with full visibility', async ({ page }) => {
    await login(page, ADMIN);
    await page.goto('/digital-twin');

    const tile = page.locator('button.floor-table').first();
    await tile.click();

    const panel = page.locator('section[aria-label="Smart table allocation"]');
    await expect(panel).toBeVisible();
    await expect(panel.locator('.alloc-row, .alloc-empty').first()).toBeVisible();
  });
});