import type { FlowStage, FlowStageStatus, OrderFlowStage } from '../api/flow-types';
import type { Tone } from './status';

/**
 * Pure presentation helpers for Order Flow Intelligence (Novelty 3).
 * Accessibility rule (spec §37): status is ALWAYS carried by text + icon,
 * never by color alone — the tone is supplementary.
 */

export const FLOW_STAGE_LABELS: Record<FlowStage, string> = {
  queue: 'Kitchen queue',
  preparation: 'Preparation',
  serving: 'Serving',
  settlement: 'Settlement (bill + payment)',
};

export const FLOW_STAGE_LABELS_SHORT: Record<FlowStage, string> = {
  queue: 'Kitchen queue',
  preparation: 'Preparation',
  serving: 'Serving',
  settlement: 'Settlement',
};

export function stageStatusTone(status: FlowStageStatus): Tone {
  switch (status) {
    case 'NORMAL':
      return 'green';
    case 'ELEVATED':
      return 'orange';
    case 'DELAYED':
      return 'red';
    default:
      return 'slate';
  }
}

export function stageStatusIcon(status: FlowStageStatus): string {
  switch (status) {
    case 'NORMAL':
      return '✓';
    case 'ELEVATED':
      return '▲';
    case 'DELAYED':
      return '⚠';
    default:
      return '—';
  }
}

export function stageStatusLabel(status: FlowStageStatus): string {
  switch (status) {
    case 'NORMAL':
      return 'Normal';
    case 'ELEVATED':
      return 'Elevated';
    case 'DELAYED':
      return 'Delayed';
    default:
      return 'No data';
  }
}

/** "8m 42s" / "42s" / "1h 03m" — matches the backend's documented formatting. */
export function formatFlowDuration(seconds: number | null): string {
  if (seconds === null || seconds < 0) return '—';
  const safe = Math.round(seconds);
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const rest = safe % 60;
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, '0')}m`;
  if (minutes > 0) return `${minutes}m ${String(rest).padStart(2, '0')}s`;
  return `${rest}s`;
}

/** Clock-style elapsed for live timers (spec §17: 08:42). */
export function formatFlowClock(seconds: number | null): string {
  if (seconds === null || seconds < 0) return '--:--';
  const safe = Math.round(seconds);
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const rest = safe % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
  }
  return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
}

/** Wall-clock HH:MM for a recorded event instant (timeline labels). */
export function formatFlowTime(iso: string | null): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '—';
  return parsed.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/** The seconds the flow panel should tick with: completed duration or live running timer. */
export function stageSeconds(stage: OrderFlowStage): number | null {
  return stage.isCurrent ? stage.runningSeconds : stage.durationSeconds;
}
