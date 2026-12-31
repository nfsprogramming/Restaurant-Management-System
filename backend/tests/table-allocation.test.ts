import { describe, expect, it } from 'vitest';
import {
  ALLOCATION_METHOD,
  evaluateTable,
  getAllocation,
  getTableAllocation,
  rankCandidates,
  summarise,
  type AllocationCandidate,
} from '../src/services/table-allocation.service.js';
import type { TableRecord } from '../src/repositories/table.repository.js';
import { prisma } from '../src/config/database.js';
import * as orderService from '../src/services/order.service.js';
import * as orderRepo from '../src/repositories/order.repository.js';
import { pingDatabase } from '../src/config/database.js';

// Live sections hit PostgreSQL through getAllocation/prisma; the pure
// evaluateTable/rank/summarise suites above stay runnable without a database.
const ready = await pingDatabase(4000);
const describeDb = ready ? describe : describe.skip;

if (!ready) {
  console.warn('[tests] DATABASE_URL unreachable — table-allocation live checks SKIPPED');
}

/** Sentinel used to force a transaction rollback (no residue for parallel suites). */
class RollbackSignal extends Error {
  constructor() {
    super('ROLLBACK_SIGNAL');
  }
}

const table = (over: Partial<TableRecord> = {}): TableRecord => ({
  tableNumber: 1,
  capacity: 4,
  status: 'AVAILABLE',
  ...over,
});

const partyOf = (candidate: AllocationCandidate, code: string) =>
  candidate.constraints.find((constraint) => constraint.code === code);

describe('evaluateTable — hard constraints', () => {
  it('rejects a table whose capacity is smaller than the party (HARD)', () => {
    const candidate = evaluateTable(table({ capacity: 2 }), 3, undefined);

    expect(candidate.valid).toBe(false);
    expect(partyOf(candidate, 'CAPACITY_FITS')?.passed).toBe(false);
    expect(candidate.availability).toBe('UNAVAILABLE');
    expect(candidate.reasons.map((r) => r.code)).toContain('CAPACITY_TOO_SMALL');
  });

  it('accepts a table whose capacity equals the party (exact fit)', () => {
    const candidate = evaluateTable(table({ capacity: 4 }), 4, undefined);

    expect(candidate.valid).toBe(true);
    expect(candidate.seatsSpare).toBe(0);
    expect(candidate.reasons.map((r) => r.code)).toContain('EXACT_FIT');
  });

  it('rejects a table that is RESERVED (manual hold, no booking record)', () => {
    const candidate = evaluateTable(table({ status: 'RESERVED' }), 2, undefined);

    expect(candidate.valid).toBe(false);
    expect(partyOf(candidate, 'TABLE_AVAILABLE')?.passed).toBe(false);
    expect(candidate.availability).toBe('RESERVED');
  });

  it('rejects an AVAILABLE table that still carries an ACTIVE order (order beats status column)', () => {
    const candidate = evaluateTable(table({ status: 'AVAILABLE' }), 2, {
      orderId: 'ORD1042',
      tableNumber: 1,
      status: 'PREPARING',
    });

    expect(candidate.valid).toBe(false);
    expect(partyOf(candidate, 'NO_ACTIVE_ORDER')?.passed).toBe(false);
    expect(candidate.availability).toBe('OCCUPIED');
    expect(candidate.currentOrder?.orderId).toBe('ORD1042');
  });

  it.each(['PENDING', 'PREPARING', 'READY', 'SERVED'] as const)(
    'treats %s as occupying the table',
    (status) => {
      const candidate = evaluateTable(table(), 2, { orderId: 'ORD1', tableNumber: 1, status });
      expect(candidate.availability).toBe('OCCUPIED');
      expect(candidate.valid).toBe(false);
    },
  );

  it('reports AVAILABLE_NOW only when status, capacity and order state all agree', () => {
    const candidate = evaluateTable(table({ capacity: 6 }), 4, undefined);

    expect(candidate.availability).toBe('AVAILABLE_NOW');
    expect(candidate.seatsSpare).toBe(2);
    expect(candidate.constraints.every((constraint) => constraint.passed)).toBe(true);
  });
});

describe('ranking — deterministic, no score', () => {
  const candidates = [
    evaluateTable(table({ tableNumber: 9, capacity: 8 }), 4, undefined),
    evaluateTable(table({ tableNumber: 2, capacity: 6 }), 4, undefined),
    evaluateTable(table({ tableNumber: 5, capacity: 4 }), 4, undefined),
    evaluateTable(table({ tableNumber: 1, capacity: 2 }), 4, undefined),
  ];

  it('orders by tightest capacity fit, then table number', () => {
    const { recommendations } = rankCandidates(candidates);

    expect(recommendations.map((c) => c.tableNumber)).toEqual([5, 2, 9]);
    expect(recommendations.map((c) => c.seatsSpare)).toEqual([0, 2, 4]);
  });

  it('is reproducible for equal capacity (table-number tiebreak)', () => {
    const tied = [
      evaluateTable(table({ tableNumber: 7, capacity: 4 }), 2, undefined),
      evaluateTable(table({ tableNumber: 3, capacity: 4 }), 2, undefined),
      evaluateTable(table({ tableNumber: 5, capacity: 4 }), 2, undefined),
    ];

    expect(rankCandidates(tied).recommendations.map((c) => c.tableNumber)).toEqual([3, 5, 7]);
    expect(rankCandidates([...tied].reverse()).recommendations.map((c) => c.tableNumber)).toEqual([3, 5, 7]);
  });

  it('never emits a numeric score', () => {
    const { recommendations } = rankCandidates(candidates);
    for (const candidate of recommendations) {
      expect(candidate).not.toHaveProperty('score');
    }
    expect(ALLOCATION_METHOD.ranking).toMatch(/no weights/);
  });

  it('partitions rejected tables out of the recommendation list', () => {
    const { recommendations, rejected } = rankCandidates(candidates);

    expect(recommendations.every((c) => c.valid)).toBe(true);
    expect(rejected.every((c) => !c.valid)).toBe(true);
    expect(rejected.map((c) => c.tableNumber)).toEqual([1]);
  });
});

describe('summary', () => {
  it('counts rejections by cause without double counting', () => {
    const candidates = [
      evaluateTable(table({ tableNumber: 1, capacity: 4 }), 3, undefined), // valid
      evaluateTable(table({ tableNumber: 2, capacity: 2 }), 3, undefined), // capacity
      evaluateTable(table({ tableNumber: 3, status: 'RESERVED' }), 3, undefined), // held
      evaluateTable(table({ tableNumber: 4 }), 3, { orderId: 'ORD9', tableNumber: 4, status: 'SERVED' }), // occupied
    ];
    const summary = summarise(candidates, 3);

    expect(summary.totalTables).toBe(4);
    expect(summary.validCandidates).toBe(1);
    expect(summary.capacityRejections).toBe(1);
    expect(summary.occupiedOrHeld).toBe(2);
    // Histogram of the RAW status column, deliberately distinct from the
    // derived availability above: table 4 is status=AVAILABLE but is reported
    // OCCUPIED because an active order holds it. That divergence is exactly
    // the stale-status case the engine is designed to catch.
    expect(summary.unavailableStatuses).toEqual({ AVAILABLE: 3, RESERVED: 1 });
  });
});

describeDb('explanations are factual', () => {
  it('states the arithmetic behind capacity and no active order', () => {
    const candidate = evaluateTable(table({ capacity: 4 }), 3, undefined);

    expect(partyOf(candidate, 'CAPACITY_FITS')?.detail).toBe('capacity 4 >= party 3 (1 spare)');
    expect(partyOf(candidate, 'NO_ACTIVE_ORDER')?.detail).toBe('no order in PENDING/PREPARING/READY/SERVED');
    expect(candidate.reasons.every((reason) => reason.text.length > 0)).toBe(true);
  });

  it('declares reservation conflict detection unsupported instead of faking it', async () => {
    const response = await getAllocation(2);

    expect(response.method.reservationConflictDetection).toBe('NOT_SUPPORTED');
    expect(response.method.score).toBeNull();
    expect(response.method.notes.join(' ')).toMatch(/no reservation/i);
  });
});

describeDb('single-table suitability', () => {
  it('reports TABLE_EXISTS as failed for an unknown table number', async () => {
    const candidate = await getTableAllocation(9999, 2);

    expect(candidate.tableNumber).toBe(9999);
    expect(candidate.valid).toBe(false);
    expect(partyOf(candidate, 'TABLE_EXISTS')?.passed).toBe(false);
    expect(candidate.reasons.map((r) => r.code)).toEqual(['TABLE_NOT_FOUND']);
  });

  it('matches the list endpoint for the same table (single source of truth)', async () => {
    const response = await getAllocation(2);
    const first = response.recommendations[0];
    if (!first) throw new Error('expected at least one candidate table');

    const single = await getTableAllocation(first.tableNumber, 2);
    expect(single.valid).toBe(true);
    expect(single.availability).toBe('AVAILABLE_NOW');
  });
});

describeDb('authoritative concurrency is unaffected by the advisory engine', () => {
  it('exactly one claim can succeed per table (real atomic guard, zero residue)', async () => {
    const free = await prisma.restaurantTable.findFirst({
      where: { status: 'AVAILABLE' },
      orderBy: { tableNumber: 'asc' },
    });
    expect(free).not.toBeNull();
    const tableNumber = free!.tableNumber;

    const before = await prisma.restaurantTable.findUnique({ where: { tableNumber } });
    expect(before?.status).toBe('AVAILABLE');
    const ordersBefore = await prisma.order.count({ where: { tableNumber } });

    // Exercises the REAL production guard (orderRepo.claimTable →
    // `updateMany({ where: { status: 'AVAILABLE' } })`) inside a transaction
    // that is deliberately rolled back.
    //
    // Why rollback instead of two racing commits: this suite shares one seeded
    // database with every other test FILE, and vitest runs files in parallel.
    // Committing a real claim here would transiently flip a seeded table to
    // OCCUPIED and break sibling suites that assert the seeded floor state
    // (tests/tables.test.ts). Rolling back keeps the assertion honest AND
    // leaves no residue for parallel files.
    //
    // The property under test is the conditional-update guard: once the row is
    // no longer AVAILABLE, a second claim matches zero rows.
    let firstClaim = false;
    let secondClaim = false;

    try {
      await prisma.$transaction(async (tx) => {
        firstClaim = await orderRepo.claimTable(tx, tableNumber);
        // Second claimant, same table, same transaction/snapshot.
        secondClaim = await orderRepo.claimTable(tx, tableNumber);
        expect(firstClaim).toBe(true);
        expect(secondClaim).toBe(false); // the loser — mirrors the 409 path
        throw new RollbackSignal();
      });
    } catch (err) {
      expect(err).toBeInstanceOf(RollbackSignal);
    }

    expect(firstClaim).toBe(true);
    expect(secondClaim).toBe(false);

    // Floor is exactly as we found it. Compared BEFORE/AFTER rather than
    // against an absolute zero: this suite shares one seeded database with the
    // E2E suites, which legitimately leave orders behind, so "0 orders" is not
    // a property this test may assume.
    const after = await prisma.restaurantTable.findUnique({ where: { tableNumber } });
    expect(after?.status).toBe('AVAILABLE');
    expect(await prisma.order.count({ where: { tableNumber } })).toBe(ordersBefore);
  });

  it('a non-AVAILABLE table is refused with no partial write (read-only)', async () => {
    // The seed deliberately ships table 2 as OCCUPIED (Java parity), which
    // gives a deterministic non-AVAILABLE target WITHOUT mutating shared state
    // — vitest runs test files in parallel against one seeded database.
    const held = await prisma.restaurantTable.findFirst({
      where: { status: 'OCCUPIED' },
      orderBy: { tableNumber: 'asc' },
    });
    const seedItem = await prisma.menuItem.findFirst({ where: { available: true } });
    expect(held).not.toBeNull();
    expect(seedItem).not.toBeNull();

    const ordersBefore = await prisma.order.count({ where: { tableNumber: held!.tableNumber } });

    const attempt = await orderService
      .createOrder({
        tableNumber: held!.tableNumber,
        items: [{ foodId: seedItem!.id, quantity: 1 }],
      })
      .then(() => 'created')
      .catch((err: unknown) => String(err));

    expect(attempt).toMatch(/TABLE_UNAVAILABLE|unavailable/i);
    // Nothing partially written: no order, and the status is untouched.
    expect(await prisma.order.count({ where: { tableNumber: held!.tableNumber } })).toBe(
      ordersBefore,
    );
    expect(
      (await prisma.restaurantTable.findUnique({ where: { tableNumber: held!.tableNumber } }))?.status,
    ).toBe('OCCUPIED');
  });
});