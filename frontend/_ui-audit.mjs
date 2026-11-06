/**
 * UI audit capture — signs in and screenshots every staff page at desktop and
 * mobile widths so the interface can be reviewed visually rather than assumed.
 *
 * Usage: node _ui-audit.mjs
 */
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:8080';
const OUT = 'ui-audit';
mkdirSync(OUT, { recursive: true });

const PAGES = [
  { name: 'login', path: '/login', auth: false },
  { name: 'dashboard', path: '/dashboard' },
  { name: 'orders', path: '/orders' },
  { name: 'kitchen', path: '/kitchen' },
  { name: 'tables', path: '/tables' },
  { name: 'menu', path: '/menu' },
  { name: 'billing', path: '/billing' },
  { name: 'reports', path: '/reports' },
  { name: 'notifications', path: '/notifications' },
  { name: 'users', path: '/users' },
  { name: 'digital-twin', path: '/digital-twin' },
];

const browser = await chromium.launch();

async function shoot(width, height, tag, authed) {
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();

  if (authed) {
    await page.goto(`${BASE}/login`);
    await page.getByLabel('Username').fill('admin');
    await page.getByLabel('Password').fill('admin123');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 15000 });
  }

  for (const target of PAGES) {
    if (authed && target.auth === false) continue;
    await page.goto(`${BASE}${target.path}`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${OUT}/${tag}-${target.name}.png`, fullPage: true });
    console.log(`captured ${tag}-${target.name}`);
  }

  await context.close();
}

await shoot(1440, 900, 'desktop', true);
await shoot(390, 844, 'mobile', true);

await browser.close();
console.log('done');