import type { ButtonHTMLAttributes, CSSProperties, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { errorMessage } from '../../api/client';
import { IconRefresh } from './Icons';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
  block?: boolean;
  readonly?: boolean;
  success?: boolean;
}

export function Button({
  variant = 'secondary',
  size = 'md',
  loading = false,
  block = false,
  readonly = false,
  success = false,
  className = '',
  children,
  disabled,
  type = 'button',
  ...rest
}: ButtonProps) {
  const classes = [
    'btn',
    `btn--${variant}`,
    size !== 'md' ? `btn--${size}` : '',
    block ? 'btn--block' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  const isDisabled = disabled || loading || readonly;

  return (
    <button
      className={classes}
      disabled={isDisabled}
      type={type}
      aria-readonly={readonly || undefined}
      data-readonly={readonly ? 'true' : undefined}
      data-success={success ? 'true' : undefined}
      {...rest}
    >
      {loading && <span className="btn__spinner" aria-hidden="true" />}
      {children}
    </button>
  );
}

interface ButtonLinkProps {
  to: string;
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
  block?: boolean;
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
}

export function ButtonLink({ to, variant = 'secondary', size = 'md', block, children, className = '', style }: ButtonLinkProps) {
  const classes = [
    'btn',
    `btn--${variant}`,
    size !== 'md' ? `btn--${size}` : '',
    block ? 'btn--block' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <Link className={classes} to={to} style={style}>
      {children}
    </Link>
  );
}

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  size?: 'sm' | 'md' | 'lg';
  tone?: 'default' | 'danger';
}
export function IconButton({
  label,
  size = 'md',
  tone = 'default',
  className = '',
  type = 'button',
  children,
  ...rest
}: IconButtonProps) {
  const classes = [
    'icon-btn',
    size === 'sm' ? 'icon-btn--sm' : size === 'lg' ? 'icon-btn--lg' : '',
    tone === 'danger' ? 'icon-btn--danger' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <button className={classes} aria-label={label} title={label} type={type} {...rest}>
      {children}
    </button>
  );
}

interface StateBlockProps {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  variant?: 'default' | 'error' | 'unavailable';
  eyebrow?: string;
  lastUpdated?: string;
}

export function StateBlock({
  icon,
  title,
  description,
  action,
  variant = 'default',
  eyebrow,
  lastUpdated,
}: StateBlockProps) {
  return (
    <div
      className={`state-block ${
        variant === 'error' ? 'state-block--error' : variant === 'unavailable' ? 'state-block--unavailable' : ''
      }`}
      role={variant === 'error' ? 'alert' : 'status'}
    >
      {icon && <div className="state-block__icon">{icon}</div>}
      {eyebrow && <div className="state-block__eyebrow">{eyebrow}</div>}
      <div className="state-block__title">{title}</div>
      {description && <div className="state-block__desc">{description}</div>}
      {lastUpdated && <div className="state-block__fresh">Last updated {lastUpdated}</div>}
      {action}
    </div>
  );
}

export function LoadingBlock({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="page-loading" aria-busy="true">
      <div className="spinner" aria-hidden="true" />
      <span className="text-meta">{label}</span>
    </div>
  );
}

interface ErrorStateProps {
  error: unknown;
  onRetry?: () => void;
  lastSuccess?: string;
}

export function ErrorState({ error, onRetry, lastSuccess }: ErrorStateProps) {
  return (
    <StateBlock
      variant="error"
      eyebrow="Could not load data"
      title="Unable to load right now"
      description={errorMessage(error)}
      lastUpdated={lastSuccess}
      action={
        onRetry && (
          <Button variant="primary" onClick={onRetry}>
            <IconRefresh width={16} height={16} />
            Retry
          </Button>
        )
      }
    />
  );
}

export function Skeleton({ height = 16, width = '100%' }: { height?: number | string; width?: number | string }) {
  return <div className="skeleton" style={{ height, width }} aria-hidden="true" />;
}

export function SkeletonCards({ count = 4 }: { count?: number }) {
  return (
    <div className="stat-grid" aria-busy="true">
      {Array.from({ length: count }).map((_, index) => (
        <div className="metric" key={index}>
          <Skeleton height={12} width="40%" />
          <Skeleton height={28} width="65%" />
          <Skeleton height={10} width="50%" />
        </div>
      ))}
    </div>
  );
}

export function SkeletonRows({ count = 5, height = 52 }: { count?: number; height?: number }) {
  return (
    <div className="stack" style={{ gap: 8 }} aria-busy="true">
      {Array.from({ length: count }).map((_, index) => (
        <Skeleton key={index} height={height} />
      ))}
    </div>
  );
}
