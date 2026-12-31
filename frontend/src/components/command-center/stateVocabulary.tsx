/* oxlint-disable react/only-export-components -- one module owns the shared
   state vocabulary (tone/icon/label per state). Splitting the pure mappings
   from the <StateChip> component would scatter a single source of truth for
   how a state is rendered across four files. */
import type { ReactNode } from 'react';
import type { ComponentType, SVGProps } from 'react';
import type { Tone } from '../../utils/status';
import type {
  OperationalState,
  PressureState,
  SectionStatus,
} from '../../api/command-center-types';
import type { PressureFreshnessLevel } from '../../api/pressure-types';
import {
  IconAlert,
  IconDegraded,
  IconInsufficient,
  IconLive,
  IconOffline,
  IconSeverityHigh,
  IconSeverityMedium,
  IconUnavailable,
} from '../ui/Icons';

/**
 * COMMAND CENTER — shared state vocabulary.
 *
 * Colour is never the only carrier of meaning: every state chip also renders
 * its label, and the tone mapping is deliberately conservative so a
 * CRITICAL/HIGH/ELEVATED distinction is legible without relying on hue alone.
 */

const PRESSURE_TONE: Record<PressureState, Tone> = {
  NORMAL: 'green',
  ELEVATED: 'orange',
  HIGH: 'dark-red',
  CRITICAL: 'red',
  INSUFFICIENT_DATA: 'slate',
  NO_DATA: 'slate',
};

const PRESSURE_ICON: Record<PressureState, ComponentType<SVGProps<SVGSVGElement>>> = {
  NORMAL: IconLive,
  ELEVATED: IconSeverityMedium,
  HIGH: IconSeverityHigh,
  CRITICAL: IconAlert,
  INSUFFICIENT_DATA: IconInsufficient,
  NO_DATA: IconUnavailable,
};

/**
 * INSUFFICIENT_DATA and NO_DATA are deliberately muted. Rendering them in a
 * neutral tone is what stops "we could not measure this" from reading as
 * "everything is fine" in a quick glance.
 */
export function pressureTone(state: PressureState): Tone {
  return PRESSURE_TONE[state];
}

export function pressureIcon(state: PressureState): ComponentType<SVGProps<SVGSVGElement>> {
  return PRESSURE_ICON[state];
}

export function pressureLabel(state: PressureState): string {
  switch (state) {
    case 'NORMAL':
      return 'Normal';
    case 'ELEVATED':
      return 'Elevated';
    case 'HIGH':
      return 'High';
    case 'CRITICAL':
      return 'Critical';
    case 'INSUFFICIENT_DATA':
      return 'Not enough data';
    case 'NO_DATA':
      return 'Unavailable';
    default:
      return state;
  }
}

const FRESHNESS_TONE: Record<PressureFreshnessLevel, Tone> = {
  LIVE: 'green',
  RECENT: 'yellow',
  STALE: 'orange',
  OFFLINE: 'dark-red',
  ERROR: 'red',
};

const FRESHNESS_ICON: Record<PressureFreshnessLevel, ComponentType<SVGProps<SVGSVGElement>>> = {
  LIVE: IconLive,
  RECENT: IconLive,
  STALE: IconDegraded,
  OFFLINE: IconOffline,
  ERROR: IconUnavailable,
};

export function freshnessTone(level: PressureFreshnessLevel): Tone {
  return FRESHNESS_TONE[level];
}

export function freshnessIcon(level: PressureFreshnessLevel): ComponentType<SVGProps<SVGSVGElement>> {
  return FRESHNESS_ICON[level];
}

export function freshnessLabel(level: PressureFreshnessLevel): string {
  switch (level) {
    case 'LIVE':
      return 'Live';
    case 'RECENT':
      return 'Recent';
    case 'STALE':
      return 'Stale';
    case 'OFFLINE':
      return 'Offline';
    case 'ERROR':
      return 'Unavailable';
    default:
      return level;
  }
}

const OPERATIONAL_ICON: Record<OperationalState, ComponentType<SVGProps<SVGSVGElement>>> = {
  LIVE: IconLive,
  DEGRADED: IconDegraded,
  STALE: IconDegraded,
  OFFLINE: IconOffline,
};

export function operationalTone(state: OperationalState): Tone {
  switch (state) {
    case 'LIVE':
      return 'green';
    case 'DEGRADED':
      return 'yellow';
    case 'STALE':
      return 'orange';
    case 'OFFLINE':
      return 'dark-red';
    default:
      return 'slate';
  }
}

export function operationalIcon(state: OperationalState): ComponentType<SVGProps<SVGSVGElement>> {
  return OPERATIONAL_ICON[state];
}

export function operationalLabel(state: OperationalState): string {
  switch (state) {
    case 'LIVE':
      return 'Live';
    case 'DEGRADED':
      return 'Partially degraded';
    case 'STALE':
      return 'Stale';
    case 'OFFLINE':
      return 'Offline';
    default:
      return state;
  }
}

const SECTION_STATUS_ICON: Record<SectionStatus, ComponentType<SVGProps<SVGSVGElement>>> = {
  AVAILABLE: IconLive,
  DEGRADED: IconDegraded,
  UNAVAILABLE: IconUnavailable,
  NOT_SUPPORTED: IconInsufficient,
};

export function sectionStatusIcon(status: SectionStatus): ComponentType<SVGProps<SVGSVGElement>> {
  return SECTION_STATUS_ICON[status];
}

export function sectionStatusLabel(status: SectionStatus): string {
  switch (status) {
    case 'AVAILABLE':
      return 'Available';
    case 'DEGRADED':
      return 'Degraded';
    case 'UNAVAILABLE':
      return 'Unavailable';
    case 'NOT_SUPPORTED':
      return 'Not supported';
    default:
      return status;
  }
}

export function sectionStatusTone(status: SectionStatus): Tone {
  switch (status) {
    case 'AVAILABLE':
      return 'green';
    case 'DEGRADED':
      return 'yellow';
    case 'UNAVAILABLE':
      return 'dark-red';
    case 'NOT_SUPPORTED':
      return 'slate';
    default:
      return 'slate';
  }
}

/** Human-readable relative age. Never renders a fabricated "just now" for null. */
export function relativeAge(ageSeconds: number | null): string {
  if (ageSeconds === null) return 'no timestamp';
  if (ageSeconds < 5) return 'just now';
  if (ageSeconds < 60) return `${ageSeconds}s ago`;
  const minutes = Math.round(ageSeconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return `${hours} h ago`;
}

interface StateChipProps {
  tone: Tone;
  children: ReactNode;
  /** Announced by screen readers in addition to the visible label. */
  srPrefix?: string;
  title?: string;
  /**
   * Icon is decorative by default — the visible text label already carries the
   * state, so the icon is aria-hidden rather than duplicating the announcement.
   */
  Icon?: ComponentType<SVGProps<SVGSVGElement>>;
}

export function StateChip({ tone, children, srPrefix, title, Icon }: StateChipProps) {
  return (
    <span className={`cc-chip cc-chip--${tone}`} data-tone={tone} title={title}>
      {Icon && <Icon className="cc-chip__icon" aria-hidden="true" width={12} height={12} />}
      {srPrefix && <span className="sr-only">{srPrefix}: </span>}
      {children}
    </span>
  );
}