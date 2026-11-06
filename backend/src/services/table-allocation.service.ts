import {
  listActiveOrders,
  listAllTables,
  type ActiveOrderRef,
} from '../repositories/table-allocation.repository.js';
import type { TableRecord } from '../repositories/table.repository.js';
import type { TableStatusValue } from '../validators/table.validators.js';

/**
 * SMART TABLE ALLOCATION (Novelty 4) — deterministic, explainable, advisory.
 *
 * WHAT THIS IS
 * A decision-support engine that answers "which tables are valid for this
 * party, right now, and why?". It NEVER assigns anything: the authoritative
 * write paths stay exactly where they were —
 *   POST /orders            (transactional table claim, 409 on race)
 *   PUT  /tables/:n/status  (manual hold/release)
 * A recommendation is a proposal. Staff confirm; the backend re-validates.
 *
 * WHY NO "SCORE"
 * docs/novelty-4/04-RECOMMENDATION-METHODOLOGY.md: candidates are ordered by a
 * LEXICOGRAPHIC key over documented, observable facts (capacity waste, then
 * table number). There is no 0–100 score because no weighted-sum model with
 * invented weights would be honest here — there is no preference data, no
 * customer history and no A/B evidence in this schema. The ordering is fully
 * reproducible from the response itself.
 *
 * HARD CONSTRAINTS (a violation removes the candidate)
 *   capacity >= partySize          — the only capacity rule the data supports
 *   status    == AVAILABLE         — OCCUPIED/RESERVED are not offerable now
 * A table with an ACTIVE order is OCCUPIED regardless of its status column:
 * the order row is the stronger evidence, and this is what makes the
 * recommendation safe against a stale status column.
 *
 * SOFT PREFERENCES (only influence ordering among valid candidates)
 *   1. tightest capacity fit  (minimises empty covers — operational standard)
 *   2. lowest table number     (deterministic tiebreak; matches Java display order)
 *
 * RESERVATIONS ARE NOT SUPPORTED (verified, not assumed)
 * There is no reservation table, no reservation state and no time window in
 * this schema. `RESERVED` is a manual hold a staff member sets on a table with
 * no booking record behind it. Therefore: no conflict engine, no timeline, no
 * "available at 19:30" claim is produced here. See docs/novelty-4/02.
 */

/** Availability states this system can actually evidence. */
export type AllocationAvailability =
  | 'AVAILABLE_NOW'
  | 'OCCUPIED'
  | 'RESERVED'
  | 'UNAVAILABLE';

export type ConstraintCode =
  | 'TABLE_EXISTS'
  | 'CAPACITY_FITS'
  | 'TABLE_AVAILABLE'
  | 'NO_ACTIVE_ORDER';

export interface ConstraintResult {
  code: ConstraintCode;
  /** Human label for the UI — never a bare boolean. */
  label: string;
  passed: boolean;
  /** Factual detail backing this check, e.g. "capacity 4 >= party 3". */
  detail: string;
}

export interface Reason {
  /** Stable code for tests/telemetry. */
  code: string;
  text: string;
}

export interface CandidateOrder {
  orderId: string;
  status: ActiveOrderRef['status'];
}

export interface AllocationCandidate {
  tableNumber: number;
  capacity: number;
  status: TableStatusValue;
  availability: AllocationAvailability;
  /** capacity − partySize. Only meaningful for AVAILABLE_NOW candidates. */
  seatsSpare: number | null;
  /** The active order holding this table, when there is one. */
  currentOrder: CandidateOrder | null;
  constraints: ConstraintResult[];
  reasons: Reason[];
  /** Every hard constraint passed → offerable. */
  valid: boolean;
  /** Why this candidate sits where it does in the ranked list. */
  rankingKey: { seatsSpare: number; tableNumber: number };
}

export interface AllocationSummary {
  partySize: number;
  totalTables: number;
  validCandidates: number;
  capacityRejections: number;
  occupiedOrHeld: number;
  unavailableStatuses: Record<string, number>;
}

export interface AllocationResponse {
  generatedAt: string;
  query: { partySize: number };
  summary: AllocationSummary;
  /** Ranked valid candidates, best first. */
  recommendations: AllocationCandidate[];
  /**
   * Non-offerable tables with their reasons. Included so the UI can explain
   * "why is Table 4 not on the list?" instead of silently hiding it.
   */
  rejected: AllocationCandidate[];
  method: {
    name: string;
    hardConstraints: string[];
    softPreferences: string[];
    ranking: string;
    score: null;
    reservationConflictDetection: 'NOT_SUPPORTED';
    notes: string[];
  };
}

export const ALLOCATION_METHOD = {
  name: 'lexicographic-capacity-fit-v1',
  hardConstraints: [
    'capacity >= partySize',
    "status == 'AVAILABLE'",
    'no active order on the table',
  ],
  softPreferences: ['tightest capacity fit (seatsSpare ascending)', 'tableNumber ascending'],
  ranking: 'sort by (seatsSpare, tableNumber) — deterministic, no weights',
  reservationConflictDetection: 'NOT_SUPPORTED' as const,
};

const RESERVATION_NOTES = [
  'This application stores no reservations (no reservation entity, state or time window), so no reservation-conflict check is performed.',
  "'RESERVED' is a manual hold set by staff via PUT /tables/:n/status; it carries no booking record and no guest or party details.",
  'Recommendation is advisory: assignment stays with POST /orders (or the table-status endpoint), which re-validates authoritatively.',
];

/** Build the constraint set + reasons for one table. Pure — no I/O. */
export function evaluateTable(
  table: TableRecord,
  partySize: number,
  activeOrder: ActiveOrderRef | undefined,
): AllocationCandidate {
  const order: CandidateOrder | null = activeOrder
    ? { orderId: activeOrder.orderId, status: activeOrder.status }
    : null;

  const capacityFits = table.capacity >= partySize;
  const hasActiveOrder = order !== null;
  const statusAvailable = table.status === 'AVAILABLE';
  // Capacity is part of AVAILABILITY, not just validity: a 2-seat table is not
  // "AVAILABLE_NOW" for a party of three even when its status column says
  // AVAILABLE. Getting this wrong would let the UI offer a table that cannot
  // physically hold the party.
  const isAvailable = statusAvailable && !hasActiveOrder && capacityFits;

  const constraints: ConstraintResult[] = [
    {
      code: 'TABLE_EXISTS',
      label: 'Table exists in inventory',
      passed: true,
      detail: `table #${table.tableNumber} (capacity ${table.capacity})`,
    },
    {
      code: 'CAPACITY_FITS',
      label: 'Capacity fits party',
      passed: capacityFits,
      detail: capacityFits
        ? `capacity ${table.capacity} >= party ${partySize} (${table.capacity - partySize} spare)`
        : `capacity ${table.capacity} < party ${partySize} (short by ${partySize - table.capacity})`,
    },
    {
      code: 'TABLE_AVAILABLE',
      label: 'Table status is AVAILABLE',
      passed: statusAvailable,
      detail:
        table.status === 'AVAILABLE'
          ? 'status AVAILABLE'
          : table.status === 'RESERVED'
            ? 'status RESERVED — held by staff, no booking record exists'
            : 'status OCCUPIED',
    },
    {
      code: 'NO_ACTIVE_ORDER',
      label: 'No active order on this table',
      passed: !hasActiveOrder,
      detail: hasActiveOrder
        ? `active order ${order?.orderId} (${order?.status})`
        : 'no order in PENDING/PREPARING/READY/SERVED',
    },
  ];

  const availability: AllocationAvailability = hasActiveOrder
    ? 'OCCUPIED'
    : table.status === 'RESERVED'
      ? 'RESERVED'
      : isAvailable
        ? 'AVAILABLE_NOW'
        : 'UNAVAILABLE';

  const seatsSpare = isAvailable ? table.capacity - partySize : null;

  const reasons: Reason[] = isAvailable
    ? [
        { code: 'CAPACITY_MATCH', text: `Capacity ${table.capacity} seats party of ${partySize}` },
        { code: 'AVAILABLE_NOW', text: 'Table status is AVAILABLE' },
        ...(hasActiveOrder ? [] : [{ code: 'NO_ACTIVE_ORDER', text: 'No active order on this table' }]),
        ...(seatsSpare === 0
          ? [{ code: 'EXACT_FIT', text: 'Exact fit — no empty covers' }]
          : [{ code: 'SPARE_SEATS', text: `${seatsSpare} spare seat(s) — closest fit among valid tables` }]),
      ]
    : [];

  if (!isAvailable && reasons.length === 0) {
    if (!capacityFits) {
      reasons.push({ code: 'CAPACITY_TOO_SMALL', text: `Capacity ${table.capacity} cannot seat ${partySize}` });
    }
    if (hasActiveOrder) {
      reasons.push({ code: 'TABLE_IN_USE', text: `Occupied by active order ${order?.orderId}` });
    } else if (table.status === 'RESERVED') {
      reasons.push({ code: 'TABLE_HELD', text: 'Held (RESERVED) by staff — not offerable' });
    } else if (table.status === 'OCCUPIED') {
      reasons.push({ code: 'STATUS_OCCUPIED', text: 'Status OCCUPIED — not offerable' });
    }
  }

  const valid = constraints.every((constraint) => constraint.passed);

  return {
    tableNumber: table.tableNumber,
    capacity: table.capacity,
    status: table.status,
    availability,
    seatsSpare,
    currentOrder: order,
    constraints,
    reasons,
    valid,
    rankingKey: { seatsSpare: seatsSpare ?? Number.MAX_SAFE_INTEGER, tableNumber: table.tableNumber },
  };
}

/**
 * Rank + partition candidates. Valid candidates sort by the documented
 * lexicographic key; rejected candidates keep tableNumber order so the UI list
 * is stable.
 */
export function rankCandidates(candidates: AllocationCandidate[]): {
  recommendations: AllocationCandidate[];
  rejected: AllocationCandidate[];
} {
  const valid = candidates.filter((candidate) => candidate.valid);
  const rejected = candidates.filter((candidate) => !candidate.valid);

  valid.sort(
    (a, b) =>
      a.rankingKey.seatsSpare - b.rankingKey.seatsSpare ||
      a.rankingKey.tableNumber - b.rankingKey.tableNumber,
  );
  rejected.sort((a, b) => a.tableNumber - b.tableNumber);

  return { recommendations: valid, rejected };
}

export function summarise(
  candidates: AllocationCandidate[],
  partySize: number,
): AllocationSummary {
  const unavailableStatuses: Record<string, number> = {};
  for (const candidate of candidates) {
    unavailableStatuses[candidate.status] = (unavailableStatuses[candidate.status] ?? 0) + 1;
  }

  return {
    partySize,
    totalTables: candidates.length,
    validCandidates: candidates.filter((candidate) => candidate.valid).length,
    capacityRejections: candidates.filter(
      (candidate) => !candidate.valid && candidate.availability === 'UNAVAILABLE',
    ).length,
    occupiedOrHeld: candidates.filter(
      (candidate) => candidate.availability === 'OCCUPIED' || candidate.availability === 'RESERVED',
    ).length,
    unavailableStatuses,
  };
}

/**
 * GET /tables/allocation — advisory candidate list for a party, right now.
 * Read-only: two bounded index-backed queries, all evaluation in-process.
 */
export async function getAllocation(partySize: number): Promise<AllocationResponse> {
  const [tables, activeOrders] = await Promise.all([listAllTables(), listActiveOrders()]);

  const activeByTable = new Map<number, ActiveOrderRef>();
  for (const order of activeOrders) {
    // One table can hold several orders; the lowest orderId is reported as the
    // "current" one deterministically rather than relying on row order.
    const existing = activeByTable.get(order.tableNumber);
    if (!existing || order.orderId < existing.orderId) {
      activeByTable.set(order.tableNumber, order);
    }
  }

  const candidates = tables.map((table) => evaluateTable(table, partySize, activeByTable.get(table.tableNumber)));
  const { recommendations, rejected } = rankCandidates(candidates);

  return {
    generatedAt: new Date().toISOString(),
    query: { partySize },
    summary: summarise(candidates, partySize),
    recommendations,
    rejected,
    method: {
      name: ALLOCATION_METHOD.name,
      hardConstraints: [...ALLOCATION_METHOD.hardConstraints],
      softPreferences: [...ALLOCATION_METHOD.softPreferences],
      ranking: ALLOCATION_METHOD.ranking,
      score: null,
      reservationConflictDetection: ALLOCATION_METHOD.reservationConflictDetection,
      notes: RESERVATION_NOTES,
    },
  };
}

/**
 * Single-table suitability — powers the Digital Twin table card
 * (Novelty 1 integration). Same engine, same constraints, one table.
 */
export async function getTableAllocation(
  tableNumber: number,
  partySize: number,
): Promise<AllocationCandidate> {
  const [tables, activeOrders] = await Promise.all([listAllTables(), listActiveOrders()]);
  const table = tables.find((row) => row.tableNumber === tableNumber);

  // A missing table is still reported honestly rather than 404-ing inside the
  // engine: the candidate shape carries the TABLE_EXISTS constraint.
  const target: TableRecord = table ?? { tableNumber, capacity: 0, status: 'OCCUPIED' };
  if (!table) {
    const candidate = evaluateTable(target, partySize, undefined);
    candidate.constraints[0] = {
      code: 'TABLE_EXISTS',
      label: 'Table exists in inventory',
      passed: false,
      detail: `table #${tableNumber} is not present in the table inventory`,
    };
    candidate.valid = false;
    candidate.reasons = [{ code: 'TABLE_NOT_FOUND', text: `Table #${tableNumber} does not exist` }];
    return candidate;
  }

  const active = activeOrders
    .filter((order) => order.tableNumber === tableNumber)
    .sort((a, b) => a.orderId.localeCompare(b.orderId))[0];

  return evaluateTable(target, partySize, active);
}