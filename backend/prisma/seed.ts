import 'dotenv/config';
import { pathToFileURL } from 'node:url';
import { prisma } from '../src/config/database.js';
import { hashPassword } from '../src/utils/password.js';
import { syncSequence } from '../src/utils/sequence.js';

const SEED_USERS = [
  { id: 1, username: 'admin', password: process.env.SEED_ADMIN_PASSWORD || 'admin123', role: 'ADMIN' as const },
  { id: 2, username: 'staff', password: process.env.SEED_STAFF_PASSWORD || 'staff123', role: 'STAFF' as const },
  { id: 4, username: 'customer', password: process.env.SEED_CUSTOMER_PASSWORD || 'customer123', role: 'CUSTOMER' as const },
];

const SEED_MENU = [
  { id: 101, name: 'Chicken Biriyani', category: 'Main Course', price: 180, available: true },
  { id: 102, name: 'Fried Rice', category: 'Main Course', price: 140, available: true },
  { id: 103, name: 'Paneer Butter Masala', category: 'Main Course', price: 160, available: true },
  { id: 104, name: 'Chicken 65', category: 'Starter', price: 150, available: true },
  { id: 105, name: 'French Fries', category: 'Starter', price: 100, available: true },
  { id: 106, name: 'Fresh Lime', category: 'Beverage', price: 60, available: true },
  { id: 107, name: 'Coke', category: 'Beverage', price: 50, available: true },
];

const SEED_TABLES = [
  { tableNumber: 1, capacity: 2, status: 'AVAILABLE' as const },
  { tableNumber: 2, capacity: 2, status: 'OCCUPIED' as const },
  { tableNumber: 3, capacity: 4, status: 'AVAILABLE' as const },
  { tableNumber: 4, capacity: 4, status: 'RESERVED' as const },
  { tableNumber: 5, capacity: 4, status: 'AVAILABLE' as const },
  { tableNumber: 6, capacity: 4, status: 'AVAILABLE' as const },
  { tableNumber: 7, capacity: 6, status: 'AVAILABLE' as const },
  { tableNumber: 8, capacity: 6, status: 'AVAILABLE' as const },
  { tableNumber: 9, capacity: 6, status: 'AVAILABLE' as const },
  { tableNumber: 10, capacity: 6, status: 'AVAILABLE' as const },
];

/**
 * Idempotent, non-destructive seed:
 * - upserts never overwrite existing rows (update: {})
 * - passwords are bcrypt hashes of the known Java demo credentials
 *   (Java stored plaintext — documented deliberate change)
 */
export async function runSeed(): Promise<void> {
  if (
    process.env.NODE_ENV === 'production' &&
    !(process.env.SEED_ADMIN_PASSWORD && process.env.SEED_STAFF_PASSWORD && process.env.SEED_CUSTOMER_PASSWORD)
  ) {
    throw new Error('Set SEED_ADMIN_PASSWORD, SEED_STAFF_PASSWORD and SEED_CUSTOMER_PASSWORD before seeding production');
  }
  for (const user of SEED_USERS) {
    await prisma.user.upsert({
      where: { username: user.username },
      update: {},
      create: { ...user, password: await hashPassword(user.password) },
    });
  }

  for (const item of SEED_MENU) {
    await prisma.menuItem.upsert({ where: { id: item.id }, update: {}, create: item });
  }

  for (const table of SEED_TABLES) {
    await prisma.restaurantTable.upsert({
      where: { tableNumber: table.tableNumber },
      update: {},
      create: table,
    });
  }

  await syncSequence('User', 'id');
  await syncSequence('MenuItem', 'id');
}

const invokedDirectly =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) {
  runSeed()
    .then(async () => {
      console.log('Seed complete: 3 users, 7 menu items, 10 tables.');
      await prisma.$disconnect();
      process.exit(0);
    })
    .catch(async (err: unknown) => {
      console.error('Seed failed:', err);
      await prisma.$disconnect().catch(() => undefined);
      process.exit(1);
    });
}
