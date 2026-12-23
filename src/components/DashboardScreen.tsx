import { useEffect, useMemo, useState } from 'react';
import type { Company, CompanyDataset, ScreenId, Voucher } from '../types/accounting';
import type { NavOptions } from '../types/workspace';
import {
  computeBalanceSheet,
  computeGstSummary,
  computeOutstandings,
  computeProfitAndLoss,
  computeRatios,
  computeStockSummary,
  isPostingVoucher,
} from '../utils/accountingEngine';
import { isGroupDescendant } from '../utils/constants';
import { exportRowsToExcel } from '../utils/exportUtils';
import { formatDateDisplay, formatDrCr, formatMoney } from '../utils/money';
import {
  DesktopContextMenu,
  SortableTh,
  loadRecentReports,
  type ContextMenuItem,
} from './DesktopControls';

interface DashboardScreenProps {
  company: Company;
  dataset: CompanyDataset;
  fromDate: string;
  toDate: string;
  currentDate?: string;
  isActive?: boolean;
  onNavigate: (screen: ScreenId, opts?: NavOptions) => void;
  onBack?: () => void;
}

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function buildMonthSeries(fromDate: string, toDate: string) {
  const start = new Date(`${fromDate}T00:00:00`);
  const end = new Date(`${toDate}T00:00:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end) {
    return [] as { key: string; label: string }[];
  }
  const months: { key: string; label: string }[] = [];
  const cur = new Date(start.getFullYear(), start.getMonth(), 1);
  const last = new Date(end.getFullYear(), end.getMonth(), 1);
  let guard = 0;
  while (cur <= last && guard < 12) {
    const y = cur.getFullYear();
    const m = cur.getMonth();
    const key = `${y}-${String(m + 1).padStart(2, '0')}`;
    months.push({ key, label: `${MONTH_SHORT[m]} ${String(y).slice(2)}` });
    cur.setMonth(cur.getMonth() + 1);
    guard += 1;
  }
  return months;
}

function formatCompactAxis(paise: number, sym: string): string {
  const abs = Math.abs(paise) / 100;
  if (abs >= 10000000) return `${sym}${(abs / 10000000).toFixed(1)}Cr`;
  if (abs >= 100000) return `${sym}${(abs / 100000).toFixed(1)}L`;
  if (abs >= 1000) return `${sym}${(abs / 1000).toFixed(0)}k`;
  return `${sym}${Math.round(abs)}`;
}

export function DashboardScreen({
  company,
  dataset,
  fromDate,
  toDate,
  currentDate,
  isActive = true,
  onNavigate,
}: DashboardScreenProps) {
  const sym = company.currencySymbol || '₹';
  const dec = company.decimalPlaces ?? 2;
  const fmt = (m: number, showZero = true) => formatMoney(m, { symbol: sym, decimals: dec, showZero });

  const [osView, setOsView] = useState<'receivables' | 'payables'>('receivables');
  const [txSortKey, setTxSortKey] = useState<string>('date');
  const [txSortDir, setTxSortDir] = useState<'asc' | 'desc'>('desc');
  const [selTxIdx, setSelTxIdx] = useState(0);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; v: Voucher } | null>(null);

  const pnl = useMemo(() => computeProfitAndLoss(dataset, fromDate, toDate), [dataset, fromDate, toDate]);
  const bs = useMemo(() => computeBalanceSheet(dataset, fromDate, toDate), [dataset, fromDate, toDate]);
  const ratios = useMemo(() => computeRatios(dataset, fromDate, toDate), [dataset, fromDate, toDate]);
  const stockRows = useMemo(() => computeStockSummary(dataset, fromDate, toDate), [dataset, fromDate, toDate]);
  const gst = useMemo(() => computeGstSummary(dataset, fromDate, toDate), [dataset, fromDate, toDate]);
  const receivables = useMemo(() => computeOutstandings(dataset, 'receivables', toDate), [dataset, toDate]);
  const payables = useMemo(() => computeOutstandings(dataset, 'payables', toDate), [dataset, toDate]);
  const recentReports = useMemo(() => loadRecentReports(), [isActive]);

  const periodVouchers = useMemo(
    () => dataset.vouchers.filter((v) => isPostingVoucher(v) && v.date >= fromDate && v.date <= toDate),
    [dataset.vouchers, fromDate, toDate]
  );

  const salesCount = periodVouchers.filter((v) => v.voucherType === 'Sales').length;
  const purchaseCount = periodVouchers.filter((v) => v.voucherType === 'Purchase').length;

  const cashRows = useMemo(
    () => bs.currentAssets.rows.filter((r) => isGroupDescendant(r.groupId, 'grp_cash', dataset.groups)),
    [bs.currentAssets.rows, dataset.groups]
  );
  const bankRows = useMemo(
    () => bs.currentAssets.rows.filter((r) => isGroupDescendant(r.groupId, 'grp_bank', dataset.groups)),
    [bs.currentAssets.rows, dataset.groups]
  );
  const cashBalanceSigned = cashRows.reduce((s, r) => s + r.closingSignedDr, 0);
  const bankBalanceSigned = bankRows.reduce((s, r) => s + r.closingSignedDr, 0);
  const totalLiquiditySigned = cashBalanceSigned + bankBalanceSigned;

  // Monthly Sales vs Purchases Series for the Classic Bar Chart
  const monthlyData = useMemo(() => {
    const base = buildMonthSeries(fromDate, toDate);
    const map = new Map<string, { sales: number; purchases: number }>();
    for (const m of base) map.set(m.key, { sales: 0, purchases: 0 });
    for (const v of periodVouchers) {
      const key = v.date.slice(0, 7);
      const bucket = map.get(key);
      if (!bucket) continue;
      const amt = v.totalDebitPaise || v.totalCreditPaise || 0;
      if (v.voucherType === 'Sales') bucket.sales += amt;
      else if (v.voucherType === 'Purchase') bucket.purchases += amt;
    }
    return base.map((m) => {
      const b = map.get(m.key) || { sales: 0, purchases: 0 };
      return { ...m, sales: b.sales, purchases: b.purchases };
    });
  }, [fromDate, periodVouchers, toDate]);

  const maxMonthlyVal = useMemo(() => {
    let max = 0;
    for (const m of monthlyData) {
      if (m.sales > max) max = m.sales;
      if (m.purchases > max) max = m.purchases;
    }
    return max;
  }, [monthlyData]);

  const handleSortTx = (key: string) => {
    if (txSortKey === key) setTxSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setTxSortKey(key);
      setTxSortDir(key === 'date' ? 'desc' : 'asc');
    }
  };

  const recentVouchers = useMemo(() => {
    const sorted = [...dataset.vouchers].sort((a, b) => {
      let cmp = 0;
      if (txSortKey === 'voucherType') cmp = a.voucherType.localeCompare(b.voucherType);
      else if (txSortKey === 'voucherNo') cmp = a.voucherNo.localeCompare(b.voucherNo);
      else if (txSortKey === 'party') {
        const pa = a.partyLedgerName || a.entries[0]?.ledgerName || a.narration || '';
        const pb = b.partyLedgerName || b.entries[0]?.ledgerName || b.narration || '';
        cmp = pa.localeCompare(pb);
      } else if (txSortKey === 'amount') {
        cmp = (a.totalDebitPaise || a.totalCreditPaise) - (b.totalDebitPaise || b.totalCreditPaise);
      } else {
        cmp = a.date === b.date ? a.voucherNo.localeCompare(b.voucherNo) : a.date.localeCompare(b.date);
      }
      return txSortDir === 'asc' ? cmp : -cmp;
    });
    return sorted.slice(0, 10);
  }, [dataset.vouchers, txSortDir, txSortKey]);

  const lowStockAlerts = useMemo(
    () => stockRows.filter((s) => s.isLowStock || s.isNegative),
    [stockRows]
  );

  const unreconciledBankCount = useMemo(
    () => dataset.bankReconciliations.filter((b) => !b.reconciled).length,
    [dataset.bankReconciliations]
  );

  const totalReceivablePaise = receivables.reduce((s, r) => s + r.pendingPaise, 0);
  const totalPayablePaise = payables.reduce((s, p) => s + p.pendingPaise, 0);
  const activeOutstandings = osView === 'receivables' ? receivables : payables;

  const exportOverviewExcel = () => {
    exportRowsToExcel(
      [
        { Metric: 'Company', Value: company.name },
        { Metric: 'Total Sales', Value: pnl.salesTotal / 100 },
        { Metric: 'Total Purchases', Value: pnl.purchaseTotal / 100 },
        { Metric: 'Cash Balance', Value: cashBalanceSigned / 100 },
        { Metric: 'Bank Balance', Value: bankBalanceSigned / 100 },
        { Metric: 'Receivables', Value: totalReceivablePaise / 100 },
        { Metric: 'Payables', Value: totalPayablePaise / 100 },
        { Metric: 'Net GST Liability', Value: gst.netTotalPayable / 100 },
        { Metric: 'Gross Profit', Value: pnl.grossProfit / 100 },
        { Metric: 'Net Profit / Loss', Value: pnl.netProfit / 100 },
        { Metric: 'Closing Stock Value', Value: bs.closingStockPaise / 100 },
      ],
      'ClassicDashboard',
      `${company.name}_Dashboard_${fromDate}`
    );
  };

  useEffect(() => {
    if (!isActive) return;
    const onExport = () => exportOverviewExcel();
    const onEdit = () => {
      const target = recentVouchers[selTxIdx];
      if (target) {
        onNavigate('voucher_entry', { voucherType: target.voucherType, voucher: target, forceNewTab: true });
      }
    };
    window.addEventListener('sa-export-request', onExport);
    window.addEventListener('ca-export-request', onExport);
    window.addEventListener('sa-edit-active', onEdit);
    return () => {
      window.removeEventListener('sa-export-request', onExport);
      window.removeEventListener('ca-export-request', onExport);
      window.removeEventListener('sa-edit-active', onEdit);
    };
  });

  useEffect(() => {
    if (!isActive) return;
    const onKey = (e: KeyboardEvent) => {
      if (ctxMenu) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (e.key === 'ArrowDown' && recentVouchers.length > 0) {
        e.preventDefault();
        setSelTxIdx((i) => Math.min(recentVouchers.length - 1, i + 1));
      } else if (e.key === 'ArrowUp' && recentVouchers.length > 0) {
        e.preventDefault();
        setSelTxIdx((i) => Math.max(0, i - 1));
      } else if (e.key === 'Enter' && recentVouchers[selTxIdx] && tag !== 'BUTTON' && tag !== 'A') {
        e.preventDefault();
        const v = recentVouchers[selTxIdx];
        onNavigate('voucher_entry', { voucherType: v.voucherType, voucher: v, forceNewTab: true });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ctxMenu, isActive, onNavigate, recentVouchers, selTxIdx]);

  const txContextItems: ContextMenuItem[] = ctxMenu
    ? [
        {
          id: 'open',
          label: 'Open / Edit Voucher',
          shortcut: 'Ctrl+E',
          onSelect: () => onNavigate('voucher_entry', { voucherType: ctxMenu.v.voucherType, voucher: ctxMenu.v, forceNewTab: true }),
        },
        ...(ctxMenu.v.partyLedgerId || ctxMenu.v.entries[0]?.ledgerId
          ? [
              {
                id: 'ledger',
                label: 'View Account Statement',
                onSelect: () =>
                  onNavigate('report_ledger', {
                    ledgerId: ctxMenu.v.partyLedgerId || ctxMenu.v.entries[0]?.ledgerId,
                  }),
              },
            ]
          : []),
        {
          id: 'daybook',
          label: 'Open in Day Book',
          dividerBefore: true,
          onSelect: () => onNavigate('day_book'),
        },
      ]
    : [];

  const summaryKpis = [
    {
      label: 'Total Sales',
      value: fmt(pnl.salesTotal),
      sub: `${salesCount} invoice${salesCount === 1 ? '' : 's'} posted`,
      valCls: 'text-[var(--sa-navy)] dark:text-[var(--sa-primary)]',
      onClick: () => onNavigate('report_register', { registerType: 'Sales' }),
    },
    {
      label: 'Total Purchases',
      value: fmt(pnl.purchaseTotal),
      sub: `${purchaseCount} bill${purchaseCount === 1 ? '' : 's'} posted`,
      valCls: 'text-[var(--sa-text)]',
      onClick: () => onNavigate('report_register', { registerType: 'Purchase' }),
    },
    {
      label: 'Cash & Bank',
      value: formatDrCr(totalLiquiditySigned, { symbol: sym, decimals: dec, showZero: true }),
      sub: `${cashRows.length} cash · ${bankRows.length} bank`,
      valCls: 'text-[var(--sa-accent-text)]',
      onClick: () => onNavigate('report_cash_bank', { reportTab: 'bank' }),
    },
    {
      label: pnl.netProfit >= 0 ? 'Net Profit' : 'Net Loss',
      value: fmt(Math.abs(pnl.netProfit)),
      sub: `Margin ${ratios.netProfitMargin.toFixed(1)}%`,
      valCls: pnl.netProfit >= 0 ? 'text-[var(--sa-success)]' : 'text-[var(--sa-danger)]',
      onClick: () => onNavigate('report_pnl'),
    },
    {
      label: 'Receivables',
      value: fmt(totalReceivablePaise),
      sub: `${receivables.length} pending bill${receivables.length === 1 ? '' : 's'}`,
      valCls: 'text-[var(--sa-text)]',
      onClick: () => onNavigate('report_outstanding', { reportTab: 'receivables' }),
    },
    {
      label: 'Payables',
      value: fmt(totalPayablePaise),
      sub: `${payables.length} pending bill${payables.length === 1 ? '' : 's'}`,
      valCls: 'text-[var(--sa-text)]',
      onClick: () => onNavigate('report_outstanding', { reportTab: 'payables' }),
    },
  ];

  const totalBarBase = Math.max(1, maxMonthlyVal);
  const directIndirectMax = Math.max(
    1,
    pnl.salesTotal,
    pnl.purchaseTotal,
    Math.abs(pnl.grossProfit),
    Math.abs(pnl.netProfit)
  );

  return (
    <div className="h-full overflow-y-auto bg-[var(--sa-bg)] p-3.5 sm:p-4 print-surface">
      <div className="w-full space-y-3.5">
        {/* Classic Dashboard Header Bar */}
        <section className="sa-card px-4 py-2.5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5">
          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <h1 className="font-display text-lg font-bold text-[var(--sa-text)]">
              {company.name} — Dashboard
            </h1>
            <div className="text-[13px] text-[var(--sa-muted)] flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono tabular-nums">
              <span>
                FY {formatDateDisplay(company.fyStart, company.dateFormat)} – {formatDateDisplay(company.fyEnd, company.dateFormat)}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Period {formatDateDisplay(fromDate, company.dateFormat)} – {formatDateDisplay(toDate, company.dateFormat)}
              </span>
              {currentDate && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Entry {formatDateDisplay(currentDate, company.dateFormat)}</span>
                </>
              )}
              {company.gstin && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>GSTIN {company.gstin}</span>
                </>
              )}
            </div>
          </div>
        </section>

        {/* Classic 6-Cell Unified Accounting Summary Strip */}
        <section aria-label="Financial Summary Metrics" className="sa-card overflow-hidden">
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 divide-y md:divide-y-0 md:divide-x divide-[var(--sa-border)]">
            {summaryKpis.map((kpi) => (
              <button
                key={kpi.label}
                type="button"
                onClick={kpi.onClick}
                className="p-3.5 text-left hover:bg-[var(--sa-select-bg)]/60 transition-colors cursor-pointer flex flex-col justify-between gap-1.5 min-w-0"
              >
                <span className="text-[12.5px] font-semibold text-[var(--sa-muted)] truncate">
                  {kpi.label}
                </span>
                <span className={`font-mono text-[17px] font-bold tabular-nums leading-tight truncate ${kpi.valCls}`}>
                  {kpi.value}
                </span>
                <span className="text-[12px] text-[var(--sa-muted)] font-mono tabular-nums truncate">
                  {kpi.sub}
                </span>
              </button>
            ))}
          </div>
        </section>

        {/* Main Balanced Classic Dashboard Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-start">
          {/* Left 8 Columns: Monthly Movement Chart + Recent Transactions + Pending Bills */}
          <div className="lg:col-span-8 space-y-3.5 min-w-0">
            {/* Monthly Sales vs Purchases Classic Bar Chart */}
            <section className="sa-card overflow-hidden">
              <div className="sa-section-head">
                <span>Monthly Sales &amp; Purchases Overview</span>
                <div className="flex items-center gap-3 text-[12px] font-medium text-[var(--sa-text-secondary)]">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 bg-[var(--sa-navy)] dark:bg-[var(--sa-primary)] inline-block rounded-[1px]" />
                    Sales
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 bg-[var(--sa-accent)] inline-block rounded-[1px]" />
                    Purchases
                  </span>
                </div>
              </div>

              <div className="p-3.5">
                {monthlyData.length === 0 ? (
                  <div className="py-10 text-center text-[13.5px] text-[var(--sa-muted)]">
                    Select a valid accounting period to inspect monthly sales and purchase trends.
                  </div>
                ) : (
                  <div>
                    <div className="flex gap-2">
                      {/* Y-axis labels */}
                      <div className="w-16 shrink-0 flex flex-col justify-between text-right text-[11px] font-mono text-[var(--sa-muted)] tabular-nums h-44 pb-5">
                        <span>{formatCompactAxis(maxMonthlyVal, sym)}</span>
                        <span>{formatCompactAxis(Math.round(maxMonthlyVal * 0.5), sym)}</span>
                        <span>{sym}0</span>
                      </div>

                      {/* Bar Plot Area */}
                      <div className="flex-1 min-w-0 overflow-x-auto">
                        <div className="min-w-[420px] relative">
                          {/* Subtle horizontal guide lines */}
                          <div className="absolute inset-x-0 top-0 h-[156px] flex flex-col justify-between pointer-events-none">
                            <div className="border-t border-dashed border-[var(--sa-border)]" />
                            <div className="border-t border-dashed border-[var(--sa-border)]" />
                            <div className="border-t border-[var(--sa-border-strong)]" />
                          </div>

                          <div className="relative flex items-end justify-between gap-1.5 h-44">
                            {monthlyData.map((m) => {
                              const sH = maxMonthlyVal > 0 ? Math.max(m.sales > 0 ? 3 : 0, Math.round((m.sales / totalBarBase) * 148)) : 0;
                              const pH = maxMonthlyVal > 0 ? Math.max(m.purchases > 0 ? 3 : 0, Math.round((m.purchases / totalBarBase) * 148)) : 0;
                              return (
                                <div key={m.key} className="flex-1 flex flex-col items-center gap-1 min-w-[28px]">
                                  <div className="w-full flex items-end justify-center gap-[3px] h-[156px]">
                                    <div
                                      title={`${m.label} Sales: ${fmt(m.sales)}`}
                                      style={{ height: `${sH}px` }}
                                      className="w-2.5 sm:w-3.5 bg-[var(--sa-navy)] dark:bg-[var(--sa-primary)] rounded-t-[1px] hover:opacity-85 transition-opacity"
                                    />
                                    <div
                                      title={`${m.label} Purchases: ${fmt(m.purchases)}`}
                                      style={{ height: `${pH}px` }}
                                      className="w-2.5 sm:w-3.5 bg-[var(--sa-accent)] rounded-t-[1px] hover:opacity-85 transition-opacity"
                                    />
                                  </div>
                                  <span className="text-[11px] font-mono text-[var(--sa-muted)] whitespace-nowrap">
                                    {m.label}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    </div>

                    {maxMonthlyVal === 0 && (
                      <div className="mt-2 text-center text-[12.5px] text-[var(--sa-muted)] border-t border-[var(--sa-border)] pt-2">
                        No Sales or Purchase vouchers posted in this period yet. Post an invoice to populate monthly bars.
                      </div>
                    )}
                  </div>
                )}

                {/* Compact Profit & Performance Horizontal Breakdown */}
                <div className="mt-3.5 pt-3 border-t border-[var(--sa-border)] grid grid-cols-1 sm:grid-cols-4 gap-3 text-[13px]">
                  {[
                    {
                      label: 'Sales Revenue',
                      amt: pnl.salesTotal,
                      cls: 'bg-[var(--sa-navy)] dark:bg-[var(--sa-primary)]',
                      onClick: () => onNavigate('report_register', { registerType: 'Sales' }),
                    },
                    {
                      label: 'Purchases',
                      amt: pnl.purchaseTotal,
                      cls: 'bg-[var(--sa-accent)]',
                      onClick: () => onNavigate('report_register', { registerType: 'Purchase' }),
                    },
                    {
                      label: pnl.grossProfit >= 0 ? 'Gross Profit' : 'Gross Loss',
                      amt: pnl.grossProfit,
                      cls: pnl.grossProfit >= 0 ? 'bg-[var(--sa-success)]' : 'bg-[var(--sa-danger)]',
                      onClick: () => onNavigate('report_pnl'),
                    },
                    {
                      label: pnl.netProfit >= 0 ? 'Net Profit' : 'Net Loss',
                      amt: pnl.netProfit,
                      cls: pnl.netProfit >= 0 ? 'bg-[var(--sa-success)]' : 'bg-[var(--sa-danger)]',
                      onClick: () => onNavigate('report_pnl'),
                    },
                  ].map((item) => {
                    const pct = Math.min(100, Math.round((Math.abs(item.amt) / directIndirectMax) * 100));
                    return (
                      <button
                        key={item.label}
                        type="button"
                        onClick={item.onClick}
                        className="text-left cursor-pointer group"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[var(--sa-muted)] font-medium group-hover:text-[var(--sa-text)]">
                            {item.label}
                          </span>
                          <span className="font-mono font-bold tabular-nums text-[var(--sa-text)]">
                            {fmt(Math.abs(item.amt))}
                          </span>
                        </div>
                        <div className="mt-1 h-1.5 w-full bg-[var(--sa-surface-alt)] border border-[var(--sa-border)]/70 rounded-[1px] overflow-hidden">
                          <div className={`h-full ${item.cls}`} style={{ width: `${pct}%` }} />
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </section>

            {/* Recent Transactions Register */}
            <section className="sa-card overflow-hidden">
              <div className="sa-section-head">
                <span>Recent Vouchers ({dataset.vouchers.length} total)</span>
                <button
                  type="button"
                  onClick={() => onNavigate('day_book')}
                  className="text-[12.5px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer no-print"
                >
                  Open Day Book
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-[13.5px] border-collapse">
                  <thead>
                    <tr className="border-b-2 border-[var(--sa-border-strong)] bg-[var(--sa-surface-alt)] text-[var(--sa-text-secondary)]">
                      <SortableTh label="Date" sortKey="date" activeSortKey={txSortKey} sortDir={txSortDir} onSort={handleSortTx} />
                      <SortableTh label="Type" sortKey="voucherType" activeSortKey={txSortKey} sortDir={txSortDir} onSort={handleSortTx} />
                      <SortableTh label="Voucher No." sortKey="voucherNo" activeSortKey={txSortKey} sortDir={txSortDir} onSort={handleSortTx} />
                      <SortableTh label="Party / Particulars" sortKey="party" activeSortKey={txSortKey} sortDir={txSortDir} onSort={handleSortTx} />
                      <SortableTh label="Amount" sortKey="amount" activeSortKey={txSortKey} sortDir={txSortDir} onSort={handleSortTx} align="right" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--sa-border)]">
                    {recentVouchers.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-8 text-center text-[var(--sa-muted)]">
                          No vouchers recorded yet. Use Quick Entry on the right or the top toolbar to post your first transaction.
                        </td>
                      </tr>
                    ) : (
                      recentVouchers.map((v, idx) => (
                        <tr
                          key={v.id}
                          onClick={() => setSelTxIdx(idx)}
                          onDoubleClick={() =>
                            onNavigate('voucher_entry', { voucherType: v.voucherType, voucher: v, forceNewTab: true })
                          }
                          onContextMenu={(e) => {
                            e.preventDefault();
                            setSelTxIdx(idx);
                            setCtxMenu({ x: e.clientX, y: e.clientY, v });
                          }}
                          className={`cursor-pointer ${
                            idx === selTxIdx ? 'sa-row-selected' : 'hover:bg-[var(--sa-surface-hover)]'
                          }`}
                        >
                          <td className="px-3 py-1.5 font-mono tabular-nums text-[var(--sa-muted)] whitespace-nowrap">
                            {formatDateDisplay(v.date, company.dateFormat)}
                          </td>
                          <td className="px-3 py-1.5 font-semibold text-[var(--sa-text)] whitespace-nowrap">
                            {v.voucherType}
                          </td>
                          <td className="px-3 py-1.5 font-mono text-[var(--sa-text-secondary)] whitespace-nowrap">
                            {v.voucherNo}
                          </td>
                          <td className="px-3 py-1.5 font-medium text-[var(--sa-text)]">
                            {v.partyLedgerName || v.entries[0]?.ledgerName || v.narration || v.voucherType}
                          </td>
                          <td className="px-3 py-1.5 text-right font-mono font-bold tabular-nums text-[var(--sa-text)] whitespace-nowrap">
                            {fmt(v.totalDebitPaise || v.totalCreditPaise)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Pending Receivables & Payables */}
            <section className="sa-card overflow-hidden">
              <div className="sa-section-head">
                <div className="flex items-center gap-2.5">
                  <span>Outstanding Bills</span>
                  <div className="inline-flex border border-[var(--sa-border-strong)] rounded-[2px] overflow-hidden no-print">
                    <button
                      type="button"
                      onClick={() => setOsView('receivables')}
                      className={`px-2.5 py-0.5 text-[12px] font-semibold cursor-pointer ${
                        osView === 'receivables'
                          ? 'bg-[var(--sa-navy)] text-white'
                          : 'bg-[var(--sa-surface)] text-[var(--sa-text-secondary)]'
                      }`}
                    >
                      Receivables ({receivables.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setOsView('payables')}
                      className={`px-2.5 py-0.5 text-[12px] font-semibold cursor-pointer ${
                        osView === 'payables'
                          ? 'bg-[var(--sa-navy)] text-white'
                          : 'bg-[var(--sa-surface)] text-[var(--sa-text-secondary)]'
                      }`}
                    >
                      Payables ({payables.length})
                    </button>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('report_outstanding', { reportTab: osView })}
                  className="text-[12.5px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer no-print"
                >
                  Ageing Report
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-[13.5px] border-collapse">
                  <thead>
                    <tr className="border-b-2 border-[var(--sa-border-strong)] bg-[var(--sa-surface-alt)] text-[var(--sa-text-secondary)]">
                      <th className="px-3 py-1.5 text-left font-bold">Date</th>
                      <th className="px-3 py-1.5 text-left font-bold">Bill Ref</th>
                      <th className="px-3 py-1.5 text-left font-bold">Party Account</th>
                      <th className="px-3 py-1.5 text-right font-bold">Age</th>
                      <th className="px-3 py-1.5 text-right font-bold">Pending Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--sa-border)]">
                    {activeOutstandings.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-6 text-center text-[var(--sa-muted)]">
                          No pending {osView} as of {formatDateDisplay(toDate, company.dateFormat)}.
                        </td>
                      </tr>
                    ) : (
                      activeOutstandings.slice(0, 7).map((o, idx) => (
                        <tr
                          key={`${o.partyLedgerId}_${o.billRef}_${idx}`}
                          onClick={() => onNavigate('report_ledger', { ledgerId: o.partyLedgerId })}
                          className="hover:bg-[var(--sa-select-bg)] cursor-pointer"
                        >
                          <td className="px-3 py-1.5 font-mono text-[var(--sa-muted)] whitespace-nowrap">
                            {o.date === '2020-01-01' ? 'Opening' : formatDateDisplay(o.date, company.dateFormat)}
                          </td>
                          <td className="px-3 py-1.5 font-mono whitespace-nowrap">{o.billRef}</td>
                          <td className="px-3 py-1.5 font-semibold text-[var(--sa-text)]">{o.partyLedgerName}</td>
                          <td className="px-3 py-1.5 text-right font-mono text-[var(--sa-muted)] whitespace-nowrap">
                            {o.ageDays}d
                          </td>
                          <td className="px-3 py-1.5 text-right font-mono font-bold tabular-nums whitespace-nowrap">
                            {fmt(o.pendingPaise)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </div>

          {/* Right 4 Columns: Quick Entry + Cash/Bank + Key Ratios & Tax + Stock Alerts + Recent Reports */}
          <div className="lg:col-span-4 space-y-3.5 min-w-0">
            {/* Classic Ledger-Style Quick Menu (Clean Row List, No Boxy Buttons) */}
            <section className="sa-card overflow-hidden no-print">
              <div className="sa-section-head">
                <span>Quick Entry</span>
              </div>
              <div className="divide-y divide-[var(--sa-border)] text-[14px]">
                {[
                  { label: 'Sales Invoice', hint: 'Voucher', onClick: () => onNavigate('voucher_entry', { voucherType: 'Sales', voucher: null, forceNewTab: true }) },
                  { label: 'Purchase Bill', hint: 'Voucher', onClick: () => onNavigate('voucher_entry', { voucherType: 'Purchase', voucher: null, forceNewTab: true }) },
                  { label: 'Payment Entry', hint: 'Voucher', onClick: () => onNavigate('voucher_entry', { voucherType: 'Payment', voucher: null, forceNewTab: true }) },
                  { label: 'Receipt Entry', hint: 'Voucher', onClick: () => onNavigate('voucher_entry', { voucherType: 'Receipt', voucher: null, forceNewTab: true }) },
                  { label: 'Journal Entry', hint: 'Voucher', onClick: () => onNavigate('voucher_entry', { voucherType: 'Journal', voucher: null, forceNewTab: true }) },
                  { label: 'Contra Entry', hint: 'Voucher', onClick: () => onNavigate('voucher_entry', { voucherType: 'Contra', voucher: null, forceNewTab: true }) },
                  { label: 'Create Ledger', hint: 'Master', onClick: () => onNavigate('masters_create', { masterTab: 'ledgers', masterAutoNew: true }) },
                  { label: 'Create Stock Item', hint: 'Item', onClick: () => onNavigate('masters_create', { masterTab: 'stockItems', masterAutoNew: true }) },
                ].map((act) => (
                  <button
                    key={act.label}
                    type="button"
                    onClick={act.onClick}
                    className="w-full px-3.5 py-2 flex items-center justify-between text-left hover:bg-[var(--sa-select-bg)] hover:text-[var(--sa-select-text)] cursor-pointer transition-colors"
                  >
                    <span className="font-semibold text-[var(--sa-text)]">{act.label}</span>
                    <span className="font-mono text-[12px] text-[var(--sa-muted)]">{act.hint}</span>
                  </button>
                ))}
              </div>
            </section>

            {/* Cash & Bank Accounts */}
            <section className="sa-card overflow-hidden">
              <div className="sa-section-head">
                <span>Cash &amp; Bank Accounts</span>
                <button
                  type="button"
                  onClick={() => onNavigate('report_cash_bank', { reportTab: 'bank' })}
                  className="text-[12.5px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer no-print"
                >
                  View Book
                </button>
              </div>
              <div className="divide-y divide-[var(--sa-border)] text-[13.5px]">
                {[...cashRows, ...bankRows].length === 0 ? (
                  <div className="px-3 py-5 text-center text-[var(--sa-muted)]">
                    No Cash or Bank accounts configured.
                  </div>
                ) : (
                  [...cashRows, ...bankRows].map((r) => (
                    <button
                      key={r.ledger.id}
                      type="button"
                      onClick={() => onNavigate('report_ledger', { ledgerId: r.ledger.id })}
                      className="w-full px-3 py-2 flex items-center justify-between text-left hover:bg-[var(--sa-select-bg)] cursor-pointer gap-2"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-[var(--sa-text)] truncate">{r.ledger.name}</div>
                        <div className="text-[12px] text-[var(--sa-muted)] truncate">{r.groupName}</div>
                      </div>
                      <div className="font-mono font-bold tabular-nums text-[var(--sa-text)] shrink-0">
                        {formatDrCr(r.closingSignedDr, { symbol: sym, decimals: dec, showZero: true })}
                      </div>
                    </button>
                  ))
                )}
              </div>
              {unreconciledBankCount > 0 && (
                <div className="px-3 py-1.5 border-t border-[var(--sa-border)] bg-[var(--sa-surface-alt)] flex items-center justify-between text-[12px]">
                  <span className="text-[var(--sa-warning)] font-semibold">
                    {unreconciledBankCount} unreconciled bank item(s)
                  </span>
                  <button
                    type="button"
                    onClick={() => onNavigate('bank_reconciliation')}
                    className="font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer no-print"
                  >
                    Reconcile
                  </button>
                </div>
              )}
            </section>

            {/* Tax & Key Financial Ratios */}
            <section className="sa-card overflow-hidden">
              <div className="sa-section-head">
                <span>Tax &amp; Key Ratios</span>
                <button
                  type="button"
                  onClick={() => onNavigate('report_ratio')}
                  className="text-[12.5px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer no-print"
                >
                  All Ratios
                </button>
              </div>
              <div className="divide-y divide-[var(--sa-border)] text-[13.5px]">
                {[
                  {
                    label: gst.netTotalPayable >= 0 ? 'Net GST Payable' : 'Excess GST ITC',
                    val: fmt(Math.abs(gst.netTotalPayable)),
                    cls: gst.netTotalPayable > 0 ? 'text-[var(--sa-warning)]' : 'text-[var(--sa-accent-text)]',
                    onClick: () => onNavigate('report_gst'),
                  },
                  {
                    label: 'Closing Stock Value',
                    val: fmt(bs.closingStockPaise),
                    cls: 'text-[var(--sa-text)]',
                    onClick: () => onNavigate('report_stock_summary'),
                  },
                  {
                    label: 'Gross Profit Margin',
                    val: `${ratios.grossProfitMargin.toFixed(1)}%`,
                    cls: 'text-[var(--sa-text)]',
                    onClick: () => onNavigate('report_ratio'),
                  },
                  {
                    label: 'Net Profit Margin',
                    val: `${ratios.netProfitMargin.toFixed(1)}%`,
                    cls: pnl.netProfit >= 0 ? 'text-[var(--sa-success)]' : 'text-[var(--sa-danger)]',
                    onClick: () => onNavigate('report_ratio'),
                  },
                  {
                    label: 'Current Ratio',
                    val: `${ratios.currentRatio.toFixed(2)} : 1`,
                    cls: 'text-[var(--sa-text)]',
                    onClick: () => onNavigate('report_ratio'),
                  },
                  {
                    label: 'Quick Ratio',
                    val: `${ratios.quickRatio.toFixed(2)} : 1`,
                    cls: 'text-[var(--sa-text)]',
                    onClick: () => onNavigate('report_ratio'),
                  },
                ].map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    onClick={item.onClick}
                    className="w-full px-3 py-1.5 flex items-center justify-between text-left hover:bg-[var(--sa-select-bg)] cursor-pointer gap-2"
                  >
                    <span className="text-[var(--sa-text-secondary)] font-medium">{item.label}</span>
                    <span className={`font-mono font-bold tabular-nums shrink-0 ${item.cls}`}>
                      {item.val}
                    </span>
                  </button>
                ))}
              </div>
            </section>

            {/* Inventory Reorder Status */}
            <section className="sa-card overflow-hidden">
              <div className="sa-section-head">
                <span>Stock Alerts</span>
                <button
                  type="button"
                  onClick={() => onNavigate('report_stock_summary')}
                  className="text-[12.5px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer no-print"
                >
                  Stock Summary
                </button>
              </div>
              {lowStockAlerts.length === 0 ? (
                <div className="px-3 py-3.5 text-[13px] text-[var(--sa-muted)]">
                  All {stockRows.length} tracked stock items are above reorder thresholds.
                </div>
              ) : (
                <div className="divide-y divide-[var(--sa-border)] text-[13.5px]">
                  {lowStockAlerts.slice(0, 5).map((s) => (
                    <button
                      key={s.item.id}
                      type="button"
                      onClick={() => onNavigate('report_stock_ledger', { reportTab: s.item.id })}
                      className="w-full px-3 py-1.5 flex items-center justify-between text-left hover:bg-[var(--sa-select-bg)] cursor-pointer gap-2"
                    >
                      <span className="truncate font-medium text-[var(--sa-text)]">{s.item.name}</span>
                      <span className="font-mono font-bold tabular-nums text-[var(--sa-warning)] shrink-0">
                        {s.closingQty} {s.item.unitSymbol}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </section>

            {/* Recent Reports */}
            <section className="sa-card overflow-hidden no-print">
              <div className="sa-section-head">
                <span>Recent Reports</span>
                <button
                  type="button"
                  onClick={() => onNavigate('reports_hub')}
                  className="text-[12.5px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer"
                >
                  All Reports
                </button>
              </div>
              <div className="divide-y divide-[var(--sa-border)] text-[13.5px]">
                {(recentReports.length > 0
                  ? recentReports.slice(0, 5)
                  : [
                      { title: 'Trial Balance', screen: 'report_trial_balance' as ScreenId },
                      { title: 'Profit & Loss Statement', screen: 'report_pnl' as ScreenId },
                      { title: 'Balance Sheet', screen: 'report_balance_sheet' as ScreenId },
                      { title: 'Transaction Day Book', screen: 'day_book' as ScreenId },
                      { title: 'GST Compliance Reports', screen: 'report_gst' as ScreenId },
                    ]
                ).map((rep) => (
                  <button
                    key={rep.screen}
                    type="button"
                    onClick={() => onNavigate(rep.screen)}
                    className="w-full px-3 py-1.5 flex items-center justify-between text-left hover:bg-[var(--sa-select-bg)] cursor-pointer"
                  >
                    <span className="font-semibold text-[var(--sa-text)] truncate">{rep.title}</span>
                    <span className="font-mono text-[11.5px] text-[var(--sa-muted)] shrink-0">Open</span>
                  </button>
                ))}
              </div>
            </section>
          </div>
        </div>
      </div>

      {ctxMenu && (
        <DesktopContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          items={txContextItems}
          onClose={() => setCtxMenu(null)}
        />
      )}
    </div>
  );
}
