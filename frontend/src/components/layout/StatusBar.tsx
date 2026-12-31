import { useMemo } from 'react';
import { useStatus, type StatusTone } from '../../context/StatusContext';
import { IconCommand } from '../ui/Icons';

const TONE_LABEL: Record<StatusTone, string> = {
  LIVE: 'LIVE',
  STALE: 'STALE',
  DEGRADED: 'DEGRADED',
  SYNCING: 'SYNCING',
  OFFLINE: 'OFFLINE',
};

export function StatusBar() {
  const { tone, updatedAt, envLabel, version, formatRelativeTime } = useStatus();

  const updatedLabel = useMemo(() => formatRelativeTime(updatedAt), [updatedAt, formatRelativeTime]);

  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
  const modKey = isMac ? '⌘' : 'Ctrl';

  return (
    <div className="status-bar" role="status" aria-live="polite">
      <div className="status-bar__left">
        <span className="status-pill" data-state={tone}>
          {TONE_LABEL[tone]}
        </span>
        <span className="status-bar__sep" aria-hidden="true" />
        <span className="t-caption" style={{ textTransform: 'uppercase', letterSpacing: '0.08em', fontWeight: 650, color: 'var(--color-text-muted)' }}>
          {envLabel}
        </span>
        <span className="t-caption" style={{ color: 'var(--color-text-muted)' }}>
          Updated {updatedLabel}
        </span>
      </div>
      <div className="status-bar__right">
        <span className="t-caption" style={{ color: 'var(--color-text-dim)' }}>
          {version}
        </span>
        <span className="t-caption" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--color-text-dim)' }}>
          <IconCommand width={12} height={12} aria-hidden="true" />
          {modKey}K
          <span style={{ color: 'var(--color-text-muted)' }}>Search</span>
        </span>
      </div>
    </div>
  );
}
