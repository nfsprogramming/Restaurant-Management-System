import { PRESSURE_THRESHOLDS, type KitchenActiveSnapshot } from './kitchen-load.service.js';
import type {
  ArrivalStats,
  HorizonPrediction,
  ItemsPerOrder,
  Uncertainty,
} from './kitchen-prediction.service.js';

/**
 * Deterministic explanation layer (Novelty 2 — spec §18/§19).
 *
 * Every entry is derived from numbers that were ACTUALLY used to compute the
 * prediction — feature → evidence → template → text. No LLM, no invented
 * reasons, no causal claims: effects are phrased as "associated with" /
 * "expected to", and a factor that did not influence the model output is
 * never presented as if it did.
 *
 * The rules are ordered most-operationally-significant first.
 */

export interface Explanation {
  /** Stable rule id — the frontend keys styling/tests off this, never off prose. */
  feature: string;
  label: string;
  evidence: string;
  effect: string;
}

export interface ExplanationInput {
  snapshot: KitchenActiveSnapshot;
  stats: ArrivalStats;
  avgItems: ItemsPerOrder;
  predictions: HorizonPrediction[];
  furthestPrediction: HorizonPrediction;
  furthestUncertainty: Uncertainty;
  capacityItems: number;
  serviceTimeMin: number;
}

export function buildExplanations(input: ExplanationInput): Explanation[] {
  const explanations: Explanation[] = [];
  const {
    snapshot,
    stats,
    avgItems,
    furthestPrediction,
    furthestUncertainty,
    capacityItems,
    serviceTimeMin,
  } = input;
  const horizon = furthestPrediction.horizonMinutes;

  // 1. The current queue — the component carried into every horizon.
  if (snapshot.workloadItems > 0) {
    explanations.push({
      feature: 'current_queue',
      label: 'Current kitchen queue',
      evidence: `${snapshot.pendingItems} pending + ${snapshot.preparingItems} preparing item(s) across ${snapshot.activeOrders} active order(s)`,
      effect: `Associated with the baseline of the prediction — about ${furthestPrediction.carriedItems} item(s) of this queue are expected to remain at +${horizon} min under the assumed throughput.`,
    });
  }

  // 2. Observed arrival demand — the measured forward-looking component.
  if (stats.available && stats.trailingWindowArrivals > 0) {
    explanations.push({
      feature: 'observed_arrivals',
      label: 'Recent order arrival rate',
      evidence: `${stats.trailingWindowArrivals} order(s) observed in the last ${stats.windowMinutes} min (${stats.ratePerMinute.toFixed(2)}/min)`,
      effect: `Associated with about ${furthestPrediction.expectedNewItems} new item(s) expected to enter the kitchen by +${horizon} min (at ${avgItems.measured ? 'measured' : 'configured default'} ${round(avgItems.value)} items/order).`,
    });
  } else {
    explanations.push({
      feature: 'arrivals_unmeasured',
      label: stats.available ? 'No recent arrivals' : 'Arrival history unavailable',
      evidence: stats.available
        ? `No order arrivals observed in the last ${stats.windowMinutes} min`
        : 'The event history feeding arrival rate could not be read',
      effect: `The prediction assumes no new demand beyond the current queue for +${horizon} min; it is expected to understate load if arrivals pick up.`,
    });
  }

  // 3. Drain assumption — make the throughput assumption visible, not hidden.
  if (furthestPrediction.drainedItems > 0) {
    const throughput = capacityItems / serviceTimeMin;
    explanations.push({
      feature: 'drain_assumption',
      label: 'Kitchen throughput assumption',
      evidence: `Configured capacity ${capacityItems} items with ${serviceTimeMin} min service time ≈ ${round(throughput)} item(s)/min`,
      effect: `About ${furthestPrediction.drainedItems} queued item(s) are expected to clear by +${horizon} min under this assumption.`,
    });
  }

  // 4. Dominant category of the active pipeline (evidence from real items).
  const top = snapshot.topCategories[0];
  if (top && top.items >= 3) {
    explanations.push({
      feature: 'dominant_category',
      label: 'Dominant item category',
      evidence: `${top.category}: ${top.items} of ${snapshot.workloadItems} active item(s)`,
      effect: 'Indicates where preparation work concentrates; the load model counts items identically regardless of category.',
    });
  }

  // 5. Capacity pressure at the furthest horizon.
  if (furthestPrediction.predictedLoadPercent >= PRESSURE_THRESHOLDS.high) {
    explanations.push({
      feature: 'capacity_pressure',
      label: 'Predicted capacity pressure',
      evidence: `Predicted load ${furthestPrediction.predictedLoadPercent}% of the configured ${capacityItems}-item capacity at +${horizon} min`,
      effect: 'The kitchen queue is expected to approach or exceed its configured working capacity; pacing or staffing changes are associated with relieving it.',
    });
  }

  // 6. High dispersion — tell the operator the point estimate is soft.
  if (
    furthestUncertainty.level === 'HIGH'
    && furthestUncertainty.coefficientOfVariation !== null
  ) {
    explanations.push({
      feature: 'high_dispersion',
      label: 'High demand variability',
      evidence: `Order arrivals vary widely across recent ${stats.windowMinutes}-min windows (CV ${furthestUncertainty.coefficientOfVariation.toFixed(2)})`,
      effect: 'The point prediction is associated with wider uncertainty; use the expected range rather than the single number.',
    });
  }

  return explanations;
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
