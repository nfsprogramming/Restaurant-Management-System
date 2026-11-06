import 'dotenv/config';

/**
 * Runs once before the test suite. Seeds the database (idempotent,
 * non-destructive) when a reachable DATABASE_URL is configured.
 * Failures only warn — DB-dependent tests detect reachability and skip.
 */
export default async function globalSetup(): Promise<void> {
  if (!process.env.DATABASE_URL) {
    console.warn('[global-setup] DATABASE_URL not set — skipping seed');
    return;
  }
  try {
    const { runSeed } = await import('../prisma/seed.js');
    const { prisma } = await import('../src/config/database.js');
    try {
      await runSeed();
      console.log('[global-setup] database seeded');
    } finally {
      await prisma.$disconnect().catch(() => undefined);
    }
  } catch (err) {
    console.warn('[global-setup] seed skipped:', err instanceof Error ? err.message : err);
  }
}
