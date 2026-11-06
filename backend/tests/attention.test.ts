import { describe, expect, it } from 'vitest';
import {
  deriveAttentionItems,
  groupRecentChanges,
  type AttentionObservation,
} from '../src/services/attention.service.js';
import type { OrderFlow } from '../src/services/order-flow.service.js';

/**
 * ATTENTION QUEUE — unit tests (Novelty 10).
 *
 * The queue is a derived view, so these tests pin down the behaviour the
 * specification calls out explicitly: no notification firehose, no invented
 * severity scores, no persisted lifecycle claims, and no card for a condition
 * that does not exist.
 */

const NOW = Date.parse('2026-10-04T18:30:00.000Z');

function flow(overrides: Partial<OrderFlow> & { orderId: string }): OrderFlow {
  const stage = overrides.primaryBottleneck?.stage ?? 'preparation';
  const seconds = overrides.primaryBottleneck?.seconds ?? 1200;
  const status = overrides.primaryBottleneck?.status ?? 'DELAYED';
  const { orderId: _orderId, ...rest } = overrides;
  return {
    orderId: overrides.orderId,
    tableNumber: 3,
    status: 'PREPARING',
    isTerminal: false,
    generatedAt: new Date(NOW).toISOString(),
    timeline: [],
    stages: [],
    totalDurationSeconds: null,
    primaryBottleneck: { stage, seconds, status, basis: 'PERCENTILE' },
    explanations: [],
    dataQualityFlags: [],
    ...rest,
  } as OrderFlow;
}

function observation(overrides: Partial<AttentionObservation> = {}): AttentionObservation {
  return {
    kitchen: null,
    floor: null,
    flows: null,
    flowHistoryAvailable: true,
    awaitingPayment: [],
    connection: 'LIVE',
    lastEventAtMs: NOW - 3000,
    nowMs: NOW,
    ...overrides,
  };
}

describe('deriveAttentionItems', () => {
  it('returns nothing when nothing is wrong', () => {
    expect(deriveAttentionItems(observation())).toEqual([]);
  });

  it('produces one kitchen card, not one per order', () => {
    const items = deriveAttentionItems(
      observation({
        kitchen: { pendingOrders: 6, preparingOrders: 3, pendingItems: 14, preparingItems: 8 },
      }),
    );
    const kitchenItems = items.filter((item) => item.type === 'kitchenBacklog');
    expect(kitchenItems).toHaveLength(1);
    expect(kitchenItems[0]?.entityCount).toBe(9);
    expect(kitchenItems[0]?.severity).toBe('URGENT');
  });

  it('groups many delayed orders into a single card', () => {
    const items = deriveAttentionItems(
      observation({
        flows: [
          flow({ orderId: 'ORD1' }),
          flow({ orderId: 'ORD2' }),
          flow({ orderId: 'ORD3' }),
          flow({ orderId: 'ORD4' }),
          flow({ orderId: 'ORD5' }),
        ],
      }),
    );
    const delayItems = items.filter((item) => item.type === 'orderDelay');
    expect(delayItems).toHaveLength(1);
    expect(delayItems[0]?.entityCount).toBe(5);
  });

  it('identifies the longest running order in the description', () => {
    const items = deriveAttentionItems(
      observation({
        flows: [
          flow({ orderId: 'ORD1', primaryBottleneck: { stage: 'preparation', seconds: 1800, status: 'DELAYED', basis: 'PERCENTILE' } }),
          flow({ orderId: 'ORD2', primaryBottleneck: { stage: 'preparation', seconds: 4200, status: 'DELAYED', basis: 'PERCENTILE' } }),
        ],
      }),
    );
    const card = items.find((item) => item.type === 'orderDelay');
    expect(card?.description).toContain('ORD2');
    expect(card?.description).toContain('70 minutes');
  });

  it('states which baseline the delay was measured against', () => {
    const items = deriveAttentionItems(
      observation({
        flowHistoryAvailable: false,
        flows: [flow({ orderId: 'ORD1' })],
      }),
    );
    const card = items.find((item) => item.type === 'orderDelay');
    expect(card?.evidence[0]?.comparison).toContain('documented FLOW_* threshold');
  });

  it('separates elevated-but-not-delayed orders from delayed orders', () => {
    const items = deriveAttentionItems(
      observation({
        flows: [
          flow({ orderId: 'ORD1', primaryBottleneck: { stage: 'preparation', seconds: 1000, status: 'ELEVATED', basis: 'PERCENTILE' } }),
          flow({ orderId: 'ORD2', primaryBottleneck: { stage: 'preparation', seconds: 1000, status: 'ELEVATED', basis: 'PERCENTILE' } }),
        ],
      }),
    );
    const card = items.find((item) => item.type === 'orderDelay');
    expect(card?.severity).toBe('INFO');
    expect(card?.description).toContain('still inside the expected range');
  });

  it('raises a card only when the floor can no longer seat the smallest party', () => {
    const blocked = deriveAttentionItems(
      observation({
        floor: { totalTables: 10, occupiedTables: 10, availableTables: 0, offerableForSmallestParty: 0, smallestPartySize: 2 },
      }),
    );
    expect(blocked.some((item) => item.type === 'tableCapacity')).toBe(true);
    expect(blocked.find((item) => item.type === 'tableCapacity')?.severity).toBe('URGENT');

    const healthy = deriveAttentionItems(
      observation({
        floor: { totalTables: 10, occupiedTables: 4, availableTables: 6, offerableForSmallestParty: 5, smallestPartySize: 2 },
      }),
    );
    expect(healthy.some((item) => item.type === 'tableCapacity')).toBe(false);
  });

  it('reports outstanding served bills with the real amount', () => {
    const items = deriveAttentionItems(
      observation({
        awaitingPayment: [
          { orderId: 'ORD7', tableNumber: 2, subtotalCents: 125050 },
        ],
      }),
    );
    const card = items.find((item) => item.type === 'paymentPending');
    expect(card?.description).toContain('1250.50');
    expect(card?.evidence[0]?.comparison).toContain('no Payment row');
  });

  it('adds a realtime card only when the connection is degraded', () => {
    expect(
      deriveAttentionItems(observation({ connection: 'LIVE' })).some((item) => item.type === 'realtimeDegraded'),
    ).toBe(false);

    const offline = deriveAttentionItems(observation({ connection: 'OFFLINE' }));
    const card = offline.find((item) => item.type === 'realtimeDegraded');
    expect(card?.severity).toBe('URGENT');
    expect(card?.description).toContain('must not be treated as current');
  });

  it('never creates a card for reservation, inventory or waste pressure', () => {
    const items = deriveAttentionItems(
      observation({
        kitchen: { pendingOrders: 5, preparingOrders: 2, pendingItems: 10, preparingItems: 4 },
        flows: [flow({ orderId: 'ORD1' })],
      }),
    );
    expect(items.map((item) => item.type)).not.toContain('reservationConflict');
    expect(items.map((item) => item.type)).not.toContain('inventoryPressure');
    expect(items.map((item) => item.type)).not.toContain('wasteAnomaly');
  });

  it('never emits a persisted lifecycle state it cannot honour', () => {
    const items = deriveAttentionItems(
      observation({ kitchen: { pendingOrders: 3, preparingOrders: 1, pendingItems: 5, preparingItems: 2 } }),
    );
    for (const item of items) {
      expect(item.state).toBe('ACTIVE');
      expect(item.lifecycle.supported).toEqual(['ACTIVE']);
      expect(item.lifecycle.acknowledgement).toBe('NOT_PERSISTED');
    }
  });

  it('produces a deterministic id so repeated calls do not duplicate cards', () => {
    const input = observation({
      kitchen: { pendingOrders: 4, preparingOrders: 1, pendingItems: 7, preparingItems: 2 },
    });
    const first = deriveAttentionItems(input);
    const second = deriveAttentionItems(input);
    expect(first.map((item) => item.id)).toEqual(second.map((item) => item.id));
  });

  it('gives every card a read-only drill-down target', () => {
    const items = deriveAttentionItems(
      observation({ kitchen: { pendingOrders: 4, preparingOrders: 1, pendingItems: 7, preparingItems: 2 } }),
    );
    for (const item of items) {
      expect(item.drillDown.href).toMatch(/^\//);
      expect(item.drillDown.label).toBeTruthy();
    }
  });

  it('orders the queue by urgency using the owning domain state, not a score', () => {
    const items = deriveAttentionItems(
      observation({
        floor: { totalTables: 10, occupiedTables: 4, availableTables: 6, offerableForSmallestParty: 1, smallestPartySize: 2 },
        kitchen: { pendingOrders: 1, preparingOrders: 1, pendingItems: 2, preparingItems: 1 },
      }),
    );
    expect(items[0]?.type).toBe('tableCapacity');
    expect(items[0]?.severity).toBe('ATTENTION');
  });
});

describe('groupRecentChanges', () => {
  const base = {
    type: 'ORDER_STATUS_CHANGED',
    createdAt: new Date('2026-10-04T18:29:00.000Z'),
    eventId: '',
    orderId: null,
    from: null,
    to: null,
    tableNumber: null,
  };

  it('collapses a burst in the same minute into one line', () => {
    const changes = groupRecentChanges(
      [
        { ...base, eventId: 'e1', orderId: 'ORD1' },
        { ...base, eventId: 'e2', orderId: 'ORD2' },
        { ...base, eventId: 'e3', orderId: 'ORD3' },
      ],
      10,
    );
    expect(changes).toHaveLength(1);
    expect(changes[0]?.count).toBe(3);
    expect(changes[0]?.summary).toContain('3 order status changes');
  });

  it('keeps different minutes apart', () => {
    const changes = groupRecentChanges(
      [
        { ...base, eventId: 'e1', orderId: 'ORD1' },
        {
          ...base,
          eventId: 'e2',
          orderId: 'ORD2',
          createdAt: new Date('2026-10-04T18:28:00.000Z'),
        },
      ],
      10,
    );
    expect(changes).toHaveLength(2);
  });

  it('returns newest first', () => {
    const changes = groupRecentChanges(
      [
        { ...base, eventId: 'e1', createdAt: new Date('2026-10-04T18:00:00.000Z') },
        { ...base, eventId: 'e2', createdAt: new Date('2026-10-04T18:29:00.000Z') },
      ],
      10,
    );
    const newest = changes[0];
    const oldest = changes[1];
    expect(newest).toBeDefined();
    expect(oldest).toBeDefined();
    expect(newest!.at > oldest!.at).toBe(true);
  });

  it('describes each event type in operational language', () => {
    const changes = groupRecentChanges([{ ...base, eventId: 'e1', type: 'ORDER_CREATED' }], 10);
    expect(changes[0]?.summary).toBe('One order was created');
  });

  it('honours the requested limit', () => {
    const many = Array.from({ length: 20 }, (_, index) => ({
      ...base,
      eventId: `e${index}`,
      createdAt: new Date(Date.parse('2026-10-04T18:00:00.000Z') + index * 60_000),
    }));
    expect(groupRecentChanges(many, 3)).toHaveLength(3);
  });
});