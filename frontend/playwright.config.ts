import { defineConfig } from '@playwright/test';

/**
 * E2E browser tests — Phase 19 §29/§30.
 *
 * These run against a REAL deployed stack (production container build), not a
 * mocked backend. Start the stack first:
 *
 *   docker compose -f deploy/docker-compose.yml -f deploy/docker-compose.local.yml \
 *     --env-file deploy/.env.local up -d
 *   docker compose ... --profile ops run --rm migrate        # migrations
 *   docker compose ... --profile ops run --rm migrate npx tsx prisma/seed.ts
 *   node deploy/smoke.mjs --base http://localhost:8080 --user admin --pass <pw>
 *   cd frontend && npm run test:e2e
 *
 * Override the target with E2E_BASE_URL (staging/production).
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 12_000 },
  // Shared database + serial realtime assertions => one worker keeps results
  // deterministic and avoids two specs fighting over the same tables.
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  outputDir: './test-results',
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:8080',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
    actionTimeout: 15_000,
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
});
