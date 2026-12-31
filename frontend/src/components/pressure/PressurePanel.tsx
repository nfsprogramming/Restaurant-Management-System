/* oxlint-disable react/only-export-components -- panel + the pressure state
   ordering helper it exports for sibling cards; same pattern as the existing
   layout/table modules. */
import { useState } from 'react';
import type {
  NotSupportedComponent,
  OverallPressure,
  PressureComponent,
  PressureIndex,
  PressureSignal,
} from '../../api/pressure-types';
import type { PressureState } from '../../api/pressure-types';
import { NotSupportedNote } from '../command-center/SectionState';
import {
  freshnessIcon,
  freshnessLabel,
  freshnessTone,
  pressureIcon,
  pressureLabel,
  pressureTone,
  relativeAge,
  StateChip,
} from '../command-center/stateVocabulary';

/**
 * OPERATIONAL PRESSURE PANEL (Novelty 9 consumed by Novelty 10).
 *
 * Two rules shape this component:
 *
 *  1. The overall state is never shown without the components that produced
 *     it. A single headline number would hide exactly the information an
 *     operator needs.
 *  2. NOT_SUPPORTED signals are rendered as declarations, not hidden. Their
 *     absence from the aggregate has to be visible, otherwise "pressure is
 *     fine" reads as "we checked reservations, inventory and waste" — which
 *     did not happen.
 */

const MEASURED_SIGNALS: PressureSignal[] = ['kitchen', 'orderFlow', 'tables', 'demand'];

interface Props {
  pressure: PressureIndex | null;
  /** Rendered when the section itself failed to load. */
  unavailable?: { reason?: string } | null;
  onDrillDown?: (href: string) => void;
}

/** Where a component's evidence lives, so "Why?" leads to the owning module. */
const DRILL_DOWN: Record<PressureSignal, { href: string; label: string }> = {
  kitchen: { href: '/kitchen', label: 'Kitchen board' },
  orderFlow: { href: '/flow', label: 'Order flow' },
  tables: { href: '/tables', label: 'Table map' },
  demand: { href: '/menu', label: 'Menu intelligence' },
};

export function PressurePanel({ pressure, unavailable, onDrillDown }: Props) {
  const [openSignal, setOpenSignal] = useState<PressureSignal | null>(null);

  if (unavailable) {
    return (
      <div className="cc-section-state" data-variant="unavailable">
        <StateChip tone="dark-red" srPrefix="Section status">
          Unavailable
        </StateChip>
        <p className="cc-section-state__title">Operational pressure could not be computed.</p>
        <p className="cc-section-state__body">
          {unavailable.reason ?? 'The pressure service did not respond.'} No cached or estimated value is shown in
          its place.
        </p>
      </div>
    );
  }

  if (pressure === null) return null;

  const unsupported: NotSupportedComponent[] = [
    pressure.components.reservations,
    pressure.components.inventory,
    pressure.components.waste,
  ];

  return (
    <div className="cc-pressure">
      <OverallBlock overall={pressure.overall} />

      <ul className="cc-pressure__grid" aria-label="Pressure by signal">
        {MEASURED_SIGNALS.map((signal) => {
          const component = pressure.components[signal];
          const isOpen = openSignal === signal;
          return (
            <li key={signal}>
              <div className="cc-pressure__item" data-state={component.state}>
                <div className="cc-pressure__item-head">
                  <span className="cc-pressure__label">{component.label}</span>
                  <StateChip
                    Icon={pressureIcon(component.state)}
                    tone={pressureTone(component.state)}
                    srPrefix={`${component.label} pressure`}
                  >
                    {pressureLabel(component.state)}
                  </StateChip>
                </div>
                <p className="cc-pressure__observed">
                  <strong>{component.observedValue}</strong> {component.observedUnit}
                </p>
                <p className="cc-pressure__comparison">{component.comparison}</p>
                <div className="cc-pressure__actions">
                  <button
                    type="button"
                    className="cc-linkbutton"
                    aria-expanded={isOpen}
                    onClick={() => setOpenSignal(isOpen ? null : signal)}
                  >
                    {isOpen ? 'Hide evidence' : 'Why?'}
                  </button>
                  {onDrillDown && (
                    <button
                      type="button"
                      className="cc-linkbutton"
                      onClick={() => onDrillDown(DRILL_DOWN[signal].href)}
                    >
                      {DRILL_DOWN[signal].label} →
                    </button>
                  )}
                </div>
              </div>
              {isOpen && <EvidenceBlock component={component} onDrillDown={onDrillDown} />}
            </li>
          );
        })}
      </ul>

      <section className="cc-pressure__unsupported" aria-label="Signals excluded from the aggregate">
        <h4 className="cc-pressure__unsupported-title">Excluded from the aggregate</h4>
        <p className="cc-pressure__unsupported-intro">
          These signals have no supporting data in this system. They are reported rather than estimated, and they do
          not influence the overall state.
        </p>
        {unsupported.map((component) => (
          <NotSupportedNote
            key={component.signal}
            reason={component.reason}
            missingEntities={component.missingEntities}
          />
        ))}
      </section>
    </div>
  );
}

function OverallBlock({ overall }: { overall: OverallPressure }) {
  return (
    <div className="cc-overall" data-state={overall.state}>
      <div className="cc-overall__head">
        <span className="cc-overall__label">Overall operational pressure</span>
<StateChip
        Icon={pressureIcon(overall.state)}
        tone={pressureTone(overall.state)}
        srPrefix="Overall pressure"
      >
        {pressureLabel(overall.state)}
      </StateChip>
      </div>
      <p className="cc-overall__state">{overall.state}</p>
      <p className="cc-overall__summary">{overall.summary}</p>
      {overall.detail.length > 0 && (
        <ul className="cc-overall__detail">
          {overall.detail.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      <div className="cc-overall__meta">
        <StateChip
          Icon={freshnessIcon(overall.freshness.freshness)}
          tone={freshnessTone(overall.freshness.freshness)}
          srPrefix="Data freshness"
        >
          {freshnessLabel(overall.freshness.freshness)}
        </StateChip>
        <span className="cc-overall__age">{relativeAge(overall.freshness.ageSeconds)}</span>
        <span className="cc-overall__evidence">{overall.evidenceCount} evidence-backed signal(s)</span>
      </div>
      {overall.limitations.length > 0 && (
        <details className="cc-overall__limitations">
          <summary>What this does not measure</summary>
          <ul>
            {overall.limitations.map((limitation) => (
              <li key={limitation}>{limitation}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function EvidenceBlock({
  component,
  onDrillDown,
}: {
  component: PressureComponent;
  onDrillDown?: (href: string) => void;
}) {
  const target = DRILL_DOWN[component.signal];
  return (
    <div className="cc-evidence">
      <h5 className="cc-evidence__title">Evidence — {component.label}</h5>

      <dl className="cc-evidence__baseline">
        <div>
          <dt>Observed</dt>
          <dd>
            {component.observedValue} {component.observedUnit}
          </dd>
        </div>
        <div>
          <dt>Baseline basis</dt>
          <dd>{component.baseline.type.replace(/_/g, ' ').toLowerCase()}</dd>
        </div>
        <div>
          <dt>Baseline value</dt>
          <dd>{component.baseline.type === 'NOT_AVAILABLE' ? 'not available' : component.baseline.value}</dd>
        </div>
        <div>
          <dt>Deviation</dt>
          <dd>{component.deviationPercent === null ? 'not computable' : `${component.deviationPercent}%`}</dd>
        </div>
        <div>
          <dt>Model status</dt>
          <dd>{component.modelStatus.replace(/_/g, ' ').toLowerCase()}</dd>
        </div>
        <div>
          <dt>Freshness</dt>
          <dd>
            {freshnessLabel(component.freshness.freshness)} · {relativeAge(component.freshness.ageSeconds)}
          </dd>
        </div>
      </dl>

      <p className="cc-evidence__basis">{component.baseline.basis}</p>

      <table className="cc-evidence__table">
        <caption className="sr-only">Evidence for {component.label} pressure</caption>
        <thead>
          <tr>
            <th scope="col">Measure</th>
            <th scope="col">Observed</th>
            <th scope="col">Compared with</th>
          </tr>
        </thead>
        <tbody>
          {component.evidence.map((line) => (
            <tr key={`${line.label}-${line.observed}`}>
              <th scope="row">{line.label}</th>
              <td>{line.observed}</td>
              <td>{line.comparison}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {component.limitations.length > 0 && (
        <div className="cc-evidence__limitations">
          <h6>Limitations</h6>
          <ul>
            {component.limitations.map((limitation) => (
              <li key={limitation}>{limitation}</li>
            ))}
          </ul>
        </div>
      )}

      <p className="cc-evidence__source">Source: {component.freshness.source}</p>

      {onDrillDown && (
        <button type="button" className="cc-linkbutton" onClick={() => onDrillDown(target.href)}>
          Open {target.label} →
        </button>
      )}
    </div>
  );
}

export function pressureStateOrder(state: PressureState): number {
  switch (state) {
    case 'CRITICAL':
      return 5;
    case 'HIGH':
      return 4;
    case 'ELEVATED':
      return 3;
    case 'NORMAL':
      return 2;
    case 'INSUFFICIENT_DATA':
      return 1;
    default:
      return 0;
  }
}