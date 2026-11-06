import { getPressureIndex } from './pressure.service.js';
import { getFlowSummary } from './order-flow.service.js';
import { getKitchenLoad } from './kitchen-prediction.service.js';
import { getMenuDemand } from './menu-demand.service.js';
import { getAllocation } from './table-allocation.service.js';
import { getOverview } from './dashboard.service.js';
import { buildSupplyResponse } from './supply-intelligence.service.js';
import { getAttentionQueue } from './attention.service.js';
import { listAllTables, listActiveOrders } from '../repositories/table-allocation.repository.js';
import { listItemDemand } from '../repositories/menu-demand.repository.js';
import { getIntegrityFindings } from '../repositories/supply-integrity.repository.js';
import { logger } from '../config/logger.js';
import type { CopilotIntent } from '../validators/copilot.validators.js';

/**
 * COPILOT TOOL REGISTRY (Novelty 7).
 *
 * THE RULE: a tool is a THIN ADAPTER over a service that already exists. There
 * is no SQL in this file and no business rule in this file. Every tool either
 * calls a Novelty 1–10 service or a repository the owning service already
 * uses, then projects the answer into a small structured shape.
 *
 *   Copilot → Tool → existing service → existing repository → PostgreSQL
 *
 * If a tool ever needs its own query, that is the signal that the owning
 * service should grow the method instead.
 */

export interface ToolResult {
  /** Stable tool id, echoed in the response so the caller can see what ran. */
  tool: string;
  /** Present when the underlying source could not be read. */
  unavailable: boolean;
  /** The numbers the answer is built from — never prose invented by the tool. */
  data: Record<string, unknown>;
  /** Short factual statements assembled from `data`, no interpretation. */
  facts: string[];
}

export interface CopilotTool {
  name: string;
  intent: CopilotIntent;
  description: string;
  run: () => Promise<ToolResult>;
}

function ok(tool: string, data: Record<string, unknown>, facts: string[]): ToolResult {
  return { tool, unavailable: false, data, facts };
}

function fail(tool: string, reason: string): ToolResult {
  return { tool, unavailable: true, data: { reason }, facts: [reason] };
}

/** Wraps a tool so a failing source degrades to `unavailable` instead of 500. */
async function guard(tool: string, fn: () => Promise<ToolResult>): Promise<ToolResult> {
  try {
    return await fn();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.warn({ err, tool }, 'copilot tool source unavailable');
    return fail(tool, `The ${tool} data source could not be read (${message}).`);
  }
}

// --- tools -------------------------------------------------------------------

const tableStatusTool: CopilotTool = {
  name: 'getTableStatus',
  intent: 'TABLE_STATUS',
  description: 'Current occupancy of every table, with the active-order override applied.',
  run: () =>
    guard('getTableStatus', async () => {
      const [tables, activeOrders] = await Promise.all([listAllTables(), listActiveOrders()]);
      const activeByTable = new Map(activeOrders.map((order) => [order.tableNumber, order.orderId]));

      const rows = tables.map((table) => {
        const activeOrder = activeByTable.get(table.tableNumber) ?? null;
        const occupied = activeOrder !== null || table.status === 'OCCUPIED';
        return {
          tableNumber: table.tableNumber,
          capacity: table.capacity,
          declaredStatus: table.status,
          occupied,
          activeOrderId: activeOrder,
          overriddenByOrder: activeOrder !== null && table.status !== 'OCCUPIED',
        };
      });

      const free = rows.filter((row) => !row.occupied && row.declaredStatus !== 'RESERVED');
      const held = rows.filter((row) => row.declaredStatus === 'RESERVED');
      const occupied = rows.filter((row) => row.occupied);
      const freeSeats = free.reduce((sum, row) => sum + row.capacity, 0);
      const overridden = rows.filter((row) => row.overriddenByOrder).length;

      return ok(
        'getTableStatus',
        {
          totalTables: rows.length,
          occupiedTables: occupied.length,
          availableTables: free.length,
          heldTables: held.length,
          availableSeats: freeSeats,
          tables: rows,
        },
        [
          `${occupied.length} of ${rows.length} tables are occupied.`,
          `${free.length} tables are available (${freeSeats} seats).`,
          held.length > 0
            ? `${held.length} table(s) are held with status RESERVED — a manual staff hold with no booking record behind it.`
            : 'No tables are currently held.',
          overridden > 0
            ? `${overridden} table(s) have an active order despite a non-OCCUPIED status column; the order row is treated as the stronger evidence.`
            : 'Table status columns agree with their active orders.',
        ],
      );
    }),
};

const orderStatusTool: CopilotTool = {
  name: 'getOrderStatus',
  intent: 'ORDER_STATUS',
  description: 'Active orders and the status breakdown.',
  run: () =>
    guard('getOrderStatus', async () => {
      const active = await listActiveOrders();
      const byStatus = new Map<string, number>();
      for (const order of active) {
        byStatus.set(order.status, (byStatus.get(order.status) ?? 0) + 1);
      }

      return ok(
        'getOrderStatus',
        {
          activeCount: active.length,
          byStatus: Object.fromEntries(byStatus),
          orders: active.map((order) => ({
            orderId: order.orderId,
            tableNumber: order.tableNumber,
            status: order.status,
          })),
        },
        [
          `${active.length} order(s) are currently active.`,
          ...[...byStatus.entries()].map(([status, count]) => `${count} order(s) are in ${status}.`),
        ],
      );
    }),
};

const orderFlowTool: CopilotTool = {
  name: 'getOrderFlow',
  intent: 'ORDER_FLOW',
  description: 'Stage durations, delayed orders and the dominant bottleneck.',
  run: () =>
    guard('getOrderFlow', async () => {
      const summary = await getFlowSummary();
      const delayed = summary.activeOrders.filter(
        (flow) => flow.primaryBottleneck?.status === 'DELAYED',
      );
      const elevated = summary.activeOrders.filter(
        (flow) => flow.primaryBottleneck?.status === 'ELEVATED',
      );

      const bottlenecks = summary.activeOrders
        .filter((flow) => flow.primaryBottleneck)
        .sort((a, b) => (b.primaryBottleneck?.seconds ?? 0) - (a.primaryBottleneck?.seconds ?? 0))
        .slice(0, 5)
        .map((flow) => ({
          orderId: flow.orderId,
          stage: flow.primaryBottleneck?.stage ?? null,
          seconds: flow.primaryBottleneck?.seconds ?? null,
          status: flow.primaryBottleneck?.status ?? null,
        }));

      return ok(
        'getOrderFlow',
        {
          activeCount: summary.counts.active,
          delayedCount: summary.counts.delayed,
          elevatedCount: summary.counts.elevated,
          byStage: summary.counts.byStage,
          historicalAvailable: summary.historical.available,
          bottlenecks,
        },
        [
          `${summary.counts.active} order(s) in flight, ${summary.counts.delayed} classified DELAYED and ${summary.counts.elevated} ELEVATED.`,
          summary.historical.available
            ? 'Stage durations are being compared against the historical percentile baseline.'
            : 'No historical stage baseline is available yet, so the documented FLOW_* thresholds are in use.',
          ...delayed.slice(0, 3).map((flow) => {
            const bottleneck = flow.primaryBottleneck;
            return `${flow.orderId} has been in ${bottleneck?.stage} for ${Math.round((bottleneck?.seconds ?? 0) / 60)} min, past its comparable duration.`;
          }),
          elevated.length > 0 && delayed.length === 0
            ? `${elevated.length} order(s) are above the median for their stage but still inside the expected range.`
            : '',
        ].filter(Boolean),
      );
    }),
};

const queuePressureTool: CopilotTool = {
  name: 'getQueuePressure',
  intent: 'QUEUE_PRESSURE',
  description: 'Operational pressure overall and per signal, with its evidence.',
  run: () =>
    guard('getQueuePressure', async () => {
      const index = await getPressureIndex();
      return ok(
        'getQueuePressure',
        {
          overallState: index.overall.state,
          summary: index.overall.summary,
          primarySignals: index.overall.primarySignals,
          detail: index.overall.detail,
          components: Object.fromEntries(
            Object.entries(index.components).map(([key, component]) => [
              key,
              'comparison' in component
                ? { state: component.state, comparison: component.comparison }
                : { state: component.state, reason: component.reason },
            ]),
          ),
          methodology: index.methodology,
        },
        [
          `Overall operational pressure is ${index.overall.state}.`,
          index.overall.summary,
          ...index.overall.detail,
        ],
      );
    }),
};

const kitchenLoadTool: CopilotTool = {
  name: 'getKitchenLoad',
  intent: 'KITCHEN_LOAD',
  description: 'Current kitchen workload plus the Novelty 2 baseline prediction.',
  run: () =>
    guard('getKitchenLoad', async () => {
      const load = await getKitchenLoad();
      const horizon = load.prediction[load.prediction.length - 1] ?? null;

      return ok(
        'getKitchenLoad',
        {
          workloadItems: load.current.workloadItems,
          pendingItems: load.current.pendingItems,
          preparingItems: load.current.preparingItems,
          activeOrders: load.current.activeOrders,
          capacityItems: load.current.capacityItems,
          loadPercent: load.current.loadPercent,
          pressure: load.current.pressure,
          prediction: horizon
            ? {
                horizonMinutes: horizon.horizonMinutes,
                predictedWorkloadItems: horizon.predictedWorkloadItems,
                predictedLoadPercent: horizon.predictedLoadPercent,
              }
            : null,
          uncertainty: load.uncertainty,
          modelVersion: load.model.version,
          mlStatus: load.model.mlStatus,
          notes: load.notes,
        },
        [
          `${load.current.workloadItems} item(s) are queued across ${load.current.activeOrders} active kitchen order(s) — ${load.current.loadPercent}% of the ${load.current.capacityItems}-item configured capacity.`,
          `${load.current.pendingItems} awaiting preparation, ${load.current.preparingItems} in preparation.`,
          horizon
            ? `PREDICTED at +${horizon.horizonMinutes} min: ${horizon.predictedWorkloadItems} item(s) (${horizon.predictedLoadPercent}% of capacity), model ${load.model.version}, uncertainty ${load.uncertainty.level}.`
            : 'No prediction horizon is available.',
          ...load.notes,
        ],
      );
    }),
};

const menuDemandTool: CopilotTool = {
  name: 'getMenuDemand',
  intent: 'MENU_DEMAND',
  description: 'Dish demand, category mix and the Novelty 5 readiness gate.',
  run: () =>
    guard('getMenuDemand', async () => {
      const demand = await getMenuDemand();
      const top = [...demand.items]
        .sort((a, b) => b.demand.netUnits - a.demand.netUnits)
        .slice(0, 5);

      return ok(
        'getMenuDemand',
        {
          totals: demand.totals,
          topItems: top.map((item) => ({
            foodId: item.foodId,
            name: item.name,
            category: item.category,
            netUnits: item.demand.netUnits,
            ordersWithItem: item.ordersWithItem,
            available: item.available,
          })),
          categories: demand.categories,
          readiness: {
            status: demand.readiness.status,
            evidence: demand.readiness.evidence,
            forecastStatus: demand.readiness.forecast.status,
          },
        },
        [
          `${demand.totals.netUnits} net unit(s) recorded: ${demand.totals.completedUnits} completed, ${demand.totals.inFlightUnits} in flight, ${demand.totals.cancelledUnits} cancelled.`,
          top.length > 0
            ? `Best sellers by units: ${top.map((item) => `${item.name} (${item.demand.netUnits})`).join(', ')}.`
            : 'No item has recorded demand yet.',
          demand.readiness.status === 'AVAILABLE'
            ? 'Time-based demand patterns are available.'
            : `Time-based demand patterns are withheld: the history gate is not met (${demand.readiness.evidence.distinctDays} distinct day(s), ${demand.readiness.evidence.events} event(s) across ${demand.readiness.evidence.spanDays.toFixed(3)} days).`,
          'These are DISH demand figures. They are not ingredient consumption — no recipe data exists.',
        ],
      );
    }),
};

const inventoryTool: CopilotTool = {
  name: 'getInventoryStatus',
  intent: 'INVENTORY',
  description: 'Reports the inventory capability boundary rather than a stock level.',
  run: () =>
    guard('getInventoryStatus', async () => {
      const [rows, integrity] = await Promise.all([listItemDemand(), getIntegrityFindings()]);
      const response = buildSupplyResponse(
        rows.map((row) => ({
          id: row.id,
          name: row.name,
          category: row.category,
          available: row.available,
          netUnits: row.completedUnits + row.inFlightUnits,
          ordersWithItem: row.ordersWithItem,
        })),
        integrity,
      );

      const supported = response.capabilities.filter(
        (capability) => capability.status === 'SUPPORTED',
      );

      return ok(
        'getInventoryStatus',
        {
          status: response.status,
          supportedCapabilities: supported.map((capability) => capability.capability),
          unsupportedCount: response.capabilities.length - supported.length,
          listingWithoutDemand: response.listingWithoutDemand,
          note: response.summary.note,
        },
        [
          'Inventory and waste tracking are NOT_SUPPORTED in this system: no InventoryItem, StockMovement, Recipe, Purchase, Supplier or WasteRecord entity exists.',
          'MenuItem.available is a catalogue listing flag with no quantity behind it, so it is never read as a stock level.',
          supported.length > 0
            ? `The adjacent signals that ARE supported: ${supported.map((capability) => capability.capability).join(', ')}.`
            : '',
          response.listingWithoutDemand.length > 0
            ? `${response.listingWithoutDemand.length} dish(es) are listed but have no recorded demand: ${response.listingWithoutDemand.map((entry) => entry.name).join(', ')}. That is a menu observation, not a stock level.`
            : '',
        ].filter(Boolean),
      );
    }),
};

const tableAllocationTool: CopilotTool = {
  name: 'getTableAllocation',
  intent: 'TABLE_ALLOCATION',
  description: 'Feasibility of seating a party, via the Novelty 4 constraint engine.',
  run: () =>
    guard('getTableAllocation', async () => {
      // The Copilot is read-only, so it reports feasibility for the smallest
      // bookable party rather than picking a table for a specific party. The
      // authoritative advisory endpoint remains GET /tables/allocation?partySize=N.
      const tables = await listAllTables();
      const capacities = tables.map((table) => table.capacity);
      const partySize = capacities.length > 0 ? Math.min(...capacities) : 1;
      const allocation = await getAllocation(partySize);

      return ok(
        'getTableAllocation',
        {
          referencePartySize: partySize,
          summary: allocation.summary,
          recommendations: allocation.recommendations.map((candidate) => ({
            tableNumber: candidate.tableNumber,
            capacity: candidate.capacity,
            seatsSpare: candidate.seatsSpare,
          })),
          method: allocation.method,
        },
        [
          allocation.summary.validCandidates > 0
            ? `${allocation.summary.validCandidates} table(s) can currently seat a party of ${partySize} (the smallest group this floor can hold).`
            : `No table can currently seat a party of ${partySize}. ${allocation.summary.occupiedOrHeld} table(s) are occupied or held.`,
          `Ranking is ${allocation.method.ranking}. There is no 0-100 score — a weighted model with invented weights would not be honest here.`,
          'Assignment authority stays with POST /orders (atomic table claim) and PUT /tables/:n/status. This is advisory only.',
        ],
      );
    }),
};

const digitalTwinTool: CopilotTool = {
  name: 'getDigitalTwinSummary',
  intent: 'DIGITAL_TWIN',
  description: 'Whole-floor operational snapshot: tables, kitchen, orders and attention queue.',
  run: () =>
    guard('getDigitalTwinSummary', async () => {
      const [pressure, kitchen, attention] = await Promise.all([
        getPressureIndex(),
        getKitchenLoad(),
        getAttentionQueue(),
      ]);
      const [tables, active] = await Promise.all([listAllTables(), listActiveOrders()]);

      return ok(
        'getDigitalTwinSummary',
        {
          operationalState: pressure.overall.state,
          pressureSummary: pressure.overall.summary,
          activeOrders: active.length,
          totalTables: tables.length,
          kitchenWorkloadItems: kitchen.current.workloadItems,
          attentionCount: attention.items.length,
          attention: attention.items.map((item) => ({
            type: item.type,
            label: item.label,
            severity: item.severity,
          })),
        },
        [
          `Operational pressure is ${pressure.overall.state}. ${pressure.overall.summary}`,
          `${active.length} active order(s) across ${tables.length} table(s).`,
          `Kitchen workload is ${kitchen.current.workloadItems} item(s) (${kitchen.current.loadPercent}% of capacity).`,
          attention.items.length === 0
            ? 'Nothing currently needs operator attention.'
            : `${attention.items.length} situation(s) need attention: ${attention.items.map((item) => item.label).join('; ')}.`,
        ],
      );
    }),
};

const generalOperationTool: CopilotTool = {
  name: 'getGeneralOperation',
  intent: 'GENERAL_OPERATION',
  description: 'Cross-cutting operational summary when no single domain matches.',
  run: () =>
    guard('getGeneralOperation', async () => {
      const [pressure, overview] = await Promise.all([getPressureIndex(), getOverview()]);

      return ok(
        'getGeneralOperation',
        {
          operationalState: pressure.overall.state,
          pressureSummary: pressure.overall.summary,
          overview,
        },
        [
          `Operational pressure is ${pressure.overall.state}. ${pressure.overall.summary}`,
          `${overview.totalOrders} order(s) recorded, ${overview.activeOrdersCount} active, ${overview.availableTablesCount} of ${overview.totalTables} tables available.`,
          'Ask about the kitchen, tables, order flow, pressure, demand or inventory for a specific answer.',
        ],
      );
    }),
};

export const COPILOT_TOOLS: Record<CopilotIntent, CopilotTool> = {
  TABLE_STATUS: tableStatusTool,
  ORDER_STATUS: orderStatusTool,
  ORDER_FLOW: orderFlowTool,
  QUEUE_PRESSURE: queuePressureTool,
  KITCHEN_LOAD: kitchenLoadTool,
  MENU_DEMAND: menuDemandTool,
  INVENTORY: inventoryTool,
  TABLE_ALLOCATION: tableAllocationTool,
  DIGITAL_TWIN: digitalTwinTool,
  GENERAL_OPERATION: generalOperationTool,
};

export function toolsForIntent(intent: CopilotIntent): CopilotTool[] {
  return [COPILOT_TOOLS[intent]];
}