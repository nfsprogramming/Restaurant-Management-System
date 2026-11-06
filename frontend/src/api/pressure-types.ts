/**
 * Queue Pressure Index — frontend types (Novelty 9).
 *
 * These mirror `backend-node/src/services/pressure-calculation.service.ts`
 * exactly. Nothing here is a convenience alias: a component that wants a
 * pressure state has to handle every state in the union, including
 * INSUFFICIENT_DATA and NO_DATA, so a thin baseline can never render as
 * "normal" by accident.
 */

export type PressureState =
  | 'NO_DATA'
  | 'INSUFFICIENT_DATA'
  | 'NORMAL'
  | 'ELEVATED'
  | 'HIGH'
  | 'CRITICAL';

export type PressureModelStatus =
  | 'BASELINE_ACTIVE'
  | 'ML_ACTIVE'
  | 'INSUFFICIENT_DATA'
  | 'MODEL_UNAVAILABLE'
  | 'NOT_SUPPORTED'
  | 'DETERMINISTIC';

export type PressureFreshnessLevel = 'LIVE' | 'RECENT' | 'STALE' | 'OFFLINE' | 'ERROR';

export type BaselineType =
  | 'CAPACITY_RATIO'
  | 'HISTORICAL_PERCENTILE'
  | 'ALLOCATION_FEASIBILITY'
  | 'DOCUMENTED_THRESHOLD'
  | 'NOT_AVAILABLE';

export interface PressureFreshness {
  generatedAt: string;
  observedAt: string | null;
  freshness: PressureFreshnessLevel;
  source: string;
  ageSeconds: number | null;
}

export interface PressureBaseline {
  type: BaselineType;
  value: number;
  basis: string;
  samples: { observed: number; required: number } | null;
}

export interface PressureEvidenceLine {
  label: string;
  observed: string;
  comparison: string;
}

export type PressureSignal = 'kitchen' | 'orderFlow' | 'tables' | 'demand';
export type NotSupportedSignal = 'reservations' | 'inventory' | 'waste';

export interface PressureComponent {
  signal: PressureSignal;
  label: string;
  state: PressureState;
  observedValue: number;
  observedUnit: string;
  baseline: PressureBaseline;
  deviationPercent: number | null;
  comparison: string;
  evidence: PressureEvidenceLine[];
  freshness: PressureFreshness;
  modelStatus: PressureModelStatus;
  limitations: string[];
}

export interface NotSupportedComponent {
  signal: NotSupportedSignal;
  label: string;
  state: 'NOT_SUPPORTED';
  missingEntities: string[];
  reason: string;
}

export interface OverallPressure {
  state: PressureState;
  primarySignals: string[];
  evidenceCount: number;
  contributingSignals: string[];
  summary: string;
  detail: string[];
  freshness: PressureFreshness;
  limitations: string[];
}

export interface PressureIndex {
  generatedAt: string;
  overall: OverallPressure;
  components: {
    kitchen: PressureComponent;
    orderFlow: PressureComponent;
    tables: PressureComponent;
    demand: PressureComponent;
    reservations: NotSupportedComponent;
    inventory: NotSupportedComponent;
    waste: NotSupportedComponent;
  };
  methodology: {
    version: string;
    aggregation: 'RULE_BASED_DECORRELATED';
    correlatedGroups: string[][];
    weights: null;
    compositeScore: null;
  };
}

export interface PressureExplanation {
  generatedAt: string;
  signal: string;
  explanation: {
    state: PressureState | 'NOT_SUPPORTED';
    label: string;
    reason: string | null;
    evidence: PressureEvidenceLine[];
    baseline: PressureBaseline | null;
    deviationPercent: number | null;
    freshness: PressureFreshness | null;
    modelStatus: PressureModelStatus;
    limitations: string[];
    missingEntities?: string[];
  };
}

export interface PressureHistoryPoint {
  at: string;
  state: string;
  reason: string;
}

export interface PressureHistory {
  generatedAt: string;
  interval: string;
  from: string;
  to: string;
  available: boolean;
  points: PressureHistoryPoint[];
  note: string;
  limitation: string;
}