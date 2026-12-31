import { afterAll, describe, expect, it } from 'vitest';
import { pingDatabase, prisma } from '../src/config/database.js';

const ready = await pingDatabase(4000);
const describeDb = ready ? describe : describe.skip;

if (!ready) {
  console.warn('[tests] DATABASE_URL unreachable — DB integrity tests SKIPPED');
}

const ORDER_ID = 'P4-INTEGRITY-1';
const TEMP_TABLE = 95;
const TEMP_MENU_ID = 9651;

describeDb('database integrity (FK rules, decimal, unique) — migration audit §35', () => {
  afterAll(async () => {
    await prisma.orderItem.deleteMany({ where: { orderId: ORDER_ID } });
    await prisma.payment.deleteMany({ where: { orderId: ORDER_ID } });
    await prisma.order.deleteMany({ where: { orderId: ORDER_ID } });
    await prisma.menuItem.deleteMany({ where: { id: TEMP_MENU_ID } });
    await prisma.restaurantTable.deleteMany({ where: { tableNumber: TEMP_TABLE } });
    await prisma.user.deleteMany({ where: { username: 'p4int-dup' } });
  });

  it('deleting a menu item SetNulls its order items but keeps the snapshot columns', async () => {
    await prisma.menuItem.create({ data: { id: TEMP_MENU_ID, name: 'Snapshot Food', category: 'Snacks', price: 42.5 } });
    await prisma.order.create({ data: { orderId: ORDER_ID, tableNumber: 1 } });
    await prisma.orderItem.create({
      data: {
        orderId: ORDER_ID,
        foodItemId: TEMP_MENU_ID,
        itemName: 'Snapshot Food',
        itemCategory: 'Snacks',
        itemPrice: 42.5,
        quantity: 2,
        subtotal: 85,
      },
    });

    await prisma.menuItem.delete({ where: { id: TEMP_MENU_ID } });

    const item = await prisma.orderItem.findFirst({ where: { orderId: ORDER_ID } });
    expect(item).not.toBeNull();
    expect(item!.foodItemId).toBeNull();
    expect(item!.itemName).toBe('Snapshot Food');
    expect(item!.itemCategory).toBe('Snacks');
    expect(Number(item!.itemPrice)).toBe(42.5);
    expect(Number(item!.subtotal)).toBe(85);
  });

  it('deleting an order cascades to its order items', async () => {
    await prisma.orderItem.createMany({
      data: [
        {
          orderId: ORDER_ID,
          itemName: 'Cascade A',
          itemCategory: 'Snacks',
          itemPrice: 10,
          quantity: 1,
          subtotal: 10,
        },
        {
          orderId: ORDER_ID,
          itemName: 'Cascade B',
          itemCategory: 'Snacks',
          itemPrice: 20,
          quantity: 1,
          subtotal: 20,
        },
      ],
    });

    await prisma.order.delete({ where: { orderId: ORDER_ID } });
    const remaining = await prisma.orderItem.count({ where: { orderId: ORDER_ID } });
    expect(remaining).toBe(0);
  });

  it('a table with orders cannot be deleted (Restrict → dependency conflict)', async () => {
    await prisma.restaurantTable.create({ data: { tableNumber: TEMP_TABLE, capacity: 2 } });
    await prisma.order.create({ data: { orderId: ORDER_ID, tableNumber: TEMP_TABLE } });

    await expect(prisma.restaurantTable.delete({ where: { tableNumber: TEMP_TABLE } })).rejects.toMatchObject({
      code: expect.stringMatching(/^P20(03|14)$/),
    });
  });

  it('prices round-trip through Decimal(10,2) without floating-point drift', async () => {
    await prisma.menuItem.create({ data: { id: TEMP_MENU_ID, name: 'Decimal Check', category: 'Snacks', price: 99.99 } });
    const row = await prisma.menuItem.findUnique({ where: { id: TEMP_MENU_ID } });
    expect(Number(row!.price)).toBe(99.99);

    await prisma.menuItem.update({ where: { id: TEMP_MENU_ID }, data: { price: 180.55 } });
    const updated = await prisma.menuItem.findUnique({ where: { id: TEMP_MENU_ID } });
    expect(Number(updated!.price)).toBe(180.55);
  });

  it('username uniqueness is enforced by the database (P2002), not just the app', async () => {
    await expect(
      prisma.user.create({ data: { username: 'admin', password: 'x', role: 'CUSTOMER' } }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('a new user id is auto-generated past the seed range', async () => {
    const created = await prisma.user.create({
      data: { username: 'p4int-dup', password: 'irrelevant', role: 'CUSTOMER' },
    });
    expect(created.id).toBeGreaterThan(4);
  });
});
