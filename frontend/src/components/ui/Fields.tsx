import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';
import { useId } from 'react';
import { IconSearch } from './Icons';

interface FieldProps {
  label?: string;
  hint?: string;
  error?: string;
  htmlFor?: string;
  children: ReactNode;
  describedById?: string;
}

export function Field({ label, hint, error, htmlFor, children, describedById }: FieldProps) {
  return (
    <div className="field">
      {label && (
        <label className="field__label" htmlFor={htmlFor}>
          {label}
        </label>
      )}
      <div aria-describedby={describedById}>{children}</div>
      {error ? (
        <span className="field__error" id={describedById} role="alert">
          {error}
        </span>
      ) : hint ? (
        <span className="field__hint" id={describedById}>
          {hint}
        </span>
      ) : null}
    </div>
  );
}

interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id'> {
  label?: string;
  hint?: string;
  error?: string;
  id?: string;
  success?: boolean;
}

export function TextField({
  label,
  hint,
  error,
  id,
  className = '',
  success = false,
  name,
  ...rest
}: TextFieldProps) {
  const autoId = useId();
  const fieldId = id ?? `field-${name ?? autoId}`;
  const hintId = `${fieldId}-hint`;
  return (
    <Field label={label} hint={hint} error={error} htmlFor={fieldId} describedById={error || hint ? hintId : undefined}>
      <input
        id={fieldId}
        className={`input ${error ? 'input--invalid' : ''} ${className}`}
        aria-invalid={error ? true : undefined}
        data-success={success ? 'true' : undefined}
        name={name}
        {...rest}
      />
    </Field>
  );
}

interface TextareaFieldProps extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'id'> {
  label?: string;
  hint?: string;
  error?: string;
  id?: string;
  success?: boolean;
}

export function TextareaField({
  label,
  hint,
  error,
  id,
  className = '',
  success = false,
  name,
  ...rest
}: TextareaFieldProps) {
  const autoId = useId();
  const fieldId = id ?? `field-${name ?? autoId}`;
  const hintId = `${fieldId}-hint`;
  return (
    <Field label={label} hint={hint} error={error} htmlFor={fieldId} describedById={error || hint ? hintId : undefined}>
      <textarea
        id={fieldId}
        className={`textarea ${error ? 'input--invalid' : ''} ${className}`}
        aria-invalid={error ? true : undefined}
        data-success={success ? 'true' : undefined}
        name={name}
        {...rest}
      />
    </Field>
  );
}

interface SelectFieldProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'id'> {
  label?: string;
  hint?: string;
  error?: string;
  id?: string;
  options: { value: string; label: string }[];
}

export function SelectField({ label, hint, error, id, options, name, className = '', ...rest }: SelectFieldProps) {
  const autoId = useId();
  const fieldId = id ?? `field-${name ?? autoId}`;
  const hintId = `${fieldId}-hint`;
  return (
    <Field label={label} hint={hint} error={error} htmlFor={fieldId} describedById={error || hint ? hintId : undefined}>
      <select
        id={fieldId}
        className={`select ${error ? 'input--invalid' : ''} ${className}`}
        aria-invalid={error ? true : undefined}
        name={name}
        {...rest}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </Field>
  );
}

interface SearchInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  label?: string;
  className?: string;
  id?: string;
  onKeyDown?: (event: React.KeyboardEvent<HTMLInputElement>) => void;
  autoFocus?: boolean;
}

export function SearchInput({
  value,
  onChange,
  placeholder = 'Search…',
  label = 'Search',
  className = '',
  id,
  onKeyDown,
  autoFocus,
}: SearchInputProps) {
  return (
    <div className={`search ${className}`}>
      <IconSearch width={16} height={16} />
      <input
        id={id}
        type="search"
        className="input"
        value={value}
        placeholder={placeholder}
        aria-label={label}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        autoFocus={autoFocus}
      />
    </div>
  );
}

interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  id?: string;
  disabled?: boolean;
}

export function Switch({ checked, onChange, label, id, disabled = false }: SwitchProps) {
  const autoId = useId();
  const fieldId = id ?? `switch-${autoId}`;
  return (
    <label className="switch" htmlFor={fieldId}>
      <input
        id={fieldId}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="switch__track" aria-hidden="true">
        <span className="switch__thumb" />
      </span>
      <span>{label}</span>
    </label>
  );
}

export interface TabItem {
  id: string;
  label: string;
  count?: number;
}

interface TabsProps {
  items: TabItem[];
  active: string;
  onChange: (id: string) => void;
  ariaLabel?: string;
}

export function Tabs({ items, active, onChange, ariaLabel = 'Filters' }: TabsProps) {
  return (
    <div className="tabs" role="tablist" aria-label={ariaLabel}>
      {items.map((item) => (
        <button
          key={item.id}
          role="tab"
          type="button"
          aria-selected={active === item.id}
          aria-controls={`tabpanel-${item.id}`}
          id={`tab-${item.id}`}
          className={`tab ${active === item.id ? 'tab--active' : ''}`}
          onClick={() => onChange(item.id)}
        >
          {item.label}
          {item.count !== undefined && <span className="tab__count">{item.count}</span>}
        </button>
      ))}
    </div>
  );
}

/* Chip filter component for multi-select status filters */
export interface ChipFilterItem {
  id: string;
  label: string;
  icon?: ReactNode;
}
interface ChipFiltersProps {
  items: ChipFilterItem[];
  active: string[];
  onToggle: (id: string) => void;
  ariaLabel?: string;
}
export function ChipFilters({ items, active, onToggle, ariaLabel = 'Chip filters' }: ChipFiltersProps) {
  return (
    <div className="chip-row" role="group" aria-label={ariaLabel}>
      {items.map((item) => {
        const isActive = active.includes(item.id);
        return (
          <button
            key={item.id}
            type="button"
            className="chip"
            data-active={isActive ? 'true' : 'false'}
            aria-pressed={isActive}
            onClick={() => onToggle(item.id)}
          >
            {item.icon}
            {item.label}
          </button>
        );
      })}
    </div>
  );
}
