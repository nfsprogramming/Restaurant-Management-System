import { describe, expect, it } from 'vitest';
import {
  chartGeometry,
  formatAge,
  pressureTone,
  uncertaintyTone,
} from './kitchenLoad';

describe('pressureTone / uncertaintyTone', () => {
  it('maps pressure and uncertainty levels to badge tones deterministically', () => {
    expect(pressureTone('LOW')).toBe('green');
    expect(pressureTone('ELEVATED')).toBe('orange');
    expect(pressureTone('HIGH')).toBe('red');
    expect(pressureTone('anything else')).toBe('slate');

    expect(uncertaintyTone('LOW')).toBe('green');
    expect(uncertaintyTone('MEDIUM')).toBe('yellow');
    expect(uncertaintyTone('HIGH')).toBe('red');
    expect(uncertaintyTone('UNAVAILABLE')).toBe('slate');
  });
});

describe('formatAge', () => {
  it('renders honest ages, including unknown', () => {
    expect(formatAge(null)).toBe('unknown');
    expect(formatAge(-5)).toBe('unknown');
    expect(formatAge(3)).toBe('just now');
    expect(formatAge(120)).toBe('2 min ago');
    expect(formatAge(7200)).toBe('2 h ago');
  });
});

describe('chartGeometry', () => {
  const horizons = [
    { horizonMinutes: 10, predictedLoadPercent: 74, rangeLoadPercent: [68, 79] as [number, number] },
    { horizonMinutes: 20, predictedLoadPercent: 82, rangeLoadPercent: [75, 88] as [number, number] },
    { horizonMinutes: 30, predictedLoadPercent: 91, rangeLoadPercent: [83, 98] as [number, number] },
  ];

  it('scales the "now" point plus every horizon left-to-right', () => {
    const geometry = chartGeometry(68, horizons, 340, 132);
    const xs = geometry.points.map((point) => point.x);
    expect(xs[0]).toBe(geometry.plot.left);
    expect(xs[xs.length - 1]).toBe(geometry.plot.right);
    expect([...xs].sort((a, b) => a - b)).toEqual(xs);
    // y grows upward: a higher percent is a SMALLER y coordinate
    expect(geometry.points[0].y).toBeGreaterThan(geometry.points[3].y);
    expect(geometry.points[3].loadPercent).toBe(91);
  });

  it('never clips a peak: the y axis tops out above the largest value', () => {
    const high = chartGeometry(120, [{ horizonMinutes: 10, predictedLoadPercent: 150, rangeLoadPercent: null }], 340, 132);
    expect(high.maxPercent).toBe(150); // ceil(150/25)*25 — exactly one grid step above 149, at the peak
    expect(high.points[1].y).toBeGreaterThanOrEqual(high.plot.top);
    expect(high.points[1].y).toBe(high.plot.top); // peak sits on the top gridline, never clipped
  });

  it('keeps the axis at 100+ when values are small (no fake zoom)', () => {
    const geometry = chartGeometry(8, horizons, 340, 132);
    expect(geometry.maxPercent).toBe(100);
  });

  it('maps uncertainty bands to y coordinates and drops them when absent', () => {
    const withBand = chartGeometry(68, horizons, 340, 132);
    expect(withBand.points[1].lowY).not.toBeNull();
    expect(withBand.points[1].highY).not.toBeNull();
    expect(withBand.points[1].highY!).toBeLessThan(withBand.points[1].lowY!); // high % sits above low %

    const withoutBand = chartGeometry(
      68,
      horizons.map((h) => ({ ...h, rangeLoadPercent: null })),
      340,
      132,
    );
    expect(withoutBand.points.every((point) => point.lowY === null && point.highY === null)).toBe(true);
  });
});
