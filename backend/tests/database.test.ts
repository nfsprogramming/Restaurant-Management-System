import { describe, expect, it } from 'vitest';
import { pingDatabase, prisma } from '../src/config/database.js';
import { runSeed } from '../prisma/seed.js';

const ready = await pingDatabase(4000);
const describeDb = ready ? describe : describe.skip;

if (!ready) {
  console.warn('[tests] DATABASE_URL unreachable — database tests SKIPPED');
}

describeDb('database (requires a reachable DATABASE_URL)', () => {
  it('executes a simple query', async () => {
    expect(await pingDatabase()).toBe(true);
  });

  it('seeded users exist with bcrypt hashes — never plaintext', async () => {
    const admin = await prisma.user.findUnique({
      where: { username: 'admin' },
      select: { password: true, role: true, id: true },
    });
    expect(admin).not.toBeNull();
    expect(admin?.password).toMatch(/^\$2[aby]\$/);
    expect(admin?.password).not.toBe('admin123');
    expect(admin?.role).toBe('ADMIN');
    expect(admin?.id).toBe(1);
  });

  it('seeded the known menu items and tables', async () => {
    // Count seeded subsets (not global totals): Phase 4 test files create
    // extra rows and clean them up, but this must stay order-independent.
    const menuCount = await prisma.menuItem.count({ where: { id: { in: [101, 102, 103, 104, 105, 106, 107] } } });
    const tableCount = await prisma.restaurantTable.count({ where: { tableNumber: { in: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] } } });
    const userCount = await prisma.user.count({ where: { username: { in: ['admin', 'staff', 'NFS', 'customer'] } } });
    expect(menuCount).toBe(7);
    expect(tableCount).toBe(10);
    expect(userCount).toBe(4);
  });

  it('seed is idempotent (re-running does not duplicate or overwrite)', async () => {
    const before = {
      users: await prisma.user.count(),
      menu: await prisma.menuItem.count(),
      tables: await prisma.restaurantTable.count(),
    };
    await runSeed();
    const after = {
      users: await prisma.user.count(),
      menu: await prisma.menuItem.count(),
      tables: await prisma.restaurantTable.count(),
    };
    expect(after).toEqual(before);
  });

  it('sequences were advanced past the seeded ids', async () => {
    const created = await prisma.user.create({
      data: { username: 'sequence-check-tmp', password: 'irrelevant', role: 'CUSTOMER' },
    });
    try {
      expect(created.id).toBeGreaterThan(4);
    } finally {
      await prisma.user.delete({ where: { id: created.id } });
    }
  });
});
