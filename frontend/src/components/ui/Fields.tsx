import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';
import { useEffect, useId, useRef, useState } from 'react';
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

export function SelectField({
  label,
  hint,
  error,
  id,
  options,
  name,
  className = '',
  value,
  onChange,
  disabled,
}: SelectFieldProps) {
  const autoId = useId();
  const fieldId = id ?? `field-${name ?? autoId}`;
  const hintId = `${fieldId}-hint`;
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);

  const selectedValue = value !== undefined ? String(value) : options[0]?.value ?? '';
  const selectedOption = options.find((o) => o.value === selectedValue) ?? options[0];

  useEffect(() => {
    if (!open) return;
    const onOutside = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [open]);

  const emitChange = (nextValue: string) => {
    setOpen(false);
    if (!onChange) return;
    const synthetic = {
      target: { value: nextValue, name: name ?? '' },
      currentTarget: { value: nextValue, name: name ?? '' },
    } as React.ChangeEvent<HTMLSelectElement>;
    onChange(synthetic);
  };

  const toggleOpen = () => {
    if (disabled) return;
    setOpen((prev) => {
      if (!prev) {
        const idx = options.findIndex((o) => o.value === selectedValue);
        setActiveIdx(idx >= 0 ? idx : 0);
      }
      return !prev;
    });
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!open) {
        toggleOpen();
      } else {
        setActiveIdx((i) => Math.min(options.length - 1, i + 1));
      }
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (open) setActiveIdx((i) => Math.max(0, i - 1));
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (!open) toggleOpen();
      else if (options[activeIdx]) emitChange(options[activeIdx].value);
    } else if (event.key === 'Escape') {
      setOpen(false);
    }
  };

  return (
    <Field label={label} hint={hint} error={error} htmlFor={fieldId} describedById={error || hint ? hintId : undefined}>
      <div className="rms-select" ref={rootRef} data-open={open ? 'true' : 'false'}>
        <button
          id={fieldId}
          type="button"
          className={`select rms-select__trigger ${error ? 'input--invalid' : ''} ${className}`}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-invalid={error ? true : undefined}
          disabled={disabled}
          onClick={toggleOpen}
          onKeyDown={handleKeyDown}
        >
          <span className="rms-select__label">{selectedOption?.label ?? 'Select…'}</span>
        </button>
        {open && (
          <ul className="rms-select__menu" role="listbox" aria-labelledby={fieldId}>
            {options.map((option, idx) => {
              const isSelected = option.value === selectedValue;
              const isActive = idx === activeIdx;
              return (
                <li
                  key={option.value}
                  role="option"
                  aria-selected={isSelected}
                  className={`rms-select__option ${isSelected ? 'rms-select__option--selected' : ''} ${isActive ? 'rms-select__option--active' : ''}`}
                  onMouseEnter={() => setActiveIdx(idx)}
                  onMouseDown={(event) => {
                    event.preventDefault();
                    emitChange(option.value);
                  }}
                >
                  <span>{option.label}</span>
                  {isSelected && <span className="rms-select__check" aria-hidden="true">✓</span>}
                </li>
              );
            })}
          </ul>
        )}
      </div>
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
  const listRef = useRef<HTMLDivElement>(null);
  const [indicator, setIndicator] = useState<{ left: number; width: number }>({ left: 0, width: 0 });

  useEffect(() => {
    const container = listRef.current;
    if (!container) return;
    const activeBtn = container.querySelector<HTMLButtonElement>(`[aria-selected="true"]`);
    if (activeBtn) {
      setIndicator({ left: activeBtn.offsetLeft, width: activeBtn.offsetWidth });
    }
  }, [active, items.length]);

  return (
    <div className="tabs tabs--liquid" role="tablist" aria-label={ariaLabel} ref={listRef}>
      {indicator.width > 0 && (
        <span
          className="tabs__pill"
          aria-hidden="true"
          style={{ transform: `translateX(${indicator.left}px)`, width: indicator.width }}
        />
      )}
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
