import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { ReactNode } from 'react';
import { Button, IconButton } from './Button';
import { IconClose } from './Icons';

function useEscape(onClose: () => void, open: boolean) {
  useEffect(() => {
    if (!open) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [onClose, open]);
}

function useFocusOnOpen(open: boolean) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (open) {
      // Small rAF to let DOM settle before focus
      const raf = requestAnimationFrame(() => ref.current?.focus());
      return () => cancelAnimationFrame(raf);
    }
  }, [open]);
  return ref;
}

/**
 * Capture the currently-focused element when `open` flips true,
 * and return focus to it when `open` flips back to false.
 */
function useFocusReturn(open: boolean) {
  const triggerRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (open) {
      triggerRef.current = document.activeElement as HTMLElement | null;
    }
    if (!open && triggerRef.current && typeof triggerRef.current.focus === 'function') {
      const el = triggerRef.current;
      const raf = requestAnimationFrame(() => el.focus());
      triggerRef.current = null;
      return () => cancelAnimationFrame(raf);
    }
  }, [open]);
}

/**
 * Loop focus within `panelRef` when user tabs (focus trap).
 * Implements WAI-ARIA dialog pattern.
 */
function useFocusTrap(open: boolean, panelRef: React.RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    if (!open || !panelRef.current) return;
    const panel = panelRef.current;
    const handler = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const focusable = panel.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement as HTMLElement;

      if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [open, panelRef]);
}

function LockBodyScroll({ open }: { open: boolean }) {
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);
  return null;
}

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  closeOnOverlayClick?: boolean;
  /** Optional custom initialFocus target selector (default = first focusable inside modal) */
  initialFocusSelector?: string;
}

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  closeOnOverlayClick?: boolean;
  initialFocusSelector?: string;
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  wide = false,
  closeOnOverlayClick = true,
  initialFocusSelector,
}: ModalProps) {
  useEscape(onClose, open);
  useFocusReturn(open);
  const panelRef = useFocusOnOpen(open);
  useFocusTrap(open, panelRef);
  const titleId = useId();

  useEffect(() => {
    if (open && initialFocusSelector && panelRef.current) {
      const el = panelRef.current.querySelector<HTMLElement>(initialFocusSelector);
      if (el) requestAnimationFrame(() => el.focus());
    }
  }, [open, initialFocusSelector, panelRef]);

  if (!open) return null;

  return createPortal(
    <>
      <LockBodyScroll open />
      <div
        className="overlay"
        onClick={closeOnOverlayClick ? onClose : undefined}
        aria-hidden="true"
      />
      <div
        className={`modal ${wide ? 'modal--wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        ref={panelRef}
      >
        <div className="row-between modal__header">
          <div>
            <h3 className="modal__title" id={titleId}>
              {title}
            </h3>
            {subtitle && <div className="modal__subtitle">{subtitle}</div>}
          </div>
          <IconButton label="Close dialog" size="sm" onClick={onClose}>
            <IconClose />
          </IconButton>
        </div>
        <div className="modal__body">{children}</div>
        {footer && <div className="modal__actions">{footer}</div>}
      </div>
    </>,
    document.body
  );
}

interface DrawerProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  closeOnOverlayClick?: boolean;
  eyebrow?: string;
}

export function Drawer({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  wide = false,
  closeOnOverlayClick = true,
  eyebrow,
}: DrawerProps) {
  useEscape(onClose, open);
  useFocusReturn(open);
  const panelRef = useFocusOnOpen(open);
  useFocusTrap(open, panelRef);
  const titleId = useId();
  if (!open) return null;

  return createPortal(
    <>
      <LockBodyScroll open />
      <div
        className="overlay"
        onClick={closeOnOverlayClick ? onClose : undefined}
        aria-hidden="true"
      />
      <div
        className={`drawer ${wide ? 'drawer--wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        ref={panelRef}
      >
        <div className="drawer__header">
          <div>
            {eyebrow && <div className="drawer__eyebrow">{eyebrow}</div>}
            <div className="drawer__title" id={titleId}>
              {title}
            </div>
            {subtitle && <div className="drawer__subtitle">{subtitle}</div>}
          </div>
          <IconButton label="Close panel" onClick={onClose}>
            <IconClose />
          </IconButton>
        </div>
        <div className="drawer__body">{children}</div>
        {footer && <div className="drawer__footer">{footer}</div>}
      </div>
    </>,
    document.body
  );
}

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  danger = false,
  loading = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <Modal
      open={open}
      onClose={loading ? () => undefined : onCancel}
      title={title}
      closeOnOverlayClick={!loading}
      footer={
        <>
          <Button variant="ghost" onClick={onCancel} disabled={loading}>
            Cancel
          </Button>
          <Button variant={danger ? 'danger' : 'primary'} onClick={onConfirm} loading={loading}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {message}
    </Modal>
  );
}
