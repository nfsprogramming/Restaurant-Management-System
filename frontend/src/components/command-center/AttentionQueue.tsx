import { useState } from 'react';
import type { ComponentType, SVGProps } from 'react';
import type { AttentionItem, AttentionSeverity } from '../../api/command-center-types';
import type { Tone } from '../../utils/status';
import { IconSeverityHigh, IconSeverityLow, IconSeverityMedium } from '../ui/Icons';
import { relativeAge, StateChip } from './stateVocabulary';

/**
 * ATTENTION QUEUE (Novelty 10).
 *
 * The queue is already deduplicated server-side, so this component's job is
 * presentation only: it must NOT merge, re-rank or add cards. Each card shows
 * the owning domain's own severity and the evidence line that justifies it,
 * because "URGENT" on its own would be an unexplained judgement.
 */

const SEVERITY_TONE: Record<AttentionSeverity, Tone> = {
  INFO: 'slate',
  ATTENTION: 'orange',
  URGENT: 'red',
};

const SEVERITY_LABEL: Record<AttentionSeverity, string> = {
  INFO: 'Informational',
  ATTENTION: 'Needs attention',
  URGENT: 'Urgent',
};

const SEVERITY_ICON: Record<AttentionSeverity, ComponentType<SVGProps<SVGSVGElement>>> = {
  INFO: IconSeverityLow,
  ATTENTION: IconSeverityMedium,
  URGENT: IconSeverityHigh,
};

interface Props {
  items: AttentionItem[];
  onDrillDown?: (href: string) => void;
  /**
   * Current time, supplied by the parent's ticker. Passed in rather than read
   * from Date.now() during render so the component stays pure and the age
   * labels advance from one clock instead of two.
   */
  nowMs: number;
}

export function AttentionQueue({ items, onDrillDown, nowMs }: Props) {
  const [expanded, setExpanded] = useState<string | null>(null);

  if (items.length === 0) {
    return (
      <div className="cc-attention cc-attention--empty">
        <StateChip tone="green" srPrefix="Attention queue">
          Nothing needs attention
        </StateChip>
        <p className="cc-attention__empty-body">
          No kitchen backlog, delayed orders, seating constraint or outstanding bill was observed in this snapshot.
        </p>
      </div>
    );
  }

  return (
    <div className="cc-attention">
      <p className="cc-attention__count">
        {items.length} situation{items.length === 1 ? '' : 's'} currently observed
      </p>
      <ul className="cc-attention__list">
        {items.map((item) => {
          const isOpen = expanded === item.id;
          return (
            <li key={item.id} className="cc-attention__card" data-severity={item.severity}>
              <div className="cc-attention__head">
                <StateChip
                  Icon={SEVERITY_ICON[item.severity]}
                  tone={SEVERITY_TONE[item.severity]}
                  srPrefix="Urgency"
                >
                  {SEVERITY_LABEL[item.severity]}
                </StateChip>
                <StateChip tone="slate" srPrefix="Card state">
                  {item.state}
                </StateChip>
                <span className="cc-attention__age">
                  {relativeAge(Math.max(0, Math.round((nowMs - Date.parse(item.observedAt)) / 1000)))}
                </span>
              </div>

              <h4 className="cc-attention__title">{item.label}</h4>
              <p className="cc-attention__description">{item.description}</p>
              <p className="cc-attention__basis">{item.severityBasis}</p>

              {item.entities.length > 0 && (
                <p className="cc-attention__entities">
                  <span className="cc-attention__entities-label">
                    {item.entityCount} affected
                  </span>{' '}
                  {item.entities.join(', ')}
                  {item.entityCount > item.entities.length ? ` +${item.entityCount - item.entities.length} more` : ''}
                </p>
              )}

              <div className="cc-attention__actions">
                <button
                  type="button"
                  className="cc-linkbutton"
                  aria-expanded={isOpen}
                  onClick={() => setExpanded(isOpen ? null : item.id)}
                >
                  {isOpen ? 'Hide evidence' : 'Why?'}
                </button>
                {onDrillDown && (
                  <button type="button" className="cc-linkbutton" onClick={() => onDrillDown(item.drillDown.href)}>
                    {item.drillDown.label} →
                  </button>
                )}
              </div>

              {isOpen && (
                <div className="cc-evidence">
                  <table className="cc-evidence__table">
                    <caption className="sr-only">Evidence for {item.label}</caption>
                    <thead>
                      <tr>
                        <th scope="col">Measure</th>
                        <th scope="col">Observed</th>
                        <th scope="col">Detail</th>
                      </tr>
                    </thead>
                    <tbody>
                      {item.evidence.map((line) => (
                        <tr key={`${line.label}-${line.observed}`}>
                          <th scope="row">{line.label}</th>
                          <td>{line.observed}</td>
                          <td>{line.comparison}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <dl className="cc-evidence__baseline">
                    <div>
                      <dt>Source</dt>
                      <dd>{item.source}</dd>
                    </div>
                    <div>
                      <dt>Observed at</dt>
                      <dd>{new Date(item.observedAt).toLocaleTimeString()}</dd>
                    </div>
                    <div>
                      <dt>Freshness</dt>
                      <dd>{item.freshness}</dd>
                    </div>
                  </dl>
                  <div className="cc-evidence__limitations">
                    <h6>Card lifecycle</h6>
                    <p>{item.lifecycle.acknowledgementReason}</p>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}