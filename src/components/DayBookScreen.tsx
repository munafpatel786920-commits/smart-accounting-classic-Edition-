import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  Calendar,
  Download,
  Printer,
  Plus,
  Copy,
  Trash2,
  Ban,
  RotateCcw,
  Eye,
  EyeOff,
} from 'lucide-react';
import type { Company, Voucher, VoucherKind } from '../types/accounting';
import { VOUCHER_TYPES_META } from '../utils/constants';
import { exportRowsToCSV, exportRowsToExcel, triggerPrint } from '../utils/exportUtils';
import { matchesCharKey } from '../utils/keyboard';
import { formatDateDisplay, formatMoney } from '../utils/money';
import {
  DesktopContextMenu,
  SortableTh,
  type ContextMenuItem,
} from './DesktopControls';
import { SmartConfirmDialog } from './SmartDialogs';

function getInventoryQtyTotal(v: Voucher, dir: 'in' | 'out'): number {
  if (!v.inventoryLines?.length) return 0;
  return v.inventoryLines
    .filter((l) => l.direction === dir)
    .reduce((sum, l) => sum + (Number(l.quantity) || 0), 0);
}

function getVoucherDisplayAmount(v: Voucher): { dr: number; cr: number } {
  const amt = Math.max(v.totalDebitPaise || 0, v.totalCreditPaise || 0);
  if (
    v.voucherType === 'Payment' ||
    v.voucherType === 'Purchase' ||
    v.voucherType === 'Debit Note' ||
    v.voucherType === 'Journal' ||
    v.voucherType === 'Contra'
  ) {
    return { dr: v.totalDebitPaise || amt, cr: 0 };
  }
  return { dr: 0, cr: amt };
}

function getVoucherPartyLabel(v: Voucher): string {
  return (
    v.partyLedgerName ||
    v.entries[0]?.ledgerName ||
    v.inventoryLines?.[0]?.stockItemName ||
    v.voucherType
  );
}

export function DayBookScreen({
  title = 'Transaction Register',
  isActive = true,
  company,
  vouchers,
  fromDate,
  toDate,
  fixedType,
  onOpenVoucher,
  onOpenLedger,
  onCreateVoucher,
  onDuplicateVoucher,
  onToggleCancelVoucher,
  onDeleteVoucher,
  onOpenPeriodModal,
  onBack,
}: {
  title?: string;
  isActive?: boolean;
  company: Company;
  vouchers: Voucher[];
  fromDate: string;
  toDate: string;
  fixedType?: VoucherKind;
  onOpenVoucher: (v: Voucher) => void;
  onOpenLedger?: (ledgerId: string) => void;
  onCreateVoucher: (vt?: VoucherKind) => void;
  onDuplicateVoucher?: (v: Voucher) => void;
  onToggleCancelVoucher?: (v: Voucher) => Promise<void>;
  onDeleteVoucher: (v: Voucher) => Promise<void>;
  onOpenPeriodModal?: () => void;
  onBack: () => void;
}) {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<string>(fixedType || 'All');
  const [detailed, setDetailed] = useState(false);
  const [onlyExceptions, setOnlyExceptions] = useState(false);
  const [includeOptional, setIncludeOptional] = useState(true);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [selIdx, setSelIdx] = useState(0);
  const [sortKey, setSortKey] = useState<string>('date');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [delTarget, setDelTarget] = useState<Voucher | null>(null);
  const [cancelTarget, setCancelTarget] = useState<Voucher | null>(null);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; voucher: Voucher } | null>(null);
  const [statusNotice, setStatusNotice] = useState('');
  const [page, setPage] = useState(0);
  const [showAllRows, setShowAllRows] = useState(false);
  const PAGE_SIZE = 50;
  const rowRefs = useRef<(HTMLTableRowElement | null)[]>([]);
  const filterInputRef = useRef<HTMLInputElement>(null);

  const flashNotice = (msg: string) => {
    setStatusNotice(msg);
    window.setTimeout(() => setStatusNotice(''), 2500);
  };

  useEffect(() => {
    setTypeFilter(fixedType || 'All');
  }, [fixedType]);

  const vchTypeOptions = useMemo(() => ['All', ...VOUCHER_TYPES_META.map((v) => v.kind)], []);

  const handleSort = (key: string) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'date' || key === 'debit' || key === 'credit' ? 'desc' : 'asc');
    }
  };

  const filtered = useMemo(() => {
    const base = vouchers.filter((v) => {
      if (v.date < fromDate || v.date > toDate) return false;
      if (typeFilter !== 'All' && v.voucherType !== typeFilter) return false;
      if (!includeOptional && v.isOptional) return false;
      if (onlyExceptions && !v.isOptional && !v.isCancelled) return false;
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return (
        v.voucherNo.toLowerCase().includes(q) ||
        v.voucherType.toLowerCase().includes(q) ||
        (v.partyLedgerName || '').toLowerCase().includes(q) ||
        (v.narration || '').toLowerCase().includes(q) ||
        v.entries.some((e) => e.ledgerName.toLowerCase().includes(q))
      );
    });

    const mult = sortDir === 'asc' ? 1 : -1;
    return [...base].sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'date') {
        cmp = a.date.localeCompare(b.date) || a.voucherNo.localeCompare(b.voucherNo);
      } else if (sortKey === 'particulars') {
        cmp = getVoucherPartyLabel(a).localeCompare(getVoucherPartyLabel(b));
      } else if (sortKey === 'type') {
        cmp = a.voucherType.localeCompare(b.voucherType);
      } else if (sortKey === 'voucherNo') {
        cmp = a.voucherNo.localeCompare(b.voucherNo, undefined, { numeric: true });
      } else if (sortKey === 'debit') {
        cmp = getVoucherDisplayAmount(a).dr - getVoucherDisplayAmount(b).dr;
      } else if (sortKey === 'credit') {
        cmp = getVoucherDisplayAmount(a).cr - getVoucherDisplayAmount(b).cr;
      }
      return cmp * mult;
    });
  }, [vouchers, fromDate, toDate, typeFilter, includeOptional, onlyExceptions, search, sortKey, sortDir]);

  useEffect(() => {
    setSelIdx(0);
    setPage(0);
  }, [search, typeFilter, fromDate, toDate, onlyExceptions, includeOptional, sortKey, sortDir]);

  const totalPages = showAllRows ? 1 : Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pagedRows = useMemo(() => {
    if (showAllRows) return filtered;
    const start = safePage * PAGE_SIZE;
    return filtered.slice(start, start + PAGE_SIZE);
  }, [filtered, safePage, showAllRows]);

  useEffect(() => {
    if (selIdx >= pagedRows.length && pagedRows.length > 0) {
      setSelIdx(pagedRows.length - 1);
    }
  }, [pagedRows.length, selIdx]);

  useEffect(() => {
    rowRefs.current[selIdx]?.scrollIntoView({ block: 'nearest' });
  }, [selIdx, safePage]);

  const totalDr = filtered.reduce((s, v) => s + (v.isCancelled ? 0 : v.totalDebitPaise || 0), 0);
  const totalCr = filtered.reduce((s, v) => s + (v.isCancelled ? 0 : v.totalCreditPaise || 0), 0);

  const exportData = useCallback(
    () =>
      filtered.map((v) => ({
        Date: formatDateDisplay(v.date, company.dateFormat),
        VoucherType: v.voucherType,
        VoucherNo: v.voucherNo,
        Particulars: getVoucherPartyLabel(v),
        Debit: (v.totalDebitPaise || 0) / 100,
        Credit: (v.totalCreditPaise || 0) / 100,
        Narration: v.narration || '',
      })),
    [company.dateFormat, filtered]
  );

  const toggleSelectRow = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const activeVoucher = pagedRows[selIdx] || null;

  useEffect(() => {
    if (!isActive) return;
    const onExport = () => {
      exportRowsToExcel(exportData(), title, `${title}_${fromDate}`);
    };
    const onFilter = () => {
      filterInputRef.current?.focus();
      filterInputRef.current?.select();
    };
    const onNew = () => onCreateVoucher(fixedType);
    const onEdit = () => {
      if (activeVoucher) onOpenVoucher(activeVoucher);
    };
    const onDuplicate = () => {
      if (activeVoucher && onDuplicateVoucher) onDuplicateVoucher(activeVoucher);
    };
    const onDelete = () => {
      if (activeVoucher) setDelTarget(activeVoucher);
    };

    window.addEventListener('sa-export-request', onExport);
    window.addEventListener('ca-export-request', onExport);
    window.addEventListener('ca-db-filter', onFilter);
    window.addEventListener('sa-new-active', onNew);
    window.addEventListener('sa-edit-active', onEdit);
    window.addEventListener('sa-duplicate-active', onDuplicate);
    window.addEventListener('sa-delete-active', onDelete);
    return () => {
      window.removeEventListener('sa-export-request', onExport);
      window.removeEventListener('ca-export-request', onExport);
      window.removeEventListener('ca-db-filter', onFilter);
      window.removeEventListener('sa-new-active', onNew);
      window.removeEventListener('sa-edit-active', onEdit);
      window.removeEventListener('sa-duplicate-active', onDuplicate);
      window.removeEventListener('sa-delete-active', onDelete);
    };
  }, [activeVoucher, exportData, fixedType, fromDate, isActive, onCreateVoucher, onDuplicateVoucher, onOpenVoucher, title]);

  useEffect(() => {
    if (!isActive) return;
    const h = (e: KeyboardEvent) => {
      if (delTarget || cancelTarget || contextMenu) return;

      const target = e.target as HTMLElement | null;
      const tag = target?.tagName || '';
      const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

      if (e.key === 'Escape') {
        if (search) {
          e.preventDefault();
          e.stopPropagation();
          setSearch('');
        } else {
          e.preventDefault();
          e.stopPropagation();
          onBack();
        }
      } else if ((e.ctrlKey || e.metaKey) && matchesCharKey(e, 'f')) {
        e.preventDefault();
        e.stopPropagation();
        filterInputRef.current?.focus();
        filterInputRef.current?.select();
      } else if ((e.ctrlKey || e.metaKey) && matchesCharKey(e, 'p')) {
        e.preventDefault();
        e.stopPropagation();
        triggerPrint();
      } else if (e.key === 'ArrowDown' && tag !== 'SELECT') {
        e.preventDefault();
        e.stopPropagation();
        setSelIdx((i) => Math.min(Math.max(0, pagedRows.length - 1), i + 1));
      } else if (e.key === 'ArrowUp' && tag !== 'SELECT') {
        e.preventDefault();
        e.stopPropagation();
        setSelIdx((i) => Math.max(0, i - 1));
      } else if (e.key === 'Home' && !isTyping) {
        e.preventDefault();
        setSelIdx(0);
      } else if (e.key === 'End' && !isTyping) {
        e.preventDefault();
        setSelIdx(Math.max(0, pagedRows.length - 1));
      } else if (e.key === 'PageDown' && tag !== 'SELECT') {
        e.preventDefault();
        if (selIdx >= pagedRows.length - 1 && safePage < totalPages - 1) {
          setPage((p) => p + 1);
          setSelIdx(0);
        } else {
          setSelIdx((i) => Math.min(Math.max(0, pagedRows.length - 1), i + 14));
        }
      } else if (e.key === 'PageUp' && tag !== 'SELECT') {
        e.preventDefault();
        if (selIdx === 0 && safePage > 0) {
          setPage((p) => p - 1);
          setSelIdx(0);
        } else {
          setSelIdx((i) => Math.max(0, i - 14));
        }
      } else if ((e.ctrlKey || e.metaKey) && !e.altKey && matchesCharKey(e, 'd') && pagedRows[selIdx] && onDuplicateVoucher) {
        e.preventDefault();
        e.stopPropagation();
        onDuplicateVoucher(pagedRows[selIdx]);
      } else if (
        (((e.ctrlKey || e.metaKey) && (e.key === 'Enter' || matchesCharKey(e, 'e'))) ||
          (e.key === 'Enter' && (!isTyping || target?.getAttribute('data-sa-search') === 'true'))) &&
        pagedRows[selIdx]
      ) {
        e.preventDefault();
        e.stopPropagation();
        onOpenVoucher(pagedRows[selIdx]);
      } else if (e.key === ' ' && !isTyping && pagedRows[selIdx]) {
        e.preventDefault();
        e.stopPropagation();
        toggleSelectRow(pagedRows[selIdx].id);
      } else if ((e.key === 'Delete' || (e.altKey && matchesCharKey(e, 'd'))) && !isTyping && pagedRows[selIdx]) {
        e.preventDefault();
        e.stopPropagation();
        setDelTarget(pagedRows[selIdx]);
      }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [cancelTarget, contextMenu, delTarget, isActive, onBack, onDuplicateVoucher, onOpenVoucher, pagedRows, safePage, search, selIdx, totalPages]);

  const contextMenuItems = useMemo<ContextMenuItem[]>(() => {
    if (!contextMenu) return [];
    const v = contextMenu.voucher;
    const partyLedgerId = v.partyLedgerId || v.entries[0]?.ledgerId;
    const items: ContextMenuItem[] = [
      {
        id: 'open',
        label: 'Open / Edit Voucher',
        shortcut: 'Ctrl+E',
        onSelect: () => onOpenVoucher(v),
      },
    ];
    if (onOpenLedger && partyLedgerId) {
      items.push({
        id: 'ledger',
        label: 'Open Party Ledger',
        onSelect: () => onOpenLedger(partyLedgerId),
      });
    }
    if (onDuplicateVoucher) {
      items.push({
        id: 'dup',
        label: 'Duplicate Voucher',
        onSelect: () => onDuplicateVoucher(v),
      });
    }
    if (onToggleCancelVoucher) {
      items.push({
        id: 'cancel',
        label: v.isCancelled ? 'Restore Voucher' : 'Cancel Voucher',
        onSelect: () => setCancelTarget(v),
      });
    }
    items.push({
      id: 'del',
      label: 'Delete Voucher',
      shortcut: 'Del',
      danger: true,
      dividerBefore: true,
      onSelect: () => setDelTarget(v),
    });
    return items;
  }, [contextMenu, onDuplicateVoucher, onOpenLedger, onOpenVoucher, onToggleCancelVoucher]);

  return (
    <div className="h-full flex flex-col bg-[var(--sa-bg)] text-[var(--sa-text)] print-surface overflow-hidden">
      {/* Toolbar Header */}
      <div className="bg-[var(--sa-surface)] border-b border-[var(--sa-border)] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5 shrink-0 no-print">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <h1 className="font-display text-[17px] font-bold text-[var(--sa-text)] leading-tight">
              {title}
            </h1>
            <div className="text-[12.5px] text-[var(--sa-muted)]">
              {filtered.length} transaction{filtered.length === 1 ? '' : 's'}
              {statusNotice ? ` · ${statusNotice}` : ''}
            </div>
          </div>

          <button
            type="button"
            onClick={() => onOpenPeriodModal?.()}
            className="sa-btn font-mono tabular-nums"
          >
            <Calendar className="w-4 h-4 text-[var(--sa-accent-text)]" />
            <span>
              {formatDateDisplay(fromDate, company.dateFormat)} – {formatDateDisplay(toDate, company.dateFormat)}
            </span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="relative">
            <Search className="w-4 h-4 text-[var(--sa-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={filterInputRef}
              data-sa-search="true"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search party, ledger, voucher #..."
              className="sa-input pl-8 w-60"
            />
          </div>

          {!fixedType && (
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="sa-input"
            >
              {vchTypeOptions.map((vt) => (
                <option key={vt} value={vt}>
                  {vt === 'All' ? 'All Types' : vt}
                </option>
              ))}
            </select>
          )}

          <button type="button" onClick={() => setDetailed((d) => !d)} className="sa-btn">
            {detailed ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            <span>{detailed ? 'Condensed' : 'Detailed'}</span>
          </button>

          <button
            type="button"
            onClick={() => exportRowsToExcel(exportData(), title, `${title}_${fromDate}`)}
            className="sa-btn"
          >
            <Download className="w-4 h-4" />
            <span>Excel</span>
          </button>
          <button
            type="button"
            onClick={() => exportRowsToCSV(exportData(), `${title}_${fromDate}`)}
            className="sa-btn"
          >
            CSV
          </button>
          <button type="button" onClick={triggerPrint} className="sa-btn">
            <Printer className="w-4 h-4" />
            <span>Print</span>
          </button>

          <button type="button" onClick={() => onCreateVoucher(fixedType)} className="sa-btn-primary">
            <Plus className="w-4 h-4" />
            <span>New {fixedType || 'Transaction'}</span>
          </button>
        </div>
      </div>

      {/* Filter Options & Selected Row Actions Strip */}
      <div className="px-4 py-2 border-b border-[var(--sa-border)] bg-[var(--sa-surface-alt)] flex flex-wrap items-center justify-between gap-2.5 text-[13.5px] shrink-0 no-print">
        <div className="flex flex-wrap items-center gap-4">
          <label className="inline-flex items-center gap-2 cursor-pointer text-[var(--sa-text-secondary)]">
            <input
              type="checkbox"
              checked={includeOptional}
              onChange={(e) => setIncludeOptional(e.target.checked)}
              className="w-4 h-4 accent-[var(--sa-navy)]"
            />
            <span>Include Optional Drafts</span>
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer text-[var(--sa-text-secondary)]">
            <input
              type="checkbox"
              checked={onlyExceptions}
              onChange={(e) => setOnlyExceptions(e.target.checked)}
              className="w-4 h-4 accent-[var(--sa-navy)]"
            />
            <span>Exceptions Only (Optional / Cancelled)</span>
          </label>
        </div>

        {activeVoucher && (
          <div className="flex flex-wrap items-center gap-1.5">
            <button type="button" onClick={() => onOpenVoucher(activeVoucher)} className="sa-btn">
              Open / Edit
            </button>
            {onDuplicateVoucher && (
              <button
                type="button"
                onClick={() => onDuplicateVoucher(activeVoucher)}
                className="sa-btn"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Duplicate</span>
              </button>
            )}
            {onToggleCancelVoucher && (
              <button
                type="button"
                onClick={() => setCancelTarget(activeVoucher)}
                className="sa-btn"
              >
                {activeVoucher.isCancelled ? (
                  <>
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Restore</span>
                  </>
                ) : (
                  <>
                    <Ban className="w-3.5 h-3.5" />
                    <span>Cancel</span>
                  </>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={() => setDelTarget(activeVoucher)}
              className="sa-btn text-[var(--sa-danger)]"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete</span>
            </button>
          </div>
        )}
      </div>

      {/* Print-Only Formal Header */}
      <div className="print-only p-3 border-b border-slate-900 mb-2">
        <div className="font-bold text-lg">
          {company.name} — {title}
        </div>
        <div className="text-sm">
          Period: {formatDateDisplay(fromDate, company.dateFormat)} to {formatDateDisplay(toDate, company.dateFormat)}
        </div>
      </div>

      {/* Dense Classic Data Grid */}
      <div className="flex-1 overflow-auto min-h-0">
        <table className="w-full border-collapse text-[14px]">
          <thead className="sticky top-0 z-10 bg-[var(--sa-navy)] border-b border-[var(--sa-navy)] text-white">
            <tr>
              <SortableTh
                label="Date"
                sortKey="date"
                activeSortKey={sortKey}
                sortDir={sortDir}
                onSort={handleSort}
                className="w-32"
              />
              <SortableTh
                label="Particulars / Party"
                sortKey="particulars"
                activeSortKey={sortKey}
                sortDir={sortDir}
                onSort={handleSort}
              />
              <SortableTh
                label="Type"
                sortKey="type"
                activeSortKey={sortKey}
                sortDir={sortDir}
                onSort={handleSort}
                className="w-36"
              />
              <SortableTh
                label="Number"
                sortKey="voucherNo"
                activeSortKey={sortKey}
                sortDir={sortDir}
                onSort={handleSort}
                align="right"
                className="w-32"
              />
              <SortableTh
                label="Debit / In Qty"
                sortKey="debit"
                activeSortKey={sortKey}
                sortDir={sortDir}
                onSort={handleSort}
                align="right"
                className="w-36"
              />
              <SortableTh
                label="Credit / Out Qty"
                sortKey="credit"
                activeSortKey={sortKey}
                sortDir={sortDir}
                onSort={handleSort}
                align="right"
                className="w-36"
              />
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--sa-border)] bg-[var(--sa-surface)]">
            {pagedRows.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-6 py-12 text-center text-[var(--sa-muted)]">
                  No transactions match your filters for this period.
                </td>
              </tr>
            ) : (
              pagedRows.map((v, idx) => {
                const isSel = idx === selIdx;
                const isMarked = selectedIds.has(v.id);
                const dispAmt = getVoucherDisplayAmount(v);
                const inQty = getInventoryQtyTotal(v, 'in');
                const outQty = getInventoryQtyTotal(v, 'out');
                const partyLabel = getVoucherPartyLabel(v);
                return (
                  <tr
                    key={v.id}
                    ref={(el) => {
                      rowRefs.current[idx] = el;
                    }}
                    onClick={() => setSelIdx(idx)}
                    onDoubleClick={() => onOpenVoucher(v)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setSelIdx(idx);
                      setContextMenu({ x: e.clientX, y: e.clientY, voucher: v });
                    }}
                    className={`cursor-pointer align-top ${
                      isSel
                        ? 'sa-row-selected font-semibold'
                        : isMarked
                        ? 'bg-[var(--sa-surface-alt)]'
                        : 'hover:bg-[var(--sa-surface-hover)]'
                    } ${v.isCancelled ? 'italic opacity-65' : ''}`}
                  >
                    <td className="px-3 py-2 font-mono tabular-nums text-[var(--sa-muted)] whitespace-nowrap">
                      {formatDateDisplay(v.date, company.dateFormat)}
                    </td>
                    <td className="px-3 py-2">
                      <div className={`font-semibold ${v.isCancelled ? 'line-through' : 'text-[var(--sa-text)]'}`}>
                        {partyLabel}
                        {v.currencyCode && v.exchangeRate && (
                          <span className="ml-2 font-mono text-[11px] font-semibold text-[var(--sa-accent-text)]">
                            {v.currencyCode}{' '}
                            {(
                              v.foreignAmount && v.foreignAmount > 0
                                ? v.foreignAmount
                                : (v.totalDebitPaise || v.totalCreditPaise || 0) / 100 / v.exchangeRate
                            ).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}{' '}
                            @ {v.exchangeRate}
                          </span>
                        )}
                        {v.isZeroValue && (
                          <span className="ml-2 text-xs font-medium text-amber-700 dark:text-amber-400">
                            (Zero-Value{v.zeroValueReason ? ` · ${v.zeroValueReason}` : ''})
                          </span>
                        )}
                        {v.isOptional && (
                          <span className="ml-2 text-xs font-medium text-[var(--sa-warning)]">
                            (Optional)
                          </span>
                        )}
                        {v.isCancelled && (
                          <span className="ml-2 text-xs font-medium text-[var(--sa-danger)]">
                            (Cancelled)
                          </span>
                        )}
                      </div>
                      {detailed && (
                        <div className="mt-1 pl-3 border-l border-[var(--sa-border-strong)] space-y-0.5 text-[13px] text-[var(--sa-text-secondary)]">
                          {v.entries.map((e, ei) => (
                            <div key={ei} className="flex justify-between gap-4 max-w-lg">
                              <span>
                                {e.drCr} {e.ledgerName}
                              </span>
                              <span className="font-mono tabular-nums">
                                {formatMoney(e.amountPaise, { showZero: true })} {e.drCr}
                              </span>
                            </div>
                          ))}
                          {v.narration && <div className="italic text-[var(--sa-muted)]">{v.narration}</div>}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap text-[var(--sa-text-secondary)]">
                      {v.voucherType}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-[var(--sa-muted)] whitespace-nowrap">
                      {v.voucherNo}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                      <div className="font-bold text-[var(--sa-accent-text)]">
                        {dispAmt.dr > 0 ? formatMoney(dispAmt.dr, { showZero: false }) : ''}
                      </div>
                      {inQty > 0 && <div className="text-xs text-[var(--sa-muted)]">Qty {inQty}</div>}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                      <div className="font-bold text-[var(--sa-text)]">
                        {dispAmt.cr > 0 ? formatMoney(dispAmt.cr, { showZero: false }) : ''}
                      </div>
                      {outQty > 0 && <div className="text-xs text-[var(--sa-muted)]">Qty {outQty}</div>}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Bottom Summary & Keyboard Hints Strip */}
      <div className="px-4 py-2.5 border-t border-[var(--sa-border)] bg-[var(--sa-surface)] flex flex-wrap items-center justify-between gap-3 text-[13.5px] shrink-0 no-print">
        <div className="text-[var(--sa-muted)] flex flex-wrap items-center gap-3">
          <span className="font-semibold text-[var(--sa-text)]">
            {filtered.length} record{filtered.length === 1 ? '' : 's'}
            {selectedIds.size > 0 ? ` · ${selectedIds.size} marked` : ''}
          </span>
          {filtered.length > PAGE_SIZE && (
            <div className="inline-flex items-center gap-1.5 text-[12px]">
              {!showAllRows && (
                <>
                  <button
                    type="button"
                    disabled={safePage === 0}
                    onClick={() => { setPage((p) => Math.max(0, p - 1)); setSelIdx(0); }}
                    className="px-2 py-0.5 border border-[var(--sa-border-strong)] rounded-[2px] hover:bg-[var(--sa-surface-hover)] disabled:opacity-40 cursor-pointer"
                  >
                    Prev
                  </button>
                  <span className="font-mono tabular-nums text-[var(--sa-text-secondary)]">
                    Page {safePage + 1}/{totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={safePage >= totalPages - 1}
                    onClick={() => { setPage((p) => Math.min(totalPages - 1, p + 1)); setSelIdx(0); }}
                    className="px-2 py-0.5 border border-[var(--sa-border-strong)] rounded-[2px] hover:bg-[var(--sa-surface-hover)] disabled:opacity-40 cursor-pointer"
                  >
                    Next
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => { setShowAllRows((v) => !v); setPage(0); setSelIdx(0); }}
                className="px-2 py-0.5 border border-[var(--sa-border-strong)] rounded-[2px] hover:bg-[var(--sa-surface-hover)] text-[var(--sa-accent-text)] cursor-pointer"
              >
                {showAllRows ? `Paginate (${PAGE_SIZE})` : 'Show All'}
              </button>
            </div>
          )}
          <span className="hidden lg:inline text-[12px]">
            Enter / Ctrl+E: Edit · Ctrl+D: Duplicate · Del: Delete
          </span>
        </div>
        <div className="flex items-center gap-6 font-mono font-bold tabular-nums text-[14.5px]">
          <span className="text-[var(--sa-accent-text)]">
            Total Debit:{' '}
            {formatMoney(totalDr, { symbol: company.currencySymbol, decimals: company.decimalPlaces ?? 2, showZero: true })}
          </span>
          <span className="text-[var(--sa-text)]">
            Total Credit:{' '}
            {formatMoney(totalCr, { symbol: company.currencySymbol, decimals: company.decimalPlaces ?? 2, showZero: true })}
          </span>
        </div>
      </div>

      {contextMenu && (
        <DesktopContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={contextMenuItems}
          onClose={() => setContextMenu(null)}
        />
      )}

      {delTarget && (
        <SmartConfirmDialog
          title="Delete Transaction"
          message={`Delete ${delTarget.voucherType} #${delTarget.voucherNo}? This action reverses its ledger and stock effects.`}
          confirmLabel="Delete"
          danger
          onConfirm={async () => {
            const target = delTarget;
            setDelTarget(null);
            await onDeleteVoucher(target);
          }}
          onCancel={() => setDelTarget(null)}
        />
      )}

      {cancelTarget && (
        <SmartConfirmDialog
          title={cancelTarget.isCancelled ? 'Restore Transaction' : 'Cancel Transaction'}
          message={
            cancelTarget.isCancelled
              ? `Restore cancelled ${cancelTarget.voucherType} #${cancelTarget.voucherNo}?`
              : `Mark ${cancelTarget.voucherType} #${cancelTarget.voucherNo} as Cancelled?`
          }
          confirmLabel={cancelTarget.isCancelled ? 'Restore' : 'Mark Cancelled'}
          onConfirm={async () => {
            const target = cancelTarget;
            setCancelTarget(null);
            if (onToggleCancelVoucher) {
              await onToggleCancelVoucher(target);
              flashNotice(target.isCancelled ? 'Transaction restored.' : 'Transaction cancelled.');
            }
          }}
          onCancel={() => setCancelTarget(null)}
        />
      )}
    </div>
  );
}
