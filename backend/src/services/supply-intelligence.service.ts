import { type IntegrityFinding } from '../repositories/supply-integrity.repository.js';

/**
 * SUPPLY-CHAIN CAPABILITY DECLARATION (Novelty 6).
 *
 * This service deliberately computes NO inventory, waste, consumption,
 * forecast, reorder or expiry metric. docs/novelty-6/01 established — across
 * the Prisma schema, every migration, the Java legacy source and the live
 * database — that none of the entities those metrics require exist.
 *
 * Specification §4 Case D applies:
 *   "Do not invent a complete inventory subsystem merely for this novelty.
 *    … Then implement only safe analytics that can be supported by existing data."
 *
 * So this service does three things and nothing more:
 *
 *   1. DECLARES each absent capability as NOT_SUPPORTED, naming exactly which
 *      entities are missing. This is machine-readable: a consumer cannot
 *      mistake silence for support.
 *   2. SURFACES the one genuinely real, adjacent signal: dishes that are
 *      currently listed but have no recorded demand — a MENU observation about
 *      a listing/demand mismatch, explicitly NOT a stock level.
 *   3. CHECKS the integrity of the demand-side rows that any future recipe or
 *      inventory feature would join against, so inherited data problems are
 *      known rather than silently inherited.
 *
 * It never places a purchase order, never alters inventory, never disables a
 * menu item, and never invents a recipe.
 */

export type CapabilityStatus = 'SUPPORTED' | 'NOT_SUPPORTED' | 'BLOCKED_BY_MISSING_DATA';

export interface CapabilityDeclaration {
  capability: string;
  status: CapabilityStatus;
  /** The concrete entities/columns that are absent. Empty when supported. */
  missingEntities: string[];
  reason: string;
}

/**
 * The authoritative capability matrix. Each entry states what would have to
 * exist for the capability to become computable — this doubles as the schema
 * backlog for whoever builds inventory for real.
 */
export const SUPPLY_CAPABILITIES: CapabilityDeclaration[] = [
  {
    capability: 'stock_balance',
    status: 'NOT_SUPPORTED',
    missingEntities: ['InventoryItem', 'StockMovement'],
    reason: 'No inventory item or stock movement ledger exists, so no stock quantity can be read or derived.',
  },
  {
    capability: 'ingredient_demand_from_menu',
    status: 'BLOCKED_BY_MISSING_DATA',
    missingEntities: ['Recipe', 'RecipeIngredient'],
    reason: 'Menu demand cannot be converted to ingredient demand without an authoritative quantity per serving. Inventing recipe quantities would fabricate the core output of this feature.',
  },
  {
    capability: 'consumption_analytics',
    status: 'NOT_SUPPORTED',
    missingEntities: ['StockMovement(CONSUMPTION)', 'InventoryItem'],
    reason: 'Nothing records what the kitchen drew from stores, so consumption cannot be measured.',
  },
  {
    capability: 'waste_analytics',
    status: 'NOT_SUPPORTED',
    missingEntities: ['WasteRecord'],
    reason: 'No waste records exist. Waste is not inferred from unsold food or from purchased-minus-sold, because unsold stock is inventory or preparation loss, not recorded waste.',
  },
  {
    capability: 'waste_rate',
    status: 'NOT_SUPPORTED',
    missingEntities: ['WasteRecord', 'StockMovement', 'InventoryItem'],
    reason: 'Waste has no numerator and no meaningful denominator in this data model.',
  },
  {
    capability: 'waste_prediction',
    status: 'NOT_SUPPORTED',
    missingEntities: ['WasteRecord'],
    reason: 'Zero waste history exists; no baseline or model can be fitted or evaluated.',
  },
  {
    capability: 'inventory_pressure_forecast',
    status: 'BLOCKED_BY_MISSING_DATA',
    missingEntities: ['InventoryItem', 'StockMovement', 'Recipe', 'Purchase'],
    reason: 'Projected balance requires observed stock, expected consumption and confirmed incoming stock. None of the three inputs exists.',
  },
  {
    capability: 'inventory_status_levels',
    status: 'NOT_SUPPORTED',
    missingEntities: ['InventoryItem', 'ReorderPoint'],
    reason: 'LOW/CRITICAL/SURPLUS require a stock quantity and a threshold to compare against.',
  },
  {
    capability: 'reorder_intelligence',
    status: 'NOT_SUPPORTED',
    missingEntities: ['InventoryItem', 'ReorderPoint', 'Purchase'],
    reason: 'No stock and no reorder point exist. Decision support only; this feature would never place an order automatically even if data existed.',
  },
  {
    capability: 'lead_time_intelligence',
    status: 'NOT_SUPPORTED',
    missingEntities: ['Supplier', 'Purchase'],
    reason: 'No supplier or lead-time data exists, and lead times must never be assumed.',
  },
  {
    capability: 'expiry_intelligence',
    status: 'NOT_SUPPORTED',
    missingEntities: ['InventoryItem.expiryDate', 'Batch'],
    reason: 'No expiry or batch dates exist, so expiring/expired/safe cannot be determined.',
  },
  {
    capability: 'fefo_batch_management',
    status: 'NOT_SUPPORTED',
    missingEntities: ['Batch', 'StockMovement'],
    reason: 'First-expiry-first-out requires batch-level stock, which does not exist.',
  },
  {
    capability: 'unit_of_measure_conversion',
    status: 'NOT_SUPPORTED',
    missingEntities: ['UnitOfMeasure', 'Ingredient.unit'],
    reason: 'No unit system exists, so quantities in different units can never be added or converted.',
  },
  {
    capability: 'yield_adjustment',
    status: 'NOT_SUPPORTED',
    missingEntities: ['Ingredient.yieldFactor', 'Recipe.yield'],
    reason: 'No yield model exists; 100% usable output must not be assumed.',
  },
  {
    capability: 'menu_demand_analytics',
    status: 'SUPPORTED',
    missingEntities: [],
    reason: 'Delivered by Novelty 5 from real OrderItem/Order rows: units, orders, revenue ex-GST, cancellation split, category mix. This is DISH demand, not ingredient consumption.',
  },
  {
    capability: 'menu_listing_signal',
    status: 'SUPPORTED',
    missingEntities: [],
    reason: 'MenuItem.available exposes whether a dish is currently listed. It is a listing flag with no quantity and is never presented as a stock level.',
  },
];

export interface ListingWithoutDemand {
  foodId: number;
  name: string;
  category: string;
  listed: boolean;
  netUnits: number;
  ordersWithItem: number;
}

export interface SupplyIntelligenceResponse {
  generatedAt: string;
  status: 'BLOCKED_BY_MISSING_DATA';
  summary: {
    supportedCapabilities: number;
    unsupportedCapabilities: number;
    inventoryQueriesExecuted: 0;
    note: string;
  };
  capabilities: CapabilityDeclaration[];
  /** Menu observation (NOT inventory): listed dishes with no recorded demand. */
  listingWithoutDemand: ListingWithoutDemand[];
  /** Real, read-only integrity checks on the demand-side rows. */
  integrity: IntegrityFinding[];
  notes: string[];
}

export interface ListingRow {
  id: number;
  name: string;
  category: string;
  available: boolean;
  netUnits: number;
  ordersWithItem: number;
}

/** Projects listing/demand rows into the menu observation (pure). */
export function projectListingWithoutDemand(rows: ListingRow[]): ListingWithoutDemand[] {
  return rows
    .filter((row) => row.available && row.netUnits === 0)
    .map((row) => ({
      foodId: row.id,
      name: row.name,
      category: row.category,
      listed: true,
      netUnits: 0,
      ordersWithItem: 0,
    }));
}

export function buildSupplyResponse(
  rows: ListingRow[],
  integrity: IntegrityFinding[],
): SupplyIntelligenceResponse {
  const supported = SUPPLY_CAPABILITIES.filter((capability) => capability.status === 'SUPPORTED');

  return {
    generatedAt: new Date().toISOString(),
    status: 'BLOCKED_BY_MISSING_DATA',
    summary: {
      supportedCapabilities: supported.length,
      unsupportedCapabilities: SUPPLY_CAPABILITIES.length - supported.length,
      inventoryQueriesExecuted: 0,
      note:
        'No inventory, recipe, stock-movement, waste, expiry, purchase or supplier data exists in this system. No inventory metric is computed and none is estimated.',
    },
    capabilities: SUPPLY_CAPABILITIES,
    listingWithoutDemand: projectListingWithoutDemand(rows),
    integrity,
    notes: [
      'Every inventory, waste, consumption, forecast, reorder and expiry capability is reported NOT_SUPPORTED or BLOCKED_BY_MISSING_DATA with the missing entities named.',
      'This endpoint executes zero inventory queries because there are no inventory tables to query.',
      'Dish demand (Novelty 5) is an OUTPUT measure. It is not ingredient consumption and cannot be converted without recipes.',
      'MenuItem.available is a listing flag with no quantity; a listed dish with no sales is a menu observation, never a stock level.',
      'Waste is never inferred from unsold food or from purchased-minus-sold.',
      'Integrity findings are reported only; no record is modified or repaired.',
    ],
  };
}