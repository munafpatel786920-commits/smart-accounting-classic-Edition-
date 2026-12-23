import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Calendar, X } from 'lucide-react';
import { matchesCharKey, moveFocusNextOnEnter } from '../utils/keyboard';

export function SmartConfirmDialog({
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  danger = false,
  onConfirm,
  onCancel,
}: {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || matchesCharKey(e, 'n')) {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      } else if (e.key === 'Enter' || matchesCharKey(e, 'y')) {
        e.preventDefault();
        e.stopPropagation();
        void onConfirm();
      }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [onCancel, onConfirm]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 no-print">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="w-full max-w-md rounded-[3px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] shadow-lg overflow-hidden"
      >
        <div className="sa-section-head">
          <div className="flex items-center gap-2">
            {danger && <AlertTriangle className="w-4 h-4 text-[var(--sa-danger)] shrink-0" />}
            <span>{title}</span>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="p-1 rounded-[2px] text-[var(--sa-muted)] hover:text-[var(--sa-text)] hover:bg-[var(--sa-surface-hover)] cursor-pointer"
            aria-label="Close dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="px-4 py-4 text-[14.5px] text-[var(--sa-text-secondary)] whitespace-pre-line leading-relaxed">
          {message}
        </div>
        <div className="flex justify-end gap-2 px-4 py-2.5 border-t border-[var(--sa-border)] bg-[var(--sa-surface-alt)]">
          <button type="button" onClick={onCancel} className="sa-btn">
            {cancelLabel}
          </button>
          <button
            type="button"
            autoFocus
            onClick={() => void onConfirm()}
            className={danger ? 'sa-btn-danger' : 'sa-btn-primary'}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function ChangeDateModal({
  currentDate,
  onSave,
  onClose,
}: {
  currentDate: string;
  onSave: (d: string) => void;
  onClose: () => void;
}) {
  const [date, setDate] = useState(currentDate);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if ((e.ctrlKey || e.metaKey) && matchesCharKey(e, 's')) {
        e.preventDefault();
        e.stopPropagation();
        if (date) onSave(date);
      }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [date, onClose, onSave]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 no-print">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (date) onSave(date);
        }}
        className="w-full max-w-sm rounded-[3px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] shadow-lg overflow-hidden"
      >
        <div className="sa-section-head">
          <div className="flex items-center gap-2">
            <Calendar className="w-4 h-4 text-[var(--sa-accent-text)]" />
            <span>Active Transaction Date</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-[2px] text-[var(--sa-muted)] hover:text-[var(--sa-text)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 space-y-2">
          <label className="block text-[13.5px] font-semibold text-[var(--sa-text-secondary)]">
            Voucher Entry Date
            <input
              type="date"
              autoFocus
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="sa-input w-full mt-1.5 font-mono"
            />
          </label>
        </div>
        <div className="flex justify-end gap-2 px-4 py-2.5 border-t border-[var(--sa-border)] bg-[var(--sa-surface-alt)]">
          <button type="button" onClick={onClose} className="sa-btn">
            Cancel
          </button>
          <button type="submit" className="sa-btn-primary">
            Apply Date
          </button>
        </div>
      </form>
    </div>
  );
}

export function ChangePeriodModal({
  fromDate,
  toDate,
  onSave,
  onClose,
}: {
  fromDate: string;
  toDate: string;
  onSave: (from: string, to: string) => void;
  onClose: () => void;
}) {
  const [from, setFrom] = useState(fromDate);
  const [to, setTo] = useState(toDate);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if ((e.ctrlKey || e.metaKey) && matchesCharKey(e, 's')) {
        e.preventDefault();
        e.stopPropagation();
        if (from && to && from <= to) onSave(from, to);
      } else if (e.key === 'Enter' && formRef.current?.contains(e.target as Node)) {
        moveFocusNextOnEnter(e, formRef.current);
      }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [from, to, onClose, onSave]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 no-print">
      <form
        ref={formRef}
        onSubmit={(e) => {
          e.preventDefault();
          if (from && to && from <= to) onSave(from, to);
        }}
        className="w-full max-w-md rounded-[3px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] shadow-lg overflow-hidden"
      >
        <div className="sa-section-head">
          <div className="flex items-center gap-2">
            <Calendar className="w-4 h-4 text-[var(--sa-accent-text)]" />
            <span>Reporting &amp; Accounting Period</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-[2px] text-[var(--sa-muted)] hover:text-[var(--sa-text)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 grid grid-cols-2 gap-3.5">
          <label className="block text-[13.5px] font-semibold text-[var(--sa-text-secondary)]">
            From Date
            <input
              type="date"
              autoFocus
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className="sa-input w-full mt-1.5 font-mono"
            />
          </label>
          <label className="block text-[13.5px] font-semibold text-[var(--sa-text-secondary)]">
            To Date
            <input
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="sa-input w-full mt-1.5 font-mono"
            />
          </label>
        </div>
        <div className="flex justify-end gap-2 px-4 py-2.5 border-t border-[var(--sa-border)] bg-[var(--sa-surface-alt)]">
          <button type="button" onClick={onClose} className="sa-btn">
            Cancel
          </button>
          <button type="submit" className="sa-btn-primary">
            Apply Period
          </button>
        </div>
      </form>
    </div>
  );
}

export function EmptyStateCard({
  icon,
  title,
  description,
  actionLabel,
  onAction,
}: {
  icon?: React.ReactNode;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="rounded-[3px] border border-dashed border-[var(--sa-border-strong)] bg-[var(--sa-surface)] px-6 py-8 text-center max-w-md mx-auto">
      {icon && <div className="mx-auto mb-2.5 flex justify-center text-[var(--sa-muted)]">{icon}</div>}
      <div className="font-display text-base font-bold text-[var(--sa-text)]">{title}</div>
      <p className="text-sm text-[var(--sa-muted)] mt-1 leading-relaxed">{description}</p>
      {actionLabel && onAction && (
        <button type="button" onClick={onAction} className="sa-btn-primary mt-3.5">
          {actionLabel}
        </button>
      )}
    </div>
  );
}
