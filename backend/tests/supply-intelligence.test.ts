import { describe, expect, it } from 'vitest';
import {
  SUPPLY_CAPABILITIES,
  buildSupplyResponse,
  projectListingWithoutDemand,
  type ListingRow,
} from '../src/services/supply-intelligence.service.js';
import { getIntegrityFindings } from '../src/repositories/supply-integrity.repository.js';
import { pingDatabase } from '../src/config/database.js';

// Only the 'data integrity checks' section hits PostgreSQL; the capability
// matrix and listing/response suites above are pure.
const ready = await pingDatabase(4000);
const describeDb = ready ? describe : describe.skip;

if (!ready) {
  console.warn('[tests] DATABASE_URL unreachable — supply-integrity live checks SKIPPED');
}

const listing = (over: Partial<ListingRow> = {}): ListingRow => ({
  id: 101,
  name: 'Chicken Biriyani',
  category: 'Main Course',
  available: true,
  netUnits: 0,
  ordersWithItem: 0,
  ...over,
});

describe('the capability matrix reflects verified absence', () => {
  it('declares every inventory-dependent capability unsupported', () => {
    const byName = new Map(SUPPLY_CAPABILITIES.map((c) => [c.capability, c]));

    for (const name of [
      'stock_balance',
      'consumption_analytics',
      'waste_analytics',
      'waste_rate',
      'waste_prediction',
      'inventory_pressure_forecast',
      'inventory_status_levels',
      'reorder_intelligence',
      'lead_time_intelligence',
      'expiry_intelligence',
      'fefo_batch_management',
      'unit_of_measure_conversion',
      'yield_adjustment',
    ]) {
      expect(byName.get(name), `${name} must be declared`).toBeDefined();
      expect(['NOT_SUPPORTED', 'BLOCKED_BY_MISSING_DATA']).toContain(byName.get(name)!.status);
    }
  });

  it('names the missing entities for every unsupported capability', () => {
    for (const capability of SUPPLY_CAPABILITIES) {
      if (capability.status === 'SUPPORTED') {
        expect(capability.missingEntities).toEqual([]);
      } else {
        expect(capability.missingEntities.length).toBeGreaterThan(0);
        expect(capability.reason.length).toBeGreaterThan(20);
      }
    }
  });

  it('blocks menu-to-ingredient conversion specifically on missing recipes', () => {
    const conversion = SUPPLY_CAPABILITIES.find((c) => c.capability === 'ingredient_demand_from_menu');
    expect(conversion?.status).toBe('BLOCKED_BY_MISSING_DATA');
    expect(conversion?.missingEntities).toContain('RecipeIngredient');
  });

  it('supports only the two capabilities backed by real data', () => {
    const supported = SUPPLY_CAPABILITIES.filter((c) => c.status === 'SUPPORTED').map((c) => c.capability);
    expect(supported.sort()).toEqual(['menu_demand_analytics', 'menu_listing_signal']);
  });
});

describe('listing observation is a menu fact, not a stock level', () => {
  it('lists only dishes that are listed AND have no recorded demand', () => {
    const result = projectListingWithoutDemand([
      listing({ id: 101, netUnits: 4, ordersWithItem: 2 }),
      listing({ id: 102, name: 'Fried Rice', netUnits: 0 }),
      listing({ id: 103, name: 'Coke', available: false, netUnits: 0 }),
    ]);

    expect(result.map((row) => row.foodId)).toEqual([102]);
    // result has exactly one element per the expectation above
    expect(result[0]!.listed).toBe(true);
    expect(result[0]!.netUnits).toBe(0);
  });

  it('never reports a dish that has demand as lacking demand', () => {
    expect(projectListingWithoutDemand([listing({ netUnits: 1 })])).toEqual([]);
  });
});

describe('response envelope', () => {
  it('reports zero inventory queries executed', () => {
    const response = buildSupplyResponse([], []);
    expect(response.summary.inventoryQueriesExecuted).toBe(0);
    expect(response.status).toBe('BLOCKED_BY_MISSING_DATA');
  });

  it('counts supported vs unsupported capabilities consistently', () => {
    const response = buildSupplyResponse([], []);
    expect(response.summary.supportedCapabilities + response.summary.unsupportedCapabilities).toBe(
      SUPPLY_CAPABILITIES.length,
    );
  });

  it('states that waste is never inferred from unsold food', () => {
    const response = buildSupplyResponse([], []);
    expect(response.notes.join(' ')).toMatch(/never inferred from unsold/i);
  });
});

describeDb('data integrity checks (live database)', () => {
  it('runs every declared check and returns a count', async () => {
    const findings = await getIntegrityFindings();

    expect(findings.length).toBeGreaterThanOrEqual(7);
    for (const finding of findings) {
      expect(finding.check.length).toBeGreaterThan(0);
      expect(finding.description.length).toBeGreaterThan(0);
      expect(Number.isInteger(finding.count)).toBe(true);
      expect(finding.count).toBeGreaterThanOrEqual(0);
      expect(['OK', 'WARNING']).toContain(finding.severity);
    }
  });

  it('never repairs or mutates data — findings are observations only', async () => {
    const findings = await getIntegrityFindings();
    // Re-running must be idempotent: these are read-only aggregates.
    const again = await getIntegrityFindings();
    expect(again.map((f) => f.count)).toEqual(findings.map((f) => f.count));
  });
});