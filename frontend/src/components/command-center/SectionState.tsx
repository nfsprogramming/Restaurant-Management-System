import type { ReactNode } from 'react';
import type { SectionEnvelope, SectionFreshness } from '../../api/command-center-types';
import {
  freshnessIcon,
  freshnessLabel,
  freshnessTone,
  relativeAge,
  sectionStatusIcon,
  sectionStatusLabel,
  sectionStatusTone,
  StateChip,
} from './stateVocabulary';

/**
 * SECTION ENVELOPE RENDERER (Novelty 10).
 *
 * Every Command Center card goes through this component so that the four
 * states the specification insists on distinguishing — NO DATA, NOT SUPPORTED,
 * NO ACCESS/FAILED, LOADING — are rendered differently and are never collapsed
 * into an empty box or, worse, a row of zeros.
 */

interface SectionStateProps {
  envelope: SectionEnvelope<unknown>;
  /** Rendered while the request is in flight. */
  loading?: ReactNode;
  children: (data: unknown) => ReactNode;
  /** Human name of the section, used in the empty-state copy. */
  label: string;
}

export function SectionState({ envelope, loading, children, label }: SectionStateProps) {
  if (envelope.status === 'UNAVAILABLE') {
    return (
      <div className="cc-section-state" data-variant="unavailable">
        <StateChip
          Icon={sectionStatusIcon(envelope.status)}
          tone={sectionStatusTone(envelope.status)}
          srPrefix="Section status"
        >
          {sectionStatusLabel(envelope.status)}
        </StateChip>
        <p className="cc-section-state__title">{label} could not be loaded.</p>
        <p className="cc-section-state__body">
          {envelope.reason ?? 'The service did not respond.'} Other sections of the Command Center are unaffected.
        </p>
      </div>
    );
  }

  if (envelope.data === null) {
    // No envelope data: show the caller's in-flight node if one exists,
    // otherwise the explicit "No data" declaration (never an empty box).
    if (loading) return <>{loading}</>;
    return (
      <div className="cc-section-state" data-variant="empty">
        <StateChip tone="slate" srPrefix="Section status">
          No data
        </StateChip>
        <p className="cc-section-state__title">No {label.toLowerCase()} data is available.</p>
      </div>
    );
  }

  // Data present → render it. (An earlier revision returned the loading node
  // here, which pinned every card to its loading state forever.)
  return <>{children(envelope.data)}</>;
}

interface FreshnessNoteProps {
  freshness: Pick<SectionFreshness, 'freshness' | 'ageSeconds' | 'source'>;
  /** Extra context appended after the relative age. */
  detail?: string;
}

export function FreshnessNote({ freshness, detail }: FreshnessNoteProps) {
  return (
    <div className="cc-freshness">
      <StateChip
        Icon={freshnessIcon(freshness.freshness)}
        tone={freshnessTone(freshness.freshness)}
        srPrefix="Data freshness"
      >
        {freshnessLabel(freshness.freshness)}
      </StateChip>
      <span className="cc-freshness__age">{relativeAge(freshness.ageSeconds)}</span>
      {detail && <span className="cc-freshness__detail">{detail}</span>}
      <span className="cc-freshness__source">{freshness.source}</span>
    </div>
  );
}

/**
 * NOT_SUPPORTED is rendered as an explicit declaration with the missing
 * entities listed, mirroring Novelty 6's capability matrix. Silence would let
 * a reader assume the feature exists but happens to be quiet.
 */
export function NotSupportedNote({
  reason,
  missingEntities,
}: {
  reason: string;
  missingEntities: string[];
}) {
  return (
    <div className="cc-not-supported" data-variant="declared">
      <StateChip tone="slate" srPrefix="Support status">
        Not supported
      </StateChip>
      <p className="cc-not-supported__reason">{reason}</p>
      {missingEntities.length > 0 && (
        <details className="cc-not-supported__details">
          <summary>Missing from the data model</summary>
          <ul>
            {missingEntities.map((entity) => (
              <li key={entity}>{entity}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}