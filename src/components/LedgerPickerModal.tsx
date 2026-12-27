import { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Search, X } from 'lucide-react';
import type { AccountGroup, Company, Ledger } from '../types/accounting';
import { formatDrCr } from '../utils/money';

interface LedgerPickerModalProps {
  open: boolean;
  title?: string;
  company: Company;
  ledgers: Ledger[];
  groups: AccountGroup[];
  balanceMap: Map<string, number>;
  selectedLedgerId?: string;
  onSelect: (ledger: Ledger) => void;
  onCreateNew: (initialName?: string) => void;
  onClose: () => void;
}

/**
 * Original Smart Accounting classic desktop Ledger Selection window.
 * Shows ledger group, opening balance, and current closing balance in Indian currency format
 * with full keyboard navigation (ArrowUp/Down, PageUp/Down, Enter, Alt+C, Esc).
 */
export function LedgerPickerModal({
  open,
  title = 'Select Ledger Account',
  company,
  ledgers,
  groups,
  balanceMap,
  selectedLedgerId,
  onSelect,
  onCreateNew,
  onClose,
}: LedgerPickerModalProps) {
  const [query, setQuery] = useState('');
  const [groupFilter, setGroupFilter] = useState('All');
  const [activeIdx, setActiveIdx] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const rowRefs = useRef<(HTMLTableRowElement | null)[]>([]);

  const sym = company.currencySymbol || '₹';
  const dec = company.decimalPlaces ?? 2;

  const groupOptions = useMemo(() => {
    const names = Array.from(new Set(groups.map((g) => g.name))).sort((a, b) => a.localeCompare(b));
    return ['All', ...names];
  }, [groups]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return ledgers
      .filter((l) => {
        if (groupFilter !== 'All' && l.underGroupName !== groupFilter) return false;
        if (!q) return true;
        return (
          l.name.toLowerCase().includes(q) ||
          (l.alias || '').toLowerCase().includes(q) ||
          l.underGroupName.toLowerCase().includes(q) ||
          (l.gstin || '').toLowerCase().includes(q) ||
          (l.mobile || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [ledgers, query, groupFilter]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setGroupFilter('All');
    const initialIdx = selectedLedgerId
      ? Math.max(
          0,
          [...ledgers]
            .sort((a, b) => a.name.localeCompare(b.name))
            .findIndex((l) => l.id === selectedLedgerId)
        )
      : 0;
    setActiveIdx(initialIdx);
    const id = window.setTimeout(() => searchRef.current?.focus(), 20);
    return () => window.clearTimeout(id);
  }, [open, selectedLedgerId, ledgers]);

  useEffect(() => {
    if (activeIdx >= filtered.length) {
      setActiveIdx(Math.max(0, filtered.length - 1));
    }
  }, [filtered.length, activeIdx]);

  useEffect(() => {
    if (!open) return;
    rowRefs.current[activeIdx]?.scrollIntoView({ block: 'nearest' });
  }, [activeIdx, open, filtered.length]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        setActiveIdx((i) => Math.min(Math.max(0, filtered.length - 1), i + 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        setActiveIdx((i) => Math.max(0, i - 1));
      } else if (e.key === 'PageDown') {
        e.preventDefault();
        e.stopPropagation();
        setActiveIdx((i) => Math.min(Math.max(0, filtered.length - 1), i + 8));
      } else if (e.key === 'PageUp') {
        e.preventDefault();
        e.stopPropagation();
        setActiveIdx((i) => Math.max(0, i - 8));
      } else if (e.key === 'Enter') {
        const target = e.target as HTMLElement | null;
        if (target?.tagName === 'SELECT') return;
        e.preventDefault();
        e.stopPropagation();
        const picked = filtered[activeIdx];
        if (picked) onSelect(picked);
        else onCreateNew(query.trim());
      } else if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        e.stopPropagation();
        onCreateNew(query.trim());
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, filtered, activeIdx, query, onSelect, onCreateNew, onClose]);

  if (!open) return null;

  const formatOpening = (l: Ledger): string => {
    const signed = l.openingBalanceType === 'Cr' ? -Math.abs(l.openingBalancePaise || 0) : Math.abs(l.openingBalancePaise || 0);
    return formatDrCr(signed, { symbol: sym, decimals: dec, showZero: true });
  };

  return (
    <div
      className="fixed inset-0 z-[140] bg-slate-950/55 flex items-center justify-center p-3 sm:p-5 no-print"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="w-full max-w-4xl max-h-[84vh] bg-[var(--sa-surface)] border border-[var(--sa-navy)] rounded-[2px] shadow-xl flex flex-col overflow-hidden">
        {/* Classic Navy Title Bar */}
        <div className="bg-[var(--sa-navy)] text-white px-3.5 py-2 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="font-display text-[14.5px] font-bold leading-tight truncate">{title}</h2>
            <p className="text-[11.5px] text-white/75 truncate">
              {company.name} · {filtered.length} of {ledgers.length} accounts
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close ledger selection"
            className="p-1 rounded-[2px] hover:bg-white/15 text-white/85 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Search & Group Filter Strip */}
        <div className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] px-3 py-2 flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
          <div className="relative flex-1 min-w-0">
            <Search className="w-3.5 h-3.5 text-[var(--sa-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActiveIdx(0);
              }}
              placeholder="Search ledger name, alias, group, or GSTIN..."
              className="sa-input w-full pl-8 text-[13.5px]"
              aria-label="Search ledgers"
            />
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <label className="text-[12px] font-semibold text-[var(--sa-text-secondary)] whitespace-nowrap">
              Group:
            </label>
            <select
              value={groupFilter}
              onChange={(e) => {
                setGroupFilter(e.target.value);
                setActiveIdx(0);
              }}
              className="sa-input text-[13px] min-w-[170px] cursor-pointer"
            >
              {groupOptions.map((g) => (
                <option key={g} value={g}>
                  {g === 'All' ? 'All Account Groups' : g}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Compact Classic Ledger Table */}
        <div className="flex-1 overflow-auto min-h-[260px]">
          <table className="w-full border-collapse text-[13px]">
            <thead className="sticky top-0 z-10 bg-[var(--sa-navy)] text-white border-b border-[var(--sa-navy)]">
              <tr>
                <th className="px-3 py-2 text-left font-bold border-r border-white/15">
                  Ledger Account
                </th>
                <th className="px-3 py-2 text-left font-bold border-r border-white/15 w-[210px]">
                  Account Group
                </th>
                <th className="px-3 py-2 text-right font-bold border-r border-white/15 w-[160px]">
                  Opening Balance
                </th>
                <th className="px-3 py-2 text-right font-bold w-[160px]">
                  Current Balance
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--sa-border)]/70">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-10 text-center text-[var(--sa-muted)]">
                    <div className="font-medium text-[var(--sa-text-secondary)]">
                      No ledgers matched &ldquo;{query || groupFilter}&rdquo;.
                    </div>
                    <button
                      type="button"
                      onClick={() => onCreateNew(query.trim())}
                      className="mt-3 sa-btn-accent"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Create New Ledger</span>
                    </button>
                  </td>
                </tr>
              ) : (
                filtered.map((l, idx) => {
                  const isActive = idx === activeIdx;
                  const isCurrent = l.id === selectedLedgerId;
                  const curBal = balanceMap.get(l.id) ?? 0;
                  return (
                    <tr
                      key={l.id}
                      ref={(el) => {
                        rowRefs.current[idx] = el;
                      }}
                      onClick={() => setActiveIdx(idx)}
                      onDoubleClick={() => onSelect(l)}
                      onMouseEnter={() => setActiveIdx(idx)}
                      className={`cursor-pointer transition-colors duration-75 ${
                        isActive
                          ? 'bg-[#152c4e] dark:bg-[#0f766e] text-white'
                          : isCurrent
                            ? 'bg-[#dbeafe] dark:bg-[#1d3557] text-[#0f294d] dark:text-white'
                            : idx % 2 === 1
                              ? 'bg-[var(--sa-surface-alt)]/35 hover:bg-[var(--sa-surface-hover)]'
                              : 'hover:bg-[var(--sa-surface-hover)]'
                      }`}
                    >
                      <td className={`px-3 py-1.5 border-r ${isActive ? 'border-white/15' : 'border-[var(--sa-border)]/50'}`}>
                        <div className={`font-semibold leading-tight ${isActive ? 'text-white' : 'text-[var(--sa-text)]'}`}>
                          {l.name}
                          {isCurrent && (
                            <span className={`ml-2 text-[11px] font-medium ${isActive ? 'text-[#5eead4]' : 'text-[var(--sa-accent-text)]'}`}>
                              (Current)
                            </span>
                          )}
                        </div>
                        {(l.alias || l.gstin) && (
                          <div className={`text-[11px] font-mono leading-tight mt-0.5 ${isActive ? 'text-slate-200 dark:text-teal-100' : 'text-[var(--sa-muted)]'}`}>
                            {[l.alias, l.gstin].filter(Boolean).join(' · ')}
                          </div>
                        )}
                      </td>
                      <td className={`px-3 py-1.5 border-r ${isActive ? 'text-slate-100 border-white/15' : 'text-[var(--sa-text-secondary)] border-[var(--sa-border)]/50'}`}>
                        {l.underGroupName}
                      </td>
                      <td className={`px-3 py-1.5 text-right font-mono tabular-nums border-r whitespace-nowrap ${isActive ? 'text-slate-200 border-white/15' : 'text-[var(--sa-muted)] border-[var(--sa-border)]/50'}`}>
                        {formatOpening(l)}
                      </td>
                      <td
                        className={`px-3 py-1.5 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                          isActive
                            ? curBal < 0
                              ? 'text-red-200'
                              : 'text-[#5eead4]'
                            : curBal < 0
                              ? 'text-[var(--sa-danger)]'
                              : curBal > 0
                                ? 'text-[var(--sa-navy)] dark:text-[var(--sa-primary)]'
                                : 'text-[var(--sa-muted)]'
                        }`}
                      >
                        {formatDrCr(curBal, { symbol: sym, decimals: dec, showZero: true })}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Footer Action Bar */}
        <div className="bg-[var(--sa-surface-alt)] border-t border-[var(--sa-border-strong)] px-3 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onCreateNew(query.trim())}
              className="sa-btn-accent"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Ledger (Alt+C)</span>
            </button>
            <span className="hidden md:inline text-[11.5px] font-mono text-[var(--sa-muted)]">
              ↑↓ Move · Enter Select · Double-Click Pick · Esc Close
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!filtered[activeIdx]}
              onClick={() => {
                if (filtered[activeIdx]) onSelect(filtered[activeIdx]);
              }}
              className="sa-btn-primary"
            >
              Select Ledger
            </button>
            <button type="button" onClick={onClose} className="sa-btn">
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
