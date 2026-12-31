/** Novelty 3 — order flow intelligence, backend contract (docs/novelty-3/05). */

export type FlowStage = 'queue' | 'preparation' | 'serving' | 'settlement';

export type FlowStageStatus = 'NORMAL' | 'ELEVATED' | 'DELAYED' | 'NOT_AVAILABLE';

export type FlowTimelineNode =
  | 'CREATED'
  | 'PREPARING'
  | 'READY'
  | 'SERVED'
  | 'COMPLETED'
  | 'PAID'
  | 'CANCELLED';

export interface OrderFlowStage {
  stage: FlowStage;
  startedAt: string | null;
  endedAt: string | null;
  /** Completed-stage duration; null when the stage has not (validly) finished. */
  durationSeconds: number | null;
  /** Live elapsed for the current stage of a non-terminal order. */
  runningSeconds: number | null;
  status: FlowStageStatus;
  basis: 'PERCENTILE' | 'THRESHOLD' | null;
  isCurrent: boolean;
}

export interface OrderFlowExplanation {
  feature: string;
  text: string;
}

export interface OrderPrimaryBottleneck {
  stage: FlowStage;
  seconds: number;
  status: Exclude<FlowStageStatus, 'NOT_AVAILABLE'>;
  basis: 'PERCENTILE' | 'THRESHOLD' | 'LARGEST_RECORDED';
}

export interface OrderFlowDetail {
  orderId: string;
  tableNumber: number;
  status: string;
  isTerminal: boolean;
  /** Anchor instant for client-side live timers. */
  generatedAt: string;
  timeline: { node: FlowTimelineNode; at: string | null }[];
  stages: OrderFlowStage[];
  totalDurationSeconds: number | null;
  primaryBottleneck: OrderPrimaryBottleneck | null;
  explanations: OrderFlowExplanation[];
  dataQualityFlags: string[];
}

export interface FlowStageBaseline {
  stage: FlowStage;
  samples: number;
  medianSeconds: number | null;
  p75Seconds: number | null;
  p90Seconds: number | null;
  eligible: boolean;
}

export interface FlowSummary {
  generatedAt: string;
  counts: {
    active: number;
    delayed: number;
    elevated: number;
    byStage: Record<FlowStage, number>;
  };
  activeOrders: OrderFlowDetail[];
  historical: {
    available: boolean;
    gate: { minSamples: number; minMedianSeconds: number; reasons: string[] };
    quality: {
      ordersWithEvents: number;
      ordersTerminal: number;
      chainsFull: number;
      invalidSequenceOrders: number;
      duplicateTransitionOrders: number;
    };
    stages: Partial<Record<FlowStage, FlowStageBaseline>>;
    distribution: { stage: FlowStage; count: number; share: number }[] | null;
  };
  config: {
    thresholds: Record<FlowStage, { elevatedSec: number; delayedSec: number }>;
  };
}

export interface FlowSummaryParams {
  status?: 'PENDING' | 'PREPARING' | 'READY' | 'SERVED';
  stage?: FlowStage;
  minSeconds?: number;
}
