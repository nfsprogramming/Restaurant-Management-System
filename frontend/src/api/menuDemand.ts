import { http } from './client';

/**
 * Menu demand intelligence client (Novelty 5).
 *
 * Mirrors backend-node/src/services/menu-demand.service.ts. Read-only: this
 * feature never writes prices, availability, or any purchasing decision.
 *
 * Every capability carries its own status. `INSUFFICIENT_DATA` is a first-class
 * state, not an error — the UI must render it as an explanation, never hide it
 * and never substitute a made-up number.
 */

export type CapabilityStatus = 'AVAILABLE' | 'INSUFFICIENT_DATA';
export type TrendStatus = 'INCREASING' | 'DECREASING' | 'STABLE' | 'INSUFFICIENT_DATA';
export type ForecastStatus =
  | 'BASELINE_ACTIVE'
  | 'ML_ACTIVE'
  | 'INSUFFICIENT_DATA'
  | 'MODEL_UNAVAILABLE';
export type DemandStatus = 'HAS_DEMAND' | 'NO_RECORDED_DEMAND';

export interface DemandSplit {
  /** Non-cancelled units — the demand figure used throughout. */
  netUnits: number;
  completedUnits: number;
  inFlightUnits: number;
  cancelledUnits: number;
  orderedUnits: number;
}

export interface ItemDemandView {
  foodId: number;
  name: string;
  category: string;
  price: number;
  /** Current catalogue availability. NOT availability history. */
  available: boolean;
  demand: DemandSplit;
  ordersWithItem: number;
  unitsPerOrder: number | null;
  revenueExGst: number;
  unitSharePercent: number;
  orderSharePercent: number;
  demandStatus: DemandStatus;
  forecastStatus: ForecastStatus;
  forecastReason: string;
}

export interface CategoryDemandView {
  category: string;
  netUnits: number;
  ordersWithItem: number;
  revenueExGst: number;
  unitSharePercent: number;
}

export interface SufficiencyCheck {
  name: string;
  required: string;
  observed: string;
  passed: boolean;
  rationale: string;
}

export interface ReadinessEnvelope {
  status: CapabilityStatus;
  evidence: {
    events: number;
    eventsJoiningLiveOrder: number;
    eventsOrphaned: number;
    distinctDays: number;
    spanDays: number;
    maxEventsForSingleItem: number;
    earliestEventAt: string | null;
    latestEventAt: string | null;
  };
  checks: SufficiencyCheck[];
  trend: { status: TrendStatus; changePercent: number | null; reason: string };
  peakPeriod: {
    status: CapabilityStatus;
    bucketsUtc: { hourUtc: number; units: number }[];
    peakHourUtc: number | null;
    reason: string;
  };
  dayOfWeek: {
    status: CapabilityStatus;
    buckets: { dayOfWeek: number; units: number }[];
    reason: string;
  };
  forecast: { status: ForecastStatus; reason: string };
  notes: string[];
}

export interface MenuDemandResponse {
  generatedAt: string;
  totals: {
    netUnits: number;
    completedUnits: number;
    inFlightUnits: number;
    cancelledUnits: number;
    orderedUnits: number;
    revenueExGst: number;
    menuItems: number;
    itemsWithDemand: number;
    itemsWithoutDemand: number;
  };
  denominators: { unitShare: string; orderShare: string; revenueShare: string };
  items: ItemDemandView[];
  categories: CategoryDemandView[];
  unattributed: { itemName: string; units: number }[];
  readiness: ReadinessEnvelope;
  integrity: { invalidCapacityOrPriceItems: number; duplicateNames: string[] };
}

export interface ItemDemandResponse {
  item: ItemDemandView | null;
  readiness: ReadinessEnvelope;
  generatedAt: string;
}

export function getMenuDemand(): Promise<MenuDemandResponse> {
  return http.get<MenuDemandResponse>('/menu/demand');
}

export function getItemDemand(foodId: number): Promise<ItemDemandResponse> {
  return http.get<ItemDemandResponse>(`/menu/demand/${foodId}`);
}