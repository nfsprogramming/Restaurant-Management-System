import { prisma } from '../config/database.js';

/**
 * Keep a Postgres serial sequence ahead of explicitly-created ids.
 * Only needed for autoincrement primary keys (User.id, MenuItem.id).
 * Uses static table/pk identifiers (never client input).
 */
export async function syncSequence(table: string, primaryKey: string): Promise<void> {
  const rows = await prisma.$queryRawUnsafe<{ name: string | null }[]>(
    `SELECT pg_get_serial_sequence('"${table}"', '${primaryKey}') AS name`,
  );
  const sequence = rows[0]?.name;
  if (!sequence) return;
  await prisma.$queryRawUnsafe(
    `SELECT setval($1::regclass, (SELECT COALESCE(MAX("${primaryKey}"), 0) FROM "${table}"), (SELECT COUNT(*) > 0 FROM "${table}"))`,
    sequence,
  );
}
