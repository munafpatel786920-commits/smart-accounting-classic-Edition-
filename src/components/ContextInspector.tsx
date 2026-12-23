import { useMemo } from 'react';
import {
  X,
  User,
  Package,
  Receipt,
  AlertTriangle,
  ArrowUpRight,
  Clock,
  BookOpen,
} from 'lucide-react';
import type { Company, CompanyDataset, ScreenId } from '../types/accounting';
import type { NavOptions, VoucherInspectorContext, WorkspaceTab } from '../types/workspace';
import {
  computeLedgerBalances,
  computeLedgerMovements,
  computeOutstandings,
  computeStockSummary,
} from '../utils/accountingEngine';
import { formatDateDisplay, formatDrCr, formatMoney } from '../utils/money';

export function ContextInspector({
  open,
  onClose,
  company,
  dataset,
  activeTab,
  fromDate,
  toDate,
  voucherContext,
  onNavigate,
}: {
  open: boolean;
  onClose: () => void;
  company: Company | null;
  dataset: CompanyDataset;
  activeTab: WorkspaceTab | null;
  fromDate: string;
  toDate: string;
  voucherContext: VoucherInspectorContext | null;
  onNavigate: (screen: ScreenId, opts?: NavOptions) => void;
}) {
  const sym = company?.currencySymbol || '₹';
  const dec = company?.decimalPlaces ?? 2;
  const fmt = (m: number) => formatMoney(m, { symbol: sym, decimals: dec, showZero: true });

  const ledgerBalances = useMemo(() => {
    if (!company) return [];
    return computeLedgerBalances(dataset, fromDate, toDate);
  }, [company, dataset, fromDate, toDate]);

  const stockRows = useMemo(() => {
    if (!company) return [];
    return computeStockSummary(dataset, fromDate, toDate);
  }, [company, dataset, fromDate, toDate]);

  const receivables = useMemo(() => {
    if (!company) return [];
    return computeOutstandings(dataset, 'receivables', toDate);
  }, [company, dataset, toDate]);

  const payables = useMemo(() => {
    if (!company) return [];
    return computeOutstandings(dataset, 'payables', toDate);
  }, [company, dataset, toDate]);

  const activeParty = useMemo(() => {
    const pid =
      activeTab?.screen === 'voucher_entry' && voucherContext?.tabId === activeTab.id
        ? voucherContext.partyLedgerId
        : activeTab?.screen === 'report_ledger'
        ? activeTab.ledgerId
        : undefined;
    if (!pid) return null;
    const ledger = dataset.ledgers.find((l) => l.id === pid);
    if (!ledger) return null;
    const balRow = ledgerBalances.find((b) => b.ledger.id === pid);
    const movements = company
      ? computeLedgerMovements(pid, dataset, fromDate, toDate).movements.slice(-4).reverse()
      : [];
    return { ledger, closingSignedDr: balRow?.closingSignedDr ?? 0, movements };
  }, [activeTab, company, dataset, fromDate, ledgerBalances, toDate, voucherContext]);

  const activeStockItem = useMemo(() => {
    const sid =
      activeTab?.screen === 'voucher_entry' && voucherContext?.tabId === activeTab.id
        ? voucherContext.selectedStockItemId
        : undefined;
    if (!sid) return null;
    return stockRows.find((r) => r.item.id === sid) || null;
  }, [activeTab, stockRows, voucherContext]);

  if (!open) return null;

  const isVoucherScreen = activeTab?.screen === 'voucher_entry';
  const lowStockItems = stockRows.filter((s) => s.isLowStock || s.isNegative).slice(0, 5);
  const totalRec = receivables.reduce((s, r) => s + r.pendingPaise, 0);
  const totalPay = payables.reduce((s, p) => s + p.pendingPaise, 0);

  return (
    <aside
      aria-label="Context Inspector"
      className="w-[300px] shrink-0 border-l border-[var(--sa-border)] bg-[var(--sa-surface)] flex flex-col h-full overflow-hidden no-print"
    >
      <div className="sa-section-head shrink-0">
        <div className="min-w-0">
          <div className="truncate">Context Inspector</div>
          <div className="text-[12px] font-normal text-[var(--sa-muted)] truncate">
            {activeTab?.title || 'Workspace'}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          title="Hide Inspector"
          className="p-1 rounded-[2px] text-[var(--sa-muted)] hover:text-[var(--sa-text)] hover:bg-[var(--sa-surface-hover)] cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-4">
        {!company ? (
          <div className="text-sm text-[var(--sa-muted)]">
            Select or create a company to view live ledger, stock, and transaction context.
          </div>
        ) : (
          <>
            {isVoucherScreen && voucherContext && voucherContext.tabId === activeTab?.id && (
              <section className="sa-card overflow-hidden">
                <div className="sa-section-head">
                  <span className="flex items-center gap-1.5">
                    <Receipt className="w-3.5 h-3.5 text-[var(--sa-accent-text)]" />
                    <span>Transaction Totals</span>
                  </span>
                </div>
                <div className="p-3 space-y-2 text-[13.5px]">
                  <div className="flex justify-between gap-2">
                    <span className="text-[var(--sa-muted)]">Type</span>
                    <span className="font-semibold text-[var(--sa-text)]">{voucherContext.voucherType}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-[var(--sa-muted)]">Lines</span>
                    <span className="font-mono tabular-nums">{voucherContext.lineCount}</span>
                  </div>
                  {voucherContext.mode === 'inventory' && (
                    <>
                      <div className="flex justify-between gap-2">
                        <span className="text-[var(--sa-muted)]">Taxable</span>
                        <span className="font-mono tabular-nums">{fmt(voucherContext.taxableTotalPaise)}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-[var(--sa-muted)]">GST Total</span>
                        <span className="font-mono tabular-nums">{fmt(voucherContext.taxTotalPaise)}</span>
                      </div>
                    </>
                  )}
                  <div className="pt-2 border-t border-[var(--sa-border)] flex justify-between gap-2 font-bold">
                    <span>Net Total</span>
                    <span className="font-mono tabular-nums text-[var(--sa-accent-text)]">
                      {fmt(voucherContext.netTotalPaise || voucherContext.debitTotalPaise)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2 text-[12.5px]">
                    <span className="text-[var(--sa-muted)]">Status</span>
                    <span
                      className={
                        voucherContext.isBalanced
                          ? 'text-[var(--sa-success)] font-semibold'
                          : 'text-[var(--sa-warning)] font-semibold'
                      }
                    >
                      {voucherContext.isBalanced ? 'Balanced (Dr = Cr)' : 'Unbalanced'}
                    </span>
                  </div>
                </div>
              </section>
            )}

            {activeParty && (
              <section className="sa-card overflow-hidden">
                <div className="sa-section-head">
                  <span className="flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5 text-[var(--sa-accent-text)]" />
                    <span>Account Context</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => onNavigate('report_ledger', { ledgerId: activeParty.ledger.id })}
                    className="text-[12px] font-semibold text-[var(--sa-accent-text)] hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                  >
                    <span>Ledger</span>
                    <ArrowUpRight className="w-3 h-3" />
                  </button>
                </div>
                <div className="p-3 space-y-2 text-[13.5px]">
                  <div>
                    <div className="font-bold text-[var(--sa-text)]">{activeParty.ledger.name}</div>
                    <div className="text-[12px] text-[var(--sa-muted)]">{activeParty.ledger.underGroupName}</div>
                  </div>
                  <div className="pt-2 border-t border-[var(--sa-border)] flex justify-between items-baseline gap-2">
                    <span className="text-[var(--sa-muted)]">Closing Balance</span>
                    <span className="font-mono font-bold tabular-nums text-[var(--sa-text)]">
                      {formatDrCr(activeParty.closingSignedDr, { symbol: sym, decimals: dec, showZero: true })}
                    </span>
                  </div>
                  {activeParty.ledger.gstin && (
                    <div className="flex justify-between gap-2 text-[12.5px]">
                      <span className="text-[var(--sa-muted)]">GSTIN</span>
                      <span className="font-mono">{activeParty.ledger.gstin}</span>
                    </div>
                  )}
                  {activeParty.movements.length > 0 && (
                    <div className="pt-2 border-t border-[var(--sa-border)] space-y-1">
                      <div className="text-[12px] font-semibold text-[var(--sa-muted)] flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        <span>Recent Activity</span>
                      </div>
                      {activeParty.movements.map((m, idx) => (
                        <div key={`${m.voucherId}_${idx}`} className="flex justify-between text-[12.5px]">
                          <span className="truncate pr-2">
                            {m.voucherType} #{m.voucherNo} ({formatDateDisplay(m.date, company.dateFormat)})
                          </span>
                          <span className="font-mono tabular-nums shrink-0">
                            {m.debitPaise > 0 ? `${fmt(m.debitPaise)} Dr` : `${fmt(m.creditPaise)} Cr`}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>
            )}

            {activeStockItem && (
              <section className="sa-card overflow-hidden">
                <div className="sa-section-head">
                  <span className="flex items-center gap-1.5">
                    <Package className="w-3.5 h-3.5 text-[var(--sa-accent-text)]" />
                    <span>Item Stock</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => onNavigate('report_stock_ledger', { reportTab: activeStockItem.item.id })}
                    className="text-[12px] font-semibold text-[var(--sa-accent-text)] hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                  >
                    <span>Card</span>
                    <ArrowUpRight className="w-3 h-3" />
                  </button>
                </div>
                <div className="p-3 space-y-1.5 text-[13.5px]">
                  <div className="font-bold text-[var(--sa-text)]">{activeStockItem.item.name}</div>
                  <div className="flex justify-between gap-2">
                    <span className="text-[var(--sa-muted)]">Available</span>
                    <span className="font-mono font-bold tabular-nums">
                      {activeStockItem.closingQty} {activeStockItem.item.unitSymbol}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2 text-[12.5px]">
                    <span className="text-[var(--sa-muted)]">Sales / Purchase</span>
                    <span className="font-mono tabular-nums">
                      {fmt(activeStockItem.item.salesRatePaise)} / {fmt(activeStockItem.item.purchaseRatePaise)}
                    </span>
                  </div>
                </div>
              </section>
            )}

            <section className="sa-card overflow-hidden">
              <div className="sa-section-head">
                <span className="flex items-center gap-1.5">
                  <BookOpen className="w-3.5 h-3.5 text-[var(--sa-accent-text)]" />
                  <span>Outstandings</span>
                </span>
              </div>
              <div className="divide-y divide-[var(--sa-border)] text-[13.5px]">
                <button
                  type="button"
                  onClick={() => onNavigate('report_outstanding', { reportTab: 'receivables' })}
                  className="w-full px-3 py-2 flex items-center justify-between hover:bg-[var(--sa-surface-hover)] text-left cursor-pointer"
                >
                  <span className="text-[var(--sa-muted)]">Receivables ({receivables.length})</span>
                  <span className="font-mono font-bold tabular-nums text-[var(--sa-accent-text)]">
                    {fmt(totalRec)}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('report_outstanding', { reportTab: 'payables' })}
                  className="w-full px-3 py-2 flex items-center justify-between hover:bg-[var(--sa-surface-hover)] text-left cursor-pointer"
                >
                  <span className="text-[var(--sa-muted)]">Payables ({payables.length})</span>
                  <span className="font-mono font-bold tabular-nums text-[var(--sa-danger)]">
                    {fmt(totalPay)}
                  </span>
                </button>
              </div>
            </section>

            {lowStockItems.length > 0 && (
              <section className="sa-card overflow-hidden">
                <div className="sa-section-head text-[var(--sa-warning)]">
                  <span className="flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    <span>Low Stock</span>
                  </span>
                </div>
                <div className="divide-y divide-[var(--sa-border)] text-[13px]">
                  {lowStockItems.map((s) => (
                    <button
                      key={s.item.id}
                      type="button"
                      onClick={() => onNavigate('report_stock_ledger', { reportTab: s.item.id })}
                      className="w-full px-3 py-2 flex items-center justify-between hover:bg-[var(--sa-surface-hover)] text-left cursor-pointer"
                    >
                      <span className="truncate pr-2 text-[var(--sa-text)]">{s.item.name}</span>
                      <span className="font-mono font-semibold tabular-nums text-[var(--sa-warning)] shrink-0">
                        {s.closingQty} {s.item.unitSymbol}
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
