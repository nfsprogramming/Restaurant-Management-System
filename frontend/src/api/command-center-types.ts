import type {
  BaselineType,
  NotSupportedComponent,
  OverallPressure,
  PressureComponent,
  PressureFreshness,
  PressureFreshnessLevel,
  PressureIndex,
  PressureState,
} from './pressure-types';

/**
 * Restaurant Command Center types (Novelty 10).
 *
 * These mirror `backend-node/src/services/command-center.service.ts`. The
 * `SectionEnvelope` is the important one: it is why a failing module degrades
 * a single card instead of blanking the dashboard, and why `data` can be null
 * without the UI having to guess whether that means "loading" or "empty".
 */

export type AttentionType =
  | 'kitchenBacklog'
  | 'orderDelay'
  | 'tableCapacity'
  | 'paymentPending'
  | 'realtimeDegraded';

export type AttentionState = 'ACTIVE';
export type AttentionSeverity = 'INFO' | 'ATTENTION' | 'URGENT';

export interface AttentionEvidenceLine {
  label: string;
  observed: string;
  comparison: string;
}

export interface AttentionItem {
  id: string;
  type: AttentionType;
  label: string;
  state: AttentionState;
  lifecycle: {
    supported: AttentionState[];
    acknowledgement: 'NOT_PERSISTED';
    acknowledgementReason: string;
  };
  severity: AttentionSeverity;
  severityBasis: string;
  entityKey: string;
  entities: string[];
  entityCount: number;
  source: string;
  observedAt: string;
  freshness: 'LIVE' | 'RECENT' | 'STALE';
  description: string;
  evidence: AttentionEvidenceLine[];
  drillDown: { label: string; href: string };
}

export type CommandCenterSection =
  | 'pressure'
  | 'kitchen'
  | 'floor'
  | 'orders'
  | 'demand'
  | 'supply'
  | 'attention'
  | 'predictions'
  | 'recentChanges';

export type SectionStatus = 'AVAILABLE' | 'DEGRADED' | 'UNAVAILABLE' | 'NOT_SUPPORTED';
export type OperationalState = 'LIVE' | 'DEGRADED' | 'STALE' | 'OFFLINE';

export interface SectionFreshness {
  observedAt: string | null;
  generatedAt: string;
  freshness: PressureFreshnessLevel;
  ageSeconds: number | null;
  source: string;
}

export interface SectionEnvelope<T> {
  status: SectionStatus;
  reason?: string;
  data: T | null;
}

export interface FloorTable {
  tableNumber: number;
  capacity: number;
  status: string;
  activeOrders: number;
  overriddenByOrder: boolean;
}

export interface FloorSection {
  totalTables: number;
  occupiedTables: number;
  availableTables: number;
  heldTables: number;
  totalSeats: number;
  availableSeats: number;
  tables: FloorTable[];
}

export interface DemandSection {
  totals: {
    completedUnits: number;
    inFlightUnits: number;
    cancelledUnits: number;
    netUnits: number;
    revenueExGst: number;
    menuItems: number;
  };
  topItems: { foodId: number; name: string; category: string; netUnits: number; ordersWithItem: number }[];
  categories: { category: string; netUnits: number; revenueExGst: number }[];
  readiness: {
    status: 'AVAILABLE' | 'INSUFFICIENT_DATA';
    evidence: { distinctDays: number; events: number; spanDays: number; maxEventsForSingleItem: number };
    timeBasedCapabilities: { capability: string; status: string }[];
  };
}

export interface SupplySection {
  status: 'NOT_SUPPORTED';
  supportedCapabilities: { capability: string; reason: string }[];
  unsupportedCapabilities: { capability: string; missingEntities: string[]; reason: string }[];
  listingWithoutDemand: { foodId: number; name: string; category: string }[];
  integrityFindings: {
    finding: string;
    detail: string;
    count: number;
    severity: string;
    examples: string[];
  }[];
  note: string;
}

export interface PredictionsSection {
  /** Always the literal 'PREDICTED'. Present so the UI cannot render these
   *  values without the label attached. */
  label: 'PREDICTED';
  kitchenLoad: {
    modelVersion: string;
    mlStatus: string;
    horizons: { horizonMinutes: number; predictedWorkloadItems: number; predictedLoadPercent: number }[];
    uncertainty: { level: string; method: string; horizonMinutes: number };
  } | null;
  pressureForecast: { status: 'NOT_SUPPORTED'; reason: string };
  demandForecast: { status: string; reason: string };
}

export interface ActiveOrderRow {
  orderId: string;
  tableNumber: number;
  status: string;
  items: number;
  subtotalCents: number;
}

export interface RecentChange {
  id: string;
  at: string;
  kind: string;
  summary: string;
  entities: string[];
  count: number;
}

export interface CommandCenterSnapshot {
  generatedAt: string;
  version: string;
  operationalState: OperationalState;
  freshness: SectionFreshness;
  connection: {
    state: 'CONNECTED' | 'DEGRADED' | 'OFFLINE';
    lastEventAt: string | null;
    eventsLastHour: number;
    source: string;
  };
  identity: { scope: 'SINGLE_RESTAURANT'; scopeNote: string };
  sections: {
    pressure: SectionEnvelope<PressureIndex>;
    floor: SectionEnvelope<FloorSection>;
    kitchen: SectionEnvelope<PressureComponent>;
    orders: SectionEnvelope<ActiveOrderRow[]>;
    demand: SectionEnvelope<DemandSection>;
    supply: SectionEnvelope<SupplySection>;
    attention: SectionEnvelope<AttentionItem[]>;
    predictions: SectionEnvelope<PredictionsSection>;
    recentChanges: SectionEnvelope<RecentChange[]>;
  };
  degradedSections: { section: string; status: SectionStatus; reason: string }[];
  limitations: string[];
}

export type {
  BaselineType,
  NotSupportedComponent,
  OverallPressure,
  PressureComponent,
  PressureFreshness,
  PressureIndex,
  PressureState,
};