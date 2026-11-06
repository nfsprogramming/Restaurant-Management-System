import type { KitchenUncertaintyLevel, KitchenPressure } from '../api/types';
import type { Tone } from './status';

/**
 * Pure presentation helpers for the predictive kitchen load panel (Novelty 2).
 * Kept free of React so the scaling math is unit-testable — the chart must
 * never distort or invent values, so every pixel position is derived here.
 */

export function pressureTone(pressure: KitchenPressure | string): Tone {
  switch (pressure) {
    case 'LOW':
      return 'green';
    case 'ELEVATED':
      return 'orange';
    case 'HIGH':
      return 'red';
    default:
      return 'slate';
  }
}

export function uncertaintyTone(level: KitchenUncertaintyLevel | string): Tone {
  switch (level) {
    case 'LOW':
      return 'green';
    case 'MEDIUM':
      return 'yellow';
    case 'HIGH':
      return 'red';
    default:
      return 'slate';
  }
}

/** Human age for the generatedAt / freshness stamps ('just now' → 'Xh ago'). */
export function formatAge(seconds: number | null): string {
  if (seconds === null || seconds < 0) return 'unknown';
  if (seconds < 45) return 'just now';
  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`;
  return `${Math.round(seconds / 3600)} h ago`;
}

export interface ChartPoint {
  horizonMinutes: number;
  loadPercent: number;
  lowPercent: number | null;
  highPercent: number | null;
  x: number;
  y: number;
  lowY: number | null;
  highY: number | null;
}

export interface ChartGeometry {
  points: ChartPoint[];
  /** Gridline percentages actually drawn (0 … maxPercent). */
  gridLines: number[];
  maxPercent: number;
  plot: { left: number; right: number; top: number; bottom: number };
}

/**
 * Scales the horizon series (index 0 = "now") into an SVG plot area.
 * Y axis: 0 at the bottom, max rounded UP to a multiple of 25 (never clips a
 * predicted value). The band uses each horizon's own [low, high] — when any
 * range is missing the band polygon is simply not drawn (nulls propagate).
 */
export function chartGeometry(
  currentLoadPercent: number,
  horizons: Array<{ horizonMinutes: number; predictedLoadPercent: number; rangeLoadPercent: [number, number] | null }>,
  width: number,
  height: number,
): ChartGeometry {
  const plot = { left: 34, right: width - 30, top: 10, bottom: height - 22 };
  const values = [currentLoadPercent, ...horizons.map((h) => h.predictedLoadPercent)];
  const peak = Math.max(...values, 1);
  const maxPercent = Math.max(100, Math.ceil(peak / 25) * 25);

  const count = horizons.length + 1;
  const step = count > 1 ? (plot.right - plot.left) / (count - 1) : 0;
  const yFor = (percent: number) => plot.bottom - (plot.bottom - plot.top) * (percent / maxPercent);

  const now: ChartPoint = {
    horizonMinutes: 0,
    loadPercent: currentLoadPercent,
    lowPercent: null,
    highPercent: null,
    x: plot.left,
    y: yFor(currentLoadPercent),
    lowY: null,
    highY: null,
  };
  const points: ChartPoint[] = [
    now,
    ...horizons.map((horizon, index) => ({
      horizonMinutes: horizon.horizonMinutes,
      loadPercent: horizon.predictedLoadPercent,
      lowPercent: horizon.rangeLoadPercent?.[0] ?? null,
      highPercent: horizon.rangeLoadPercent?.[1] ?? null,
      x: plot.left + step * (index + 1),
      y: yFor(horizon.predictedLoadPercent),
      lowY: horizon.rangeLoadPercent ? yFor(horizon.rangeLoadPercent[0]) : null,
      highY: horizon.rangeLoadPercent ? yFor(horizon.rangeLoadPercent[1]) : null,
    })),
  ];

  const gridLines: number[] = [];
  for (let value = 0; value <= maxPercent; value += 25) gridLines.push(value);

  return { points, gridLines, maxPercent, plot };
}
