import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { pingDatabase } from '../src/config/database.js';

/**
 * QUEUE PRESSURE INDEX + COMMAND CENTER — API integration tests (Novelty 9/10).
 *
 * These assert the CONTRACT, not the numbers: the numbers depend on whatever
 * traffic exists in the database at run time, which the rest of the suite
 * mutates. What must always hold is that every response is role-gated, that
 * unsupported signals stay declared rather than estimated, and that the
 * Command Center degrades per-section instead of failing whole.
 */

const ready = await pingDatabase(4000);
const describeDb = ready ? describe : describe.skip;

if (!ready) {
  console.warn('[tests] DATABASE_URL unreachable — pressure/command-center API tests SKIPPED');
}

const app = createApp();

async function tokenFor(username: string, password: string): Promise<string> {
  const res = await request(app).post('/api/v1/auth/login').send({ username, password });
  expect(res.status).toBe(200);
  return res.body.token as string;
}

/** GET with an optional bearer token, so role assertions stay one line each. */
function apiGet(path: string, token?: string) {
  const call = request(app).get(path);
  return token ? call.set('Authorization', `Bearer ${token}`) : call;
}

describeDb('pressure index API (requires a reachable DATABASE_URL)', () => {
  let adminToken: string;
  let staffToken: string;
  let customerToken: string;

  beforeAll(async () => {
    adminToken = await tokenFor('admin', 'admin123');
    staffToken = await tokenFor('staff', 'staff123');
    customerToken = await tokenFor('customer', 'customer123');
  });

  describe('authorization', () => {
    it('refuses an unauthenticated request', async () => {
      expect((await apiGet('/api/v1/pressure')).status).toBe(401);
    });

    it('refuses a token with no roles', async () => {
      expect([401, 403]).toContain((await apiGet('/api/v1/pressure', 'not-a-real-token')).status);
    });

    it('refuses CUSTOMER, matching the /kitchen/load and /orders/flow matrix', async () => {
      expect((await apiGet('/api/v1/pressure', customerToken)).status).toBe(403);
    });

    it('allows STAFF', async () => {
      expect((await apiGet('/api/v1/pressure', staffToken)).status).toBe(200);
    });

    it('allows ADMIN', async () => {
      expect((await apiGet('/api/v1/pressure', adminToken)).status).toBe(200);
    });
  });

  describe('GET /pressure', () => {
    it('returns every documented component', async () => {
      const res = await apiGet('/api/v1/pressure', staffToken);
      expect(res.status).toBe(200);
      for (const signal of ['kitchen', 'orderFlow', 'tables', 'demand', 'reservations', 'inventory', 'waste']) {
        expect(res.body.components).toHaveProperty(signal);
      }
    });

    it('only emits states from the documented vocabulary', async () => {
      const res = await apiGet('/api/v1/pressure', staffToken);
      const allowed = ['NO_DATA', 'INSUFFICIENT_DATA', 'NORMAL', 'ELEVATED', 'HIGH', 'CRITICAL'];
      expect(allowed).toContain(res.body.overall.state);
      for (const signal of ['kitchen', 'orderFlow', 'tables', 'demand']) {
        expect(allowed).toContain(res.body.components[signal].state);
      }
    });

    it('carries no composite score and no weights', async () => {
      const res = await apiGet('/api/v1/pressure', staffToken);
      expect(res.body.methodology.weights).toBeNull();
      expect(res.body.methodology.compositeScore).toBeNull();
      expect(res.body.methodology.aggregation).toBe('RULE_BASED_DECORRELATED');
    });

    it('declares kitchen and order flow as correlated so they are not double counted', async () => {
      const res = await apiGet('/api/v1/pressure', staffToken);
      expect(res.body.methodology.correlatedGroups).toEqual([['kitchen', 'orderFlow']]);
    });

    it('declares reservations, inventory and waste as NOT_SUPPORTED with missing entities', async () => {
      const res = await apiGet('/api/v1/pressure', staffToken);
      for (const signal of ['reservations', 'inventory', 'waste']) {
        const component = res.body.components[signal];
        expect(component.state).toBe('NOT_SUPPORTED');
        expect(component.missingEntities.length).toBeGreaterThan(0);
        expect(component.reason).toBeTruthy();
      }
    });

    it('gives every measured component a baseline basis', async () => {
      const res = await apiGet('/api/v1/pressure', staffToken);
      for (const signal of ['kitchen', 'orderFlow', 'tables', 'demand']) {
        expect(res.body.components[signal].baseline.basis).toBeTruthy();
      }
    });

    it('gives every measured component limitations', async () => {
      const res = await apiGet('/api/v1/pressure', staffToken);
      for (const signal of ['kitchen', 'orderFlow', 'tables', 'demand']) {
        expect(res.body.components[signal].limitations.length).toBeGreaterThan(0);
      }
    });

    it('states that pressure is not a judgement about staff', async () => {
      const res = await apiGet('/api/v1/pressure', staffToken);
      expect(res.body.overall.limitations.join(' ')).toMatch(/not staff performance/i);
    });

    it('advertises its methodology version for cache validation', async () => {
      const res = await apiGet('/api/v1/pressure', staffToken);
      expect(res.headers['x-pressure-methodology']).toBe(res.body.methodology.version);
    });
  });

  describe('GET /pressure/components', () => {
    it('returns components without the overall roll-up', async () => {
      const res = await apiGet('/api/v1/pressure/components', staffToken);
      expect(res.status).toBe(200);
      expect(res.body.overall).toBeUndefined();
      expect(res.body.components.kitchen).toBeDefined();
    });
  });

  describe('GET /pressure/explanation', () => {
    it('explains a measured signal with its evidence', async () => {
      const res = await apiGet('/api/v1/pressure/explanation?signal=kitchen', staffToken);
      expect(res.status).toBe(200);
      expect(res.body.explanation.label).toBe('Kitchen');
      expect(res.body.explanation.reason).toBeTruthy();
    });

    it('explains an unsupported signal by naming what is missing', async () => {
      const res = await apiGet('/api/v1/pressure/explanation?signal=inventory', staffToken);
      expect(res.status).toBe(200);
      expect(res.body.explanation.state).toBe('NOT_SUPPORTED');
      expect(res.body.explanation.missingEntities.length).toBeGreaterThan(0);
    });

    it('rejects an unknown signal rather than defaulting', async () => {
      expect((await apiGet('/api/v1/pressure/explanation?signal=madeUp', staffToken)).status).toBe(400);
    });

    it('requires the signal parameter', async () => {
      expect((await apiGet('/api/v1/pressure/explanation', staffToken)).status).toBe(400);
    });
  });

  describe('GET /pressure/history', () => {
    it('is ADMIN-only', async () => {
      const res = await apiGet('/api/v1/pressure/history?from=2026-10-01T00:00:00.000Z', staffToken);
      expect(res.status).toBe(403);
    });

    it('answers honestly instead of fabricating a timeline', async () => {
      const res = await apiGet(`/api/v1/pressure/history?from=${new Date(Date.now() - 86_400_000).toISOString()}`, adminToken);
      expect(res.status).toBe(200);
      expect(res.body.available).toBe(false);
      expect(res.body.points).toEqual([]);
      expect(res.body.note).toBeTruthy();
      expect(res.body.limitation).toBeTruthy();
    });

    it('rejects an inverted window', async () => {
      const res = await apiGet(
        '/api/v1/pressure/history?from=2026-10-03T00:00:00.000Z&to=2026-10-01T00:00:00.000Z',
        adminToken,
      );
      expect(res.status).toBe(400);
    });

    it('rejects a window older than the documented maximum', async () => {
      const res = await apiGet('/api/v1/pressure/history?from=2020-01-01T00:00:00.000Z', adminToken);
      expect(res.status).toBe(400);
    });
  });
});

describeDb('command center API (requires a reachable DATABASE_URL)', () => {
  let adminToken: string;
  let staffToken: string;
  let customerToken: string;

  beforeAll(async () => {
    adminToken = await tokenFor('admin', 'admin123');
    staffToken = await tokenFor('staff', 'staff123');
    customerToken = await tokenFor('customer', 'customer123');
  });

  describe('authorization', () => {
    it('refuses an unauthenticated request', async () => {
      expect((await apiGet('/api/v1/command-center')).status).toBe(401);
    });

    it('refuses CUSTOMER', async () => {
      expect((await apiGet('/api/v1/command-center', customerToken)).status).toBe(403);
    });

    it('allows STAFF and ADMIN', async () => {
      expect((await apiGet('/api/v1/command-center', staffToken)).status).toBe(200);
      expect((await apiGet('/api/v1/command-center', adminToken)).status).toBe(200);
    });
  });

  describe('GET /command-center', () => {
    it('returns every section envelope, even when a section is unavailable', async () => {
      const res = await apiGet('/api/v1/command-center', staffToken);
      expect(res.status).toBe(200);
      for (const section of [
        'pressure',
        'floor',
        'kitchen',
        'orders',
        'demand',
        'supply',
        'attention',
        'predictions',
        'recentChanges',
      ]) {
        expect(res.body.sections).toHaveProperty(section);
        expect(['AVAILABLE', 'DEGRADED', 'UNAVAILABLE', 'NOT_SUPPORTED']).toContain(
          res.body.sections[section].status,
        );
      }
    });

    it('reports operational state and global freshness', async () => {
      const res = await apiGet('/api/v1/command-center', staffToken);
      expect(['LIVE', 'DEGRADED', 'STALE', 'OFFLINE']).toContain(res.body.operationalState);
      expect(res.body.freshness).toHaveProperty('observedAt');
      expect(res.body.freshness).toHaveProperty('ageSeconds');
      expect(res.body.freshness.source).toBeTruthy();
    });

    it('declares the single-restaurant scope instead of implying branches', async () => {
      const res = await apiGet('/api/v1/command-center', staffToken);
      expect(res.body.identity.scope).toBe('SINGLE_RESTAURANT');
      expect(res.body.identity.scopeNote).toBeTruthy();
    });

    it('keeps predictions isolated and labelled', async () => {
      const res = await apiGet('/api/v1/command-center', staffToken);
      const predictions = res.body.sections.predictions.data;
      expect(predictions.label).toBe('PREDICTED');
      expect(predictions.pressureForecast.status).toBe('NOT_SUPPORTED');
      expect(predictions.pressureForecast.reason).toBeTruthy();
    });

    it('reuses Novelty 6 declarations for supply rather than inventing its own', async () => {
      const res = await apiGet('/api/v1/command-center', staffToken);
      const supply = res.body.sections.supply.data;
      expect(supply.status).toBe('NOT_SUPPORTED');
      expect(supply.unsupportedCapabilities.length).toBeGreaterThan(0);
      expect(supply.note).toMatch(/no inventory/i);
    });

    it('bounds the active order list', async () => {
      const res = await apiGet('/api/v1/command-center', staffToken);
      const orders = res.body.sections.orders.data;
      if (Array.isArray(orders)) {
        expect(orders.length).toBeLessThanOrEqual(10);
      }
    });

    it('exposes attention items that are all ACTIVE and never carry an invented score', async () => {
      const res = await apiGet('/api/v1/command-center', staffToken);
      const items: {
        state: string;
        severity: string;
        severityBasis: string;
        lifecycle: { acknowledgement: string };
        score?: unknown;
      }[] = res.body.sections.attention.data ?? [];
      for (const item of items) {
        expect(item.state).toBe('ACTIVE');
        expect(item.lifecycle.acknowledgement).toBe('NOT_PERSISTED');
        expect(['INFO', 'ATTENTION', 'URGENT']).toContain(item.severity);
        expect(item.severityBasis).toBeTruthy();
        expect(item.score).toBeUndefined();
      }
    });

    it('never creates attention cards for signals that do not exist', async () => {
      const res = await apiGet('/api/v1/command-center', staffToken);
      const types = (res.body.sections.attention.data ?? []).map((item: { type: string }) => item.type);
      expect(types).not.toContain('inventoryPressure');
      expect(types).not.toContain('wasteAnomaly');
      expect(types).not.toContain('reservationConflict');
    });

    it('gives every attention card a read-only drill-down target', async () => {
      const res = await apiGet('/api/v1/command-center', staffToken);
      for (const item of res.body.sections.attention.data ?? []) {
        expect(item.drillDown.href).toMatch(/^\//);
      }
    });

    it('states its own limitations', async () => {
      const res = await apiGet('/api/v1/command-center', staffToken);
      expect(res.body.limitations.length).toBeGreaterThan(0);
    });

    it('advertises its version for cache validation', async () => {
      const res = await apiGet('/api/v1/command-center', staffToken);
      expect(res.headers['x-command-center-version']).toBe(res.body.version);
    });
  });

  describe('GET /command-center?section=', () => {
    it('loads a single section through the same envelope shape', async () => {
      const res = await apiGet('/api/v1/command-center?section=attention', staffToken);
      expect(res.status).toBe(200);
      expect(res.body.section).toBe('attention');
      expect(res.body).toHaveProperty('status');
      expect(res.body).toHaveProperty('data');
      expect(res.body.components).toBeUndefined();
    });

    it('rejects an unknown section and lists the allowed ones', async () => {
      const res = await apiGet('/api/v1/command-center?section=inventory', staffToken);
      expect(res.status).toBe(400);
      expect(Array.isArray(res.body.allowed)).toBe(true);
    });
  });

  describe('GET /command-center/attention', () => {
    it('returns a deduplicated queue with its limits', async () => {
      const res = await apiGet('/api/v1/command-center/attention', staffToken);
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.items)).toBe(true);
      const ids = res.body.items.map((item: { id: string }) => item.id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(res.body.limits).toBeDefined();
    });

    it('honours the limit parameter', async () => {
      const res = await apiGet('/api/v1/command-center/attention?limit=1', staffToken);
      expect(res.status).toBe(200);
      expect(res.body.items.length).toBeLessThanOrEqual(1);
    });

    it('rejects a nonsensical limit', async () => {
      expect((await apiGet('/api/v1/command-center/attention?limit=9999', staffToken)).status).toBe(400);
    });
  });

  describe('GET /command-center/changes', () => {
    it('groups bursts instead of returning one row per recipient', async () => {
      const res = await apiGet('/api/v1/command-center/changes', staffToken);
      expect(res.status).toBe(200);
      const ids = res.body.changes.map((change: { id: string }) => change.id);
      expect(new Set(ids).size).toBe(ids.length);
    });
  });
});