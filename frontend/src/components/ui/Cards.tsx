import type { ReactNode } from 'react';
import type { Tone } from '../../utils/status';

interface PageHeaderProps {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  eyebrow?: string;
}

export function PageHeader({ title, subtitle, actions, eyebrow }: PageHeaderProps) {
  return (
    <header className="page-header">
      <div>
        {eyebrow && <div className="page-header__eyebrow uppercase">{eyebrow}</div>}
        <h1 className="page-header__title">{title}</h1>
        {subtitle && <p className="page-header__subtitle">{subtitle}</p>}
      </div>
      {actions && <div className="page-header__actions">{actions}</div>}
    </header>
  );
}

interface PanelProps {
  title?: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  raised?: boolean;
}

export function Panel({ title, subtitle, actions, children, className = '', raised = false }: PanelProps) {
  return (
    <section className={`panel ${className}`} data-raised={raised ? 'true' : undefined}>
      {(title || actions) && (
        <div className="panel__header">
          <div>
            {title && <h3 className="panel__title">{title}</h3>}
            {subtitle && <div className="panel__subtitle">{subtitle}</div>}
          </div>
          {actions && <div className="row">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

interface BadgeProps {
  tone?: Tone;
  children: ReactNode;
  pulse?: boolean;
  ariaLabel?: string;
}

export function Badge({ tone = 'slate', children, pulse = false, ariaLabel }: BadgeProps) {
  return (
    <span
      className={`badge badge--${tone}`}
      data-dot={pulse ? 'pulse' : undefined}
      aria-label={ariaLabel}
    >
      {children}
    </span>
  );
}

/* ---- NEW: StatusBadge (multi-signal non-color + color) ---- */
export type StatusShape = 'circle' | 'square' | 'diamond';
type StatusTone = 'green' | 'yellow' | 'orange' | 'red' | 'slate' | 'info';

interface StatusBadgeProps {
  label: string;
  shape?: StatusShape;
  tone?: StatusTone;
  className?: string;
}

export function StatusBadge({ label, shape = 'circle', tone = 'slate', className = '' }: StatusBadgeProps) {
  return (
    <span
      className={`status-badge status-badge--${tone} ${className}`}
      data-shape={shape}
      role="status"
      aria-label={label}
    >
      <span className="status-badge__dot" aria-hidden="true" />
      {label}
    </span>
  );
}

/* ---- NEW: Metric / MetricGroup (replaces StatCard, accent = icon tone, no left-stripe) ---- */
export type AccentTone = 'orange' | 'red' | 'green' | 'none';

interface MetricProps {
  label: string;
  value: ReactNode;
  meta?: ReactNode;
  accent?: AccentTone;
  icon?: ReactNode;
  action?: ReactNode;
  className?: string;
}

export function Metric({ label, value, meta, accent = 'none', icon, action, className = '' }: MetricProps) {
  return (
    <article className={`metric ${className}`}>
      <div className="metric__label" data-accent={accent !== 'none' ? accent : undefined}>
        <span>{label}</span>
        {icon}
      </div>
      <div className="metric__value">{value}</div>
      <div className="flex-between">
        {meta ? <span className="metric__meta">{meta}</span> : <span />}
        {action}
      </div>
    </article>
  );
}

interface MetricGroupProps {
  children: ReactNode;
  columns?: number;
  className?: string;
}

export function MetricGroup({ children, columns, className = '' }: MetricGroupProps) {
  const style: React.CSSProperties | undefined = columns
    ? { gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }
    : undefined;
  return (
    <div className={`stat-grid ${className}`} style={style} role="group">
      {children}
    </div>
  );
}

/* ---- BACKWARDS COMPAT: StatCard preserved (re-wraps Metric to keep signatures unchanged) ---- */
interface StatCardProps {
  label: string;
  value: string;
  meta?: string;
  accent?: 'orange' | 'red' | 'green' | 'none';
  icon?: ReactNode;
}

export function StatCard({ label, value, meta, accent = 'none', icon }: StatCardProps) {
  return <Metric label={label} value={value} meta={meta} accent={accent} icon={icon} />;
}
