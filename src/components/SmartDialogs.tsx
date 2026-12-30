import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Calendar, FileStack, HelpCircle, Search, X } from 'lucide-react';
import type { VoucherKind } from '../types/accounting';
import { matchesCharKey, moveFocusNextOnEnter } from '../utils/keyboard';
import { isEducationalDateAllowed } from '../utils/freeWorkspace';
import { SHORTCUT_META, type ShortcutMap } from '../utils/shortcuts';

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
  educationalModeOnly = false,
  onSave,
  onClose,
}: {
  currentDate: string;
  educationalModeOnly?: boolean;
  onSave: (d: string) => void;
  onClose: () => void;
}) {
  const [date, setDate] = useState(currentDate);
  const [err, setErr] = useState('');

  const tryApply = (nextDate: string) => {
    if (!nextDate) return;
    if (educationalModeOnly && !isEducationalDateAllowed(nextDate)) {
      setErr('Demo / Educational Mode allows dates only on 1st, 2nd, or 31st of a month (3rd–30th locked).');
      return;
    }
    setErr('');
    onSave(nextDate);
  };

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if ((e.ctrlKey || e.metaKey) && (matchesCharKey(e, 's') || matchesCharKey(e, 'a'))) {
        e.preventDefault();
        e.stopPropagation();
        tryApply(date);
      }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  });

  const ym = /^\d{4}-\d{2}/.test(date) ? date.slice(0, 7) : currentDate.slice(0, 7);
  const [yNum, mNum] = ym.split('-').map(Number);
  const monthHas31 =
    Number.isFinite(yNum) && Number.isFinite(mNum) && new Date(yNum, mNum, 0).getDate() === 31;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 no-print">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          tryApply(date);
        }}
        className="w-full max-w-sm rounded-[3px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] shadow-lg overflow-hidden"
      >
        <div className="sa-section-head">
          <div className="flex items-center gap-2">
            <Calendar className="w-4 h-4 text-[var(--sa-accent-text)]" />
            <span>
              {educationalModeOnly ? 'Demo / Educational Date (1st, 2nd, 31st)' : 'Active Transaction Date'}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-[2px] text-[var(--sa-muted)] hover:text-[var(--sa-text)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 space-y-2.5">
          {educationalModeOnly && (
            <div className="rounded-[2px] border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 px-2.5 py-2 text-[11.5px] leading-snug">
              <strong>Demo Restriction:</strong> Only <strong>1st, 2nd, or 31st</strong> of a month is allowed.
              Dates 3rd–30th require an active license.
            </div>
          )}
          <label className="block text-[13.5px] font-semibold text-[var(--sa-text-secondary)]">
            Voucher Entry Date
            <input
              type="date"
              autoFocus
              value={date}
              onChange={(e) => {
                setDate(e.target.value);
                if (err) setErr('');
              }}
              className="sa-input w-full mt-1.5 font-mono"
            />
          </label>
          {educationalModeOnly && ym && (
            <div className="flex items-center gap-1.5 text-[11.5px]">
              <span className="text-[var(--sa-muted)]">Allowed days:</span>
              <button
                type="button"
                onClick={() => {
                  setDate(`${ym}-01`);
                  setErr('');
                }}
                className="px-2 py-0.5 border border-[var(--sa-border-strong)] rounded-[2px] bg-[var(--sa-surface-alt)] hover:bg-[var(--sa-surface-hover)] font-mono cursor-pointer"
              >
                01
              </button>
              <button
                type="button"
                onClick={() => {
                  setDate(`${ym}-02`);
                  setErr('');
                }}
                className="px-2 py-0.5 border border-[var(--sa-border-strong)] rounded-[2px] bg-[var(--sa-surface-alt)] hover:bg-[var(--sa-surface-hover)] font-mono cursor-pointer"
              >
                02
              </button>
              {monthHas31 && (
                <button
                  type="button"
                  onClick={() => {
                    setDate(`${ym}-31`);
                    setErr('');
                  }}
                  className="px-2 py-0.5 border border-[var(--sa-border-strong)] rounded-[2px] bg-[var(--sa-surface-alt)] hover:bg-[var(--sa-surface-hover)] font-mono cursor-pointer"
                >
                  31
                </button>
              )}
            </div>
          )}
          {err && <div className="text-[12px] font-medium text-red-600 dark:text-red-400">{err}</div>}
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
      } else if ((e.ctrlKey || e.metaKey) && (matchesCharKey(e, 's') || matchesCharKey(e, 'a'))) {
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

const OTHER_VOUCHER_OPTIONS: { kind: VoucherKind; group: string; description: string; shortcut?: string }[] = [
  { kind: 'Credit Note', group: 'Accounting Notes', description: 'Sales return or customer credit adjustment' },
  { kind: 'Debit Note', group: 'Accounting Notes', description: 'Purchase return or supplier debit adjustment' },
  { kind: 'Stock Journal', group: 'Inventory Vouchers', description: 'Godown transfer, consumption (OUT) & production (IN)', shortcut: 'Alt+F7' },
  { kind: 'Delivery Note', group: 'Inventory Vouchers', description: 'Outward goods delivery challan (updates stock)' },
  { kind: 'Receipt Note', group: 'Inventory Vouchers', description: 'Inward goods receipt note / GRN (updates stock)' },
  { kind: 'Physical Stock', group: 'Inventory Vouchers', description: 'Record counted stock & auto-adjust book variance' },
  { kind: 'Material Out', group: 'Inventory Vouchers', description: 'Issue stock out for job work or internal transfer' },
  { kind: 'Material In', group: 'Inventory Vouchers', description: 'Receive material back into inventory' },
  { kind: 'Rejections In', group: 'Inventory Vouchers', description: 'Receive defective/rejected goods back from customer (stock IN)' },
  { kind: 'Rejections Out', group: 'Inventory Vouchers', description: 'Return defective/rejected goods back to supplier (stock OUT)' },
  { kind: 'Sales Order', group: 'Orders', description: 'Customer sales order (no ledger/stock posting)' },
  { kind: 'Purchase Order', group: 'Orders', description: 'Supplier purchase order (no ledger/stock posting)' },
  { kind: 'Memorandum', group: 'Non-Accounting', description: 'Reminder / memo voucher without ledger posting' },
  { kind: 'Optional', group: 'Non-Accounting', description: 'Draft or scenario voucher excluded from books' },
];

export function OtherVouchersModal({
  onSelect,
  onClose,
}: {
  onSelect: (vt: VoucherKind) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [selIdx, setSelIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return OTHER_VOUCHER_OPTIONS;
    return OTHER_VOUCHER_OPTIONS.filter((o) =>
      `${o.kind} ${o.group} ${o.description}`.toLowerCase().includes(q)
    );
  }, [query]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    if (selIdx >= filtered.length) setSelIdx(Math.max(0, filtered.length - 1));
  }, [filtered.length, selIdx]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        setSelIdx((i) => Math.min(Math.max(0, filtered.length - 1), i + 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        setSelIdx((i) => Math.max(0, i - 1));
      } else if (e.key === 'Enter' && filtered[selIdx]) {
        e.preventDefault();
        e.stopPropagation();
        onSelect(filtered[selIdx].kind);
      }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [filtered, onClose, onSelect, selIdx]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 no-print"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Other Voucher Options"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl rounded-[3px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] shadow-xl overflow-hidden"
      >
        <div className="sa-section-head">
          <div className="flex items-center gap-2">
            <FileStack className="w-4 h-4 text-[var(--sa-accent-text)]" />
            <span>Other Voucher Options (F10)</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-[2px] text-[var(--sa-muted)] hover:text-[var(--sa-text)] cursor-pointer"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="px-3.5 py-2 border-b border-[var(--sa-border)] bg-[var(--sa-surface-alt)] flex items-center gap-2">
          <Search className="w-4 h-4 text-[var(--sa-muted)] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelIdx(0);
            }}
            placeholder="Filter voucher types (Credit Note, Stock Journal, Delivery Note...)"
            className="w-full bg-transparent text-[14px] text-[var(--sa-text)] placeholder:text-[var(--sa-muted)] focus:outline-none"
          />
          <span className="sa-kbd shrink-0">Esc</span>
        </div>
        <div className="max-h-[380px] overflow-y-auto divide-y divide-[var(--sa-border)]">
          {filtered.length === 0 ? (
            <div className="px-4 py-8 text-center text-sm text-[var(--sa-muted)]">
              No matching voucher types found.
            </div>
          ) : (
            filtered.map((opt, idx) => {
              const active = idx === selIdx;
              return (
                <button
                  key={opt.kind}
                  type="button"
                  onMouseEnter={() => setSelIdx(idx)}
                  onClick={() => onSelect(opt.kind)}
                  className={`w-full px-4 py-2.5 text-left flex items-center justify-between gap-3 cursor-pointer ${
                    active
                      ? 'bg-[var(--sa-select-bg)] text-[var(--sa-select-text)]'
                      : 'text-[var(--sa-text)] hover:bg-[var(--sa-surface-hover)]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-[14px]">{opt.kind}</span>
                      <span className="text-[11px] uppercase tracking-wider text-[var(--sa-muted)]">
                        {opt.group}
                      </span>
                    </div>
                    <div className="text-[12.5px] text-[var(--sa-muted)] truncate">{opt.description}</div>
                  </div>
                  {opt.shortcut && <span className="sa-kbd shrink-0">{opt.shortcut}</span>}
                </button>
              );
            })
          )}
        </div>
        <div className="px-4 py-2 border-t border-[var(--sa-border)] bg-[var(--sa-surface-alt)] flex justify-between text-[12px] text-[var(--sa-muted)]">
          <span>Up/Down: Choose · Enter: Open Voucher</span>
          <span>F4–F9: Core Vouchers</span>
        </div>
      </div>
    </div>
  );
}

export function HelpShortcutModal({
  shortcuts,
  onOpenSettings,
  onClose,
}: {
  shortcuts: ShortcutMap;
  onOpenSettings: () => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [onClose]);

  const categories: ('Workspace' | 'Transactions' | 'Masters & Company' | 'Navigation')[] = [
    'Transactions',
    'Workspace',
    'Masters & Company',
    'Navigation',
  ];

  const q = query.trim().toLowerCase();

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 no-print"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Keyboard Shortcuts and Help"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl max-h-[85vh] flex flex-col rounded-[3px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] shadow-xl overflow-hidden"
      >
        <div className="sa-section-head shrink-0">
          <div className="flex items-center gap-2">
            <HelpCircle className="w-4 h-4 text-[var(--sa-accent-text)]" />
            <span>Smart Accounting — Keyboard Shortcut Guide (F1)</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-[2px] text-[var(--sa-muted)] hover:text-[var(--sa-text)] cursor-pointer"
            aria-label="Close help"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-4 py-2 border-b border-[var(--sa-border)] bg-[var(--sa-surface-alt)] flex items-center gap-2 shrink-0">
          <Search className="w-4 h-4 text-[var(--sa-muted)] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search shortcuts (Save, Sales, Period, Duplicate, Company...)"
            className="w-full bg-transparent text-[14px] text-[var(--sa-text)] placeholder:text-[var(--sa-muted)] focus:outline-none"
          />
          <span className="sa-kbd shrink-0">Esc</span>
        </div>

        <div className="flex-1 overflow-y-auto p-4 grid grid-cols-1 md:grid-cols-2 gap-4">
          {categories.map((cat) => {
            const list = SHORTCUT_META.filter(
              (m) =>
                m.category === cat &&
                (!q || `${m.label} ${shortcuts[m.id]} ${cat}`.toLowerCase().includes(q))
            );
            if (!list.length) return null;
            return (
              <div key={cat} className="rounded-[3px] border border-[var(--sa-border)] overflow-hidden">
                <div className="px-3 py-1.5 bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border)] text-[11.5px] font-bold uppercase tracking-wider text-[var(--sa-accent-text)]">
                  {cat}
                </div>
                <div className="divide-y divide-[var(--sa-border)]">
                  {list.map((m) => (
                    <div key={m.id} className="px-3 py-1.5 flex items-center justify-between gap-2 text-[13px]">
                      <span className="text-[var(--sa-text-secondary)]">{m.label}</span>
                      <span className="sa-kbd shrink-0 font-mono">{shortcuts[m.id]}</span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
          {(!q || 'menu control hub company masters transactions inventory banking taxation reports tools help dashboard alt arrow'.includes(q)) && (
            <div className="rounded-[3px] border border-[var(--sa-border)] overflow-hidden md:col-span-2">
              <div className="px-3 py-1.5 bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border)] text-[11.5px] font-bold uppercase tracking-wider text-[var(--sa-accent-text)]">
                Unified Control Menu &amp; Top Bar (Zero-Mouse)
              </div>
              <div className="p-3 space-y-2.5 text-[12.5px]">
                <div className="px-2.5 py-2 rounded-[2px] bg-[var(--sa-select-bg)]/50 border border-[var(--sa-select-border)]/40 text-[var(--sa-text)]">
                  <strong>Single Control Menu (Home &amp; <span className="font-mono">Alt+Q</span> anywhere):</strong> Press <strong>↑ / ↓</strong> to move, <strong>underlined letter</strong> to open a section or screen instantly (e.g. <strong>V → S</strong> Sales, <strong>C → L</strong> Create Ledger, <strong>B</strong> Balance Sheet, <strong>D</strong> Day Book), <strong>/</strong> to filter, <strong>Enter</strong> to open, or <strong>Esc</strong> to step back.
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {[
                    ['Control Menu', 'Alt+Q'],
                    ['Home Hub', 'Alt+0'],
                    ['Company', 'Alt+Y'],
                    ['Masters', 'Alt+M'],
                    ['Transactions', 'Alt+T'],
                    ['Inventory', 'Alt+I'],
                    ['Banking', 'Alt+B'],
                    ['Taxation', 'Alt+X'],
                    ['Reports', 'Alt+R'],
                    ['Tools / Help', 'Alt+S / H'],
                  ].map(([label, key]) => (
                    <div key={label} className="flex items-center justify-between gap-1.5 px-2 py-1 rounded-[2px] bg-[var(--sa-surface-alt)]/60 border border-[var(--sa-border)]">
                      <span className="text-[var(--sa-text-secondary)] truncate">{label}</span>
                      <span className="sa-kbd font-mono text-[11px] shrink-0">{key}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          <div className="md:col-span-2 rounded-[3px] border border-[var(--sa-border)] bg-[var(--sa-surface-alt)] p-3 text-[12.5px] text-[var(--sa-text-secondary)] grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div><strong className="text-[var(--sa-text)]">Tab / Enter:</strong> Next logical field</div>
            <div><strong className="text-[var(--sa-text)]">Shift + Tab:</strong> Previous field</div>
            <div><strong className="text-[var(--sa-text)]">Arrow Keys:</strong> Move in lists &amp; menus</div>
            <div><strong className="text-[var(--sa-text)]">Spacebar:</strong> Toggle checkbox / mark row</div>
            <div><strong className="text-[var(--sa-text)]">Ctrl+S / Ctrl+A:</strong> Save / Accept</div>
            <div><strong className="text-[var(--sa-text)]">F11 / F12:</strong> Features / Settings</div>
          </div>
        </div>

        <div className="px-4 py-2.5 border-t border-[var(--sa-border)] bg-[var(--sa-surface-alt)] flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenSettings();
            }}
            className="sa-btn"
          >
            Customize Shortcuts (F12)
          </button>
          <button type="button" onClick={onClose} className="sa-btn-primary">
            Close Help
          </button>
        </div>
      </div>
    </div>
  );
}
