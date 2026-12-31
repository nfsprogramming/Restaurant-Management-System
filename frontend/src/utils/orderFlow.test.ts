import { describe, expect, it } from 'vitest';
import {
  FLOW_STAGE_LABELS,
  formatFlowClock,
  formatFlowDuration,
  formatFlowTime,
  stageSeconds,
  stageStatusIcon,
  stageStatusLabel,
  stageStatusTone,
} from './orderFlow';

describe('flow status presentation (never color-only — spec §37)', () => {
  it('every status has a text label AND an icon character', () => {
    for (const status of ['NORMAL', 'ELEVATED', 'DELAYED', 'NOT_AVAILABLE'] as const) {
      expect(stageStatusLabel(status)).not.toBe('');
      expect(stageStatusIcon(status)).not.toBe('');
      expect(stageStatusTone(status)).toBeTruthy();
    }
    expect(stageStatusLabel('NORMAL')).toBe('Normal');
    expect(stageStatusLabel('DELAYED')).toBe('Delayed');
    expect(stageStatusLabel('NOT_AVAILABLE')).toBe('No data');
    expect(stageStatusIcon('DELAYED')).toBe('⚠');
    expect(stageStatusIcon('NOT_AVAILABLE')).toBe('—');
  });
});

describe('duration formatting', () => {
  it('renders missing durations as an em dash — never as zero', () => {
    expect(formatFlowDuration(null)).toBe('—');
    expect(formatFlowClock(null)).toBe('--:--');
  });

  it('formats the documented 8m 42s style', () => {
    expect(formatFlowDuration(0)).toBe('0s');
    expect(formatFlowDuration(42)).toBe('42s');
    expect(formatFlowDuration(522)).toBe('8m 42s');
    expect(formatFlowDuration(3715)).toBe('1h 01m');
    // clock style for live timers
    expect(formatFlowClock(522)).toBe('08:42');
    expect(formatFlowClock(3725)).toBe('1:02:05');
  });
});

describe('stage seconds selection', () => {
  it('uses the running timer for the current stage and the duration otherwise', () => {
    expect(stageSeconds({ durationSeconds: null, runningSeconds: 522, isCurrent: true })).toBe(522);
    expect(stageSeconds({ durationSeconds: 88, runningSeconds: null, isCurrent: false })).toBe(88);
    expect(stageSeconds({ durationSeconds: null, runningSeconds: null, isCurrent: false })).toBeNull();
  });
});

describe('timeline labels', () => {
  it('renders missing event instants as an em dash (no invented times)', () => {
    expect(formatFlowTime(null)).toBe('—');
    expect(formatFlowTime('not-a-date')).toBe('—');
    const parsed = formatFlowTime('2026-10-03T18:00:00Z');
    expect(parsed).not.toBe('—');
  });
});

describe('stage labels', () => {
  it('uses the system\'s real workflow stage names', () => {
    expect(FLOW_STAGE_LABELS.queue).toBe('Kitchen queue');
    expect(FLOW_STAGE_LABELS.settlement).toBe('Settlement (bill + payment)');
  });
});
