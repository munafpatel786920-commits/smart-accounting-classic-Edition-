import { useEffect, useMemo, useRef, useState } from 'react';
import { CheckSquare, ReceiptText, Search, Square, X } from 'lucide-react';
import type { Company, Ledger } from '../types/accounting';
import type { OutstandingRow } from '../utils/accountingEngine';
import { formatDateDisplay, formatMoney, fromMinor, toMinor } from '../utils/money';

export interface SelectedBillAllocation {
  billRef: string;
  amountPaise: number;
}

interface PendingBillsModalProps {
  open: boolean;
  company: Company;
  ledger?: Ledger;
  pendingBills: OutstandingRow[];
  /** Amount already allocated on OTHER rows of the current voucher (keyed by billRef). */
  alreadyAllocated?: Record<string, number>;
  currentBillRef?: string;
  currentAmountPaise?: number;
  onApply: (selected: SelectedBillAllocation[]) => void;
  onClose: () => void;
}

export function PendingBillsModal({
  open,
  company,
  ledger,
  pendingBills,
  alreadyAllocated,
  currentBillRef = '',
  currentAmountPaise = 0,
  onApply,
  onClose,
}: PendingBillsModalProps) {
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const [checkedRefs, setCheckedRefs] = useState<string[]>([]);
  const [settleInputs, setSettleInputs] = useState<Record<string, string>>({});
  const searchRef = useRef<HTMLInputElement>(null);
  const rowRefs = useRef<(HTMLTableRowElement | null)[]>([]);

  const sym = company.currencySymbol || '₹';
  const dec = company.decimalPlaces ?? 2;
  const fmt = (paise: number) =>
    formatMoney(paise, { symbol: sym, decimals: dec, showZero: true });

  const adjustedBills = useMemo(() => {
    return pendingBills
      .map((bill) => {
        const usedElsewhere = alreadyAllocated?.[bill.billRef] || 0;
        const availablePaise = Math.max(0, bill.pendingPaise - usedElsewhere);
        return {
          ...bill,
          usedElsewherePaise: usedElsewhere,
          availablePaise,
        };
      })
      .filter((b) => b.availablePaise > 0 || b.billRef === currentBillRef);
  }, [pendingBills, alreadyAllocated, currentBillRef]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return adjustedBills;
    return adjustedBills.filter(
      (b) =>
        b.billRef.toLowerCase().includes(q) ||
        b.voucherNo.toLowerCase().includes(q) ||
        b.voucherType.toLowerCase().includes(q) ||
        b.date.includes(q)
    );
  }, [adjustedBills, query]);

  const totalPendingPaise = useMemo(
    () => adjustedBills.reduce((sum, b) => sum + b.availablePaise, 0),
    [adjustedBills]
  );

  useEffect(() => {
    if (!open) return;
    setQuery('');
    const nextInputs: Record<string, string> = {};
    for (const b of adjustedBills) {
      const defPaise =
        b.billRef === currentBillRef && currentAmountPaise > 0
          ? currentAmountPaise
          : b.availablePaise > 0
            ? b.availablePaise
            : b.pendingPaise;
      nextInputs[b.billRef] = fromMinor(defPaise).toFixed(dec);
    }
    setSettleInputs(nextInputs);

    if (currentBillRef && adjustedBills.some((b) => b.billRef === currentBillRef)) {
      const foundIdx = adjustedBills.findIndex((b) => b.billRef === currentBillRef);
      setActiveIdx(Math.max(0, foundIdx));
      setCheckedRefs([currentBillRef]);
    } else {
      setActiveIdx(0);
      setCheckedRefs([]);
    }
    const timer = window.setTimeout(() => searchRef.current?.focus(), 25);
    return () => window.clearTimeout(timer);
    // Reset only when modal opens or ledger/bills snapshot changes on open
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, ledger?.id]);

  useEffect(() => {
    if (activeIdx >= filtered.length) {
      setActiveIdx(Math.max(0, filtered.length - 1));
    }
  }, [filtered.length, activeIdx]);

  useEffect(() => {
    if (!open) return;
    rowRefs.current[activeIdx]?.scrollIntoView({ block: 'nearest' });
  }, [activeIdx, open, filtered.length]);

  const getRowAmountPaise = (billRef: string, fallbackPaise: number): number => {
    const raw = settleInputs[billRef];
    if (raw === undefined || raw.trim() === '') return fallbackPaise;
    const parsed = toMinor(raw);
    return parsed > 0 ? parsed : fallbackPaise;
  };

  const toggleCheck = (billRef: string) => {
    setCheckedRefs((prev) =>
      prev.includes(billRef) ? prev.filter((r) => r !== billRef) : [...prev, billRef]
    );
  };

  const applySelection = (refs: string[]) => {
    const billByRef = new Map(adjustedBills.map((b) => [b.billRef, b]));
    const selected: SelectedBillAllocation[] = [];
    for (const ref of refs) {
      const bill = billByRef.get(ref);
      if (!bill) continue;
      const defaultPaise =
        refs.length === 1 && currentAmountPaise > 0 && currentAmountPaise <= (bill.availablePaise || bill.pendingPaise)
          ? currentAmountPaise
          : bill.availablePaise > 0
            ? bill.availablePaise
            : bill.pendingPaise;
      const amtPaise =
        checkedRefs.includes(ref) || refs.length === 1
          ? getRowAmountPaise(ref, defaultPaise)
          : defaultPaise;
      if (amtPaise > 0) {
        selected.push({ billRef: ref, amountPaise: amtPaise });
      }
    }
    if (selected.length > 0) {
      onApply(selected);
    }
  };

  const handleAutoFifo = () => {
    if (currentAmountPaise <= 0 || adjustedBills.length === 0) return;
    let remaining = currentAmountPaise;
    const picked: string[] = [];
    const nextInputs = { ...settleInputs };
    for (const b of adjustedBills) {
      if (remaining <= 0) break;
      const avail = b.availablePaise > 0 ? b.availablePaise : b.pendingPaise;
      if (avail <= 0) continue;
      const take = Math.min(remaining, avail);
      picked.push(b.billRef);
      nextInputs[b.billRef] = fromMinor(take).toFixed(dec);
      remaining -= take;
    }
    setSettleInputs(nextInputs);
    setCheckedRefs(picked);
  };

  const handleSelectAll = () => {
    if (checkedRefs.length === filtered.length && filtered.length > 0) {
      setCheckedRefs([]);
    } else {
      setCheckedRefs(filtered.map((b) => b.billRef));
    }
  };

  const selectedTotalPaise = useMemo(() => {
    const billByRef = new Map(adjustedBills.map((b) => [b.billRef, b]));
    return checkedRefs.reduce((sum, ref) => {
      const b = billByRef.get(ref);
      if (!b) return sum;
      return sum + getRowAmountPaise(ref, b.availablePaise || b.pendingPaise);
    }, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkedRefs, settleInputs, adjustedBills]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      const target = e.target as HTMLElement | null;
      const isAmountInput = target?.dataset?.billAmtInput === '1';

      if (e.key === 'ArrowDown' && !isAmountInput) {
        e.preventDefault();
        e.stopPropagation();
        setActiveIdx((prev) => Math.min(filtered.length - 1, prev + 1));
        return;
      }
      if (e.key === 'ArrowUp' && !isAmountInput) {
        e.preventDefault();
        e.stopPropagation();
        setActiveIdx((prev) => Math.max(0, prev - 1));
        return;
      }
      if (e.key === ' ' && !isAmountInput && target !== searchRef.current) {
        const row = filtered[activeIdx];
        if (row) {
          e.preventDefault();
          e.stopPropagation();
          toggleCheck(row.billRef);
        }
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        if (checkedRefs.length > 0) {
          applySelection(checkedRefs);
        } else if (filtered[activeIdx]) {
          applySelection([filtered[activeIdx].billRef]);
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  if (!open) return null;

  const bucketClass = (bucket: OutstandingRow['bucket']) => {
    if (bucket === '90+') return 'text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800';
    if (bucket === '61-90') return 'text-orange-700 dark:text-orange-300 bg-orange-50 dark:bg-orange-950/40 border-orange-200 dark:border-orange-800';
    if (bucket === '31-60') return 'text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800';
    return 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800';
  };

  return (
    <div
      className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-950/55 p-4 no-print"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="w-full max-w-4xl max-h-[82vh] flex flex-col rounded-[3px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Classic Navy Header */}
        <div className="bg-[var(--sa-navy)] text-white px-4 py-2.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <ReceiptText className="w-4 h-4 shrink-0 text-white/90" />
            <div className="min-w-0">
              <div className="text-[13.5px] font-bold tracking-tight truncate">
                Pending Bills — Agst Ref
              </div>
              <div className="text-[11px] text-white/80 truncate">
                {ledger?.name || 'Selected Ledger'} · {adjustedBills.length} pending bill
                {adjustedBills.length === 1 ? '' : 's'} · Total Pending:{' '}
                <span className="font-mono font-semibold text-white">
                  {fmt(totalPendingPaise)}
                </span>
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-white/85 hover:text-white text-xs px-2 py-0.5 rounded-[2px] border border-white/25 flex items-center gap-1 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
            Esc
          </button>
        </div>

        {/* Filter & Quick Actions Bar */}
        <div className="px-3.5 py-2.5 bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border)] flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-[var(--sa-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActiveIdx(0);
              }}
              placeholder="Search Bill Ref, Voucher No, Date..."
              className="sa-input w-full pl-8 text-[12.5px]"
            />
          </div>
          {currentAmountPaise > 0 && adjustedBills.length > 1 && (
            <button
              type="button"
              onClick={handleAutoFifo}
              className="sa-btn text-[12px] py-1"
              title="Allocate row amount across oldest bills first"
            >
              Auto-FIFO ({fmt(currentAmountPaise)})
            </button>
          )}
          {filtered.length > 0 && (
            <button type="button" onClick={handleSelectAll} className="sa-btn text-[12px] py-1">
              {checkedRefs.length === filtered.length ? 'Clear Selection' : 'Select All'}
            </button>
          )}
        </div>

        {/* Bills Table */}
        <div className="flex-1 overflow-auto min-h-[200px]">
          {filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 px-6 text-center">
              <ReceiptText className="w-8 h-8 text-[var(--sa-muted)] opacity-50 mb-2" />
              <div className="text-[13.5px] font-semibold text-[var(--sa-text)]">
                {adjustedBills.length === 0
                  ? 'No pending bills found for this ledger'
                  : 'No bills match your search'}
              </div>
              <div className="text-[12px] text-[var(--sa-muted)] mt-1 max-w-md">
                {adjustedBills.length === 0
                  ? 'Close this window to type a manual bill reference, or switch the ref type to Advance / On Account.'
                  : 'Clear the search filter to see all pending bills.'}
              </div>
            </div>
          ) : (
            <table className="w-full text-[12.5px] border-collapse">
              <thead className="sticky top-0 z-10 bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] text-[11px] uppercase tracking-wide text-[var(--sa-muted)]">
                <tr>
                  <th className="w-10 px-2.5 py-2 text-center">Pick</th>
                  <th className="px-2.5 py-2 text-left">Bill Ref / Vch</th>
                  <th className="px-2.5 py-2 text-left w-24">Date</th>
                  <th className="px-2.5 py-2 text-center w-20">Age</th>
                  <th className="px-2.5 py-2 text-right w-28">Bill Amt</th>
                  <th className="px-2.5 py-2 text-right w-24">Settled</th>
                  <th className="px-2.5 py-2 text-right w-28">Pending</th>
                  <th className="px-2.5 py-2 text-right w-32">Settle Amt</th>
                  <th className="px-2.5 py-2 text-center w-20">Action</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((bill, idx) => {
                  const isActive = idx === activeIdx;
                  const isChecked = checkedRefs.includes(bill.billRef);
                  const avail = bill.availablePaise > 0 ? bill.availablePaise : bill.pendingPaise;
                  return (
                    <tr
                      key={`${bill.partyLedgerId}_${bill.billRef}_${idx}`}
                      ref={(el) => {
                        rowRefs.current[idx] = el;
                      }}
                      onClick={() => setActiveIdx(idx)}
                      onDoubleClick={() => applySelection([bill.billRef])}
                      className={`border-b border-[var(--sa-border)] cursor-pointer transition-colors ${
                        isActive
                          ? 'bg-[var(--sa-selection,rgba(30,58,138,0.1))]'
                          : isChecked
                            ? 'bg-amber-50/60 dark:bg-amber-950/20'
                            : 'hover:bg-[var(--sa-surface-alt)]/60'
                      }`}
                    >
                      <td
                        className="px-2.5 py-2 text-center"
                        onClick={(e) => {
                          e.stopPropagation();
                          setActiveIdx(idx);
                          toggleCheck(bill.billRef);
                        }}
                      >
                        {isChecked ? (
                          <CheckSquare className="w-4 h-4 mx-auto text-[var(--sa-navy)] dark:text-[var(--sa-primary)]" />
                        ) : (
                          <Square className="w-4 h-4 mx-auto text-[var(--sa-muted)]" />
                        )}
                      </td>
                      <td className="px-2.5 py-2">
                        <div className="font-mono font-semibold text-[var(--sa-text)]">
                          {bill.billRef}
                        </div>
                        <div className="text-[11px] text-[var(--sa-muted)]">
                          {bill.voucherType}
                          {bill.voucherNo && bill.voucherNo !== bill.billRef
                            ? ` · #${bill.voucherNo}`
                            : ''}
                        </div>
                      </td>
                      <td className="px-2.5 py-2 font-mono text-[12px] text-[var(--sa-muted)] whitespace-nowrap">
                        {bill.voucherNo === 'Opening' ? 'Opening' : formatDateDisplay(bill.date)}
                      </td>
                      <td className="px-2.5 py-2 text-center">
                        <span
                          className={`inline-block px-1.5 py-0.5 text-[10.5px] font-mono font-semibold rounded-[2px] border ${bucketClass(
                            bill.bucket
                          )}`}
                        >
                          {bill.voucherNo === 'Opening' ? 'OB' : `${bill.ageDays}d`}
                        </span>
                      </td>
                      <td className="px-2.5 py-2 text-right font-mono tabular-nums text-[var(--sa-muted)]">
                        {fmt(bill.totalPaise)}
                      </td>
                      <td className="px-2.5 py-2 text-right font-mono tabular-nums text-[var(--sa-muted)]">
                        {bill.settledPaise > 0 ? fmt(bill.settledPaise) : '—'}
                      </td>
                      <td className="px-2.5 py-2 text-right font-mono tabular-nums font-bold text-[var(--sa-navy)] dark:text-[var(--sa-primary)]">
                        <div>{fmt(avail)}</div>
                        {bill.usedElsewherePaise > 0 && (
                          <div className="text-[10px] font-normal text-amber-700 dark:text-amber-300">
                            {fmt(bill.usedElsewherePaise)} in voucher
                          </div>
                        )}
                      </td>
                      <td
                        className="px-2.5 py-1.5 text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          data-bill-amt-input="1"
                          type="number"
                          step="0.01"
                          min="0"
                          value={settleInputs[bill.billRef] ?? fromMinor(avail).toFixed(dec)}
                          onChange={(e) => {
                            const val = e.target.value;
                            setSettleInputs((prev) => ({ ...prev, [bill.billRef]: val }));
                            if (!checkedRefs.includes(bill.billRef)) {
                              setCheckedRefs((prev) => [...prev, bill.billRef]);
                            }
                          }}
                          className="sa-input w-28 text-right font-mono text-[12px] py-1 px-1.5"
                        />
                      </td>
                      <td
                        className="px-2.5 py-1.5 text-center"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => applySelection([bill.billRef])}
                          className="sa-btn text-[11.5px] py-0.5 px-2"
                        >
                          Use
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-2.5 bg-[var(--sa-surface-alt)] border-t border-[var(--sa-border)] flex flex-wrap items-center justify-between gap-2">
          <div className="text-[11.5px] text-[var(--sa-muted)]">
            {checkedRefs.length > 0 ? (
              <span className="text-[var(--sa-text)] font-medium">
                {checkedRefs.length} bill{checkedRefs.length === 1 ? '' : 's'} selected · Total:{' '}
                <span className="font-mono font-bold text-[var(--sa-navy)] dark:text-[var(--sa-primary)]">
                  {fmt(selectedTotalPaise)}
                </span>
                {checkedRefs.length > 1 && ' (splits into multiple rows)'}
              </span>
            ) : (
              <span>↑↓ Navigate · Space Multi-select · Enter Apply · Double-click row</span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} className="sa-btn">
              Cancel
            </button>
            <button
              type="button"
              disabled={filtered.length === 0 && checkedRefs.length === 0}
              onClick={() => {
                if (checkedRefs.length > 0) {
                  applySelection(checkedRefs);
                } else if (filtered[activeIdx]) {
                  applySelection([filtered[activeIdx].billRef]);
                }
              }}
              className="sa-btn-primary"
            >
              {checkedRefs.length > 1
                ? `Apply ${checkedRefs.length} Bills (Enter)`
                : 'Apply Bill (Enter)'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
