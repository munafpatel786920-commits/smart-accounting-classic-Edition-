import { useEffect, useMemo, useState } from 'react';
import { Calculator, LayoutDashboard, Menu, Settings, SlidersHorizontal } from 'lucide-react';
import type { Company, CompanyDataset, ScreenId, Voucher, VoucherKind } from '../types/accounting';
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
import { ClassicControlMenu, type ControlMenuActionCallbacks } from './ClassicControlMenu';
import { DesktopContextMenu, loadRecentReports, type ContextMenuItem } from './DesktopControls';

interface DashboardScreenProps {
  company: Company;
  dataset: CompanyDataset;
  fromDate: string;
  toDate: string;
  currentDate?: string;
  isActive?: boolean;
  onNavigate: (screen: ScreenId, opts?: NavOptions) => void;
  onOpenVoucher?: (kind: VoucherKind) => void;
  onOpenOtherVouchers?: () => void;
  onOpenDateModal?: () => void;
  onOpenPeriodModal?: () => void;
  onOpenCommandPalette?: () => void;
  onOpenHelp?: () => void;
  onToggleCalculator?: () => void;
  onBack?: () => void;
}

const HOME_VIEW_STORAGE_KEY = 'sa_home_view_v1';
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
    months.push({ key: `${y}-${String(m + 1).padStart(2, '0')}`, label: `${MONTH_SHORT[m]} ${String(y).slice(2)}` });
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

function formatWeekdayDate(iso: string, dateFormat?: Company['dateFormat']): string {
  const formatted = formatDateDisplay(iso, dateFormat);
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return formatted;
  return `${d.toLocaleDateString('en-US', { weekday: 'long' })}, ${formatted}`;
}

export function DashboardScreen({
  company,
  dataset,
  fromDate,
  toDate,
  currentDate,
  isActive = true,
  onNavigate,
  onOpenVoucher,
  onOpenOtherVouchers,
  onOpenDateModal,
  onOpenPeriodModal,
  onOpenCommandPalette,
  onOpenHelp,
  onToggleCalculator,
}: DashboardScreenProps) {
  const sym = company.currencySymbol || '₹';
  const dec = company.decimalPlaces ?? 2;
  const fmt = (m: number, showZero = true) => formatMoney(m, { symbol: sym, decimals: dec, showZero });

  const [homeView, setHomeView] = useState<'desk' | 'overview'>(() => {
    try {
      return localStorage.getItem(HOME_VIEW_STORAGE_KEY) === 'overview' ? 'overview' : 'desk';
    } catch {
      return 'desk';
    }
  });
  const switchHomeView = (next: 'desk' | 'overview') => {
    setHomeView(next);
    try {
      localStorage.setItem(HOME_VIEW_STORAGE_KEY, next);
    } catch {
      // ignore storage error
    }
  };

  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; v: Voucher } | null>(null);
  const [osView, setOsView] = useState<'receivables' | 'payables'>('receivables');

  // Switch between Smart Desk & visual Dashboard from top bar or Control Menu ('H')
  useEffect(() => {
    const openDash = () => switchHomeView('overview');
    const openDesk = () => switchHomeView('desk');
    window.addEventListener('sa-open-dashboard-view', openDash);
    window.addEventListener('sa-open-smart-desk', openDesk);
    return () => {
      window.removeEventListener('sa-open-dashboard-view', openDash);
      window.removeEventListener('sa-open-smart-desk', openDesk);
    };
  }, []);

  // Pressing Esc inside visual Dashboard returns smoothly to Smart Desk
  useEffect(() => {
    if (!isActive || homeView !== 'overview') return;
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"], [aria-modal="true"]')) return;
      if (e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        switchHomeView('desk');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [homeView, isActive]);

  const pnl = useMemo(() => computeProfitAndLoss(dataset, fromDate, toDate), [dataset, fromDate, toDate]);
  const bs = useMemo(() => computeBalanceSheet(dataset, fromDate, toDate), [dataset, fromDate, toDate]);
  const ratios = useMemo(() => computeRatios(dataset, fromDate, toDate), [dataset, fromDate, toDate]);
  const stockRows = useMemo(() => computeStockSummary(dataset, fromDate, toDate), [dataset, fromDate, toDate]);
  const gst = useMemo(() => computeGstSummary(dataset, fromDate, toDate), [dataset, fromDate, toDate]);
  const receivables = useMemo(() => computeOutstandings(dataset, 'receivables', toDate), [dataset, toDate]);
  const payables = useMemo(() => computeOutstandings(dataset, 'payables', toDate), [dataset, toDate]);
  const recentReports = useMemo(() => loadRecentReports(), [homeView, isActive]);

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

  const periodVouchers = useMemo(
    () => dataset.vouchers.filter((v) => isPostingVoucher(v) && v.date >= fromDate && v.date <= toDate),
    [dataset.vouchers, fromDate, toDate]
  );

  const salesCount = periodVouchers.filter((v) => v.voucherType === 'Sales').length;
  const purchaseCount = periodVouchers.filter((v) => v.voucherType === 'Purchase').length;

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

  const recentVouchers = useMemo(
    () =>
      [...dataset.vouchers]
        .sort((a, b) => (a.date === b.date ? b.voucherNo.localeCompare(a.voucherNo) : b.date.localeCompare(a.date)))
        .slice(0, 20),
    [dataset.vouchers]
  );

  const topStockItems = useMemo(
    () =>
      [...stockRows]
        .sort((a, b) => b.closingValuePaise - a.closingValuePaise)
        .slice(0, 5),
    [stockRows]
  );

  const lastEntryDate = recentVouchers[0]?.date || '';
  const totalReceivablePaise = receivables.reduce((s, r) => s + r.pendingPaise, 0);
  const totalPayablePaise = payables.reduce((s, p) => s + p.pendingPaise, 0);
  const lowStockAlerts = stockRows.filter((s) => s.isLowStock || s.isNegative);
  const unreconciledCount = dataset.bankReconciliations.filter((b) => !b.reconciled).length;
  const activeOutstandings = osView === 'receivables' ? receivables : payables;

  useEffect(() => {
    if (!isActive) return;
    const onExport = () => {
      exportRowsToExcel(
        [
          { Metric: 'Company', Value: company.name },
          { Metric: 'Period', Value: `${fromDate} to ${toDate}` },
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
        'SmartDashboard',
        `${company.name}_Dashboard_${fromDate}`
      );
    };
    window.addEventListener('sa-export-request', onExport);
    window.addEventListener('ca-export-request', onExport);
    return () => {
      window.removeEventListener('sa-export-request', onExport);
      window.removeEventListener('ca-export-request', onExport);
    };
  });

  const menuCallbacks = useMemo<ControlMenuActionCallbacks>(
    () => ({
      onNavigate,
      onOpenVoucher: (kind) => {
        if (onOpenVoucher) onOpenVoucher(kind);
        else onNavigate('voucher_entry', { voucherType: kind, voucher: null, forceNewTab: true });
      },
      onOpenOtherVouchers: () => onOpenOtherVouchers?.(),
      onOpenDateModal: () => onOpenDateModal?.(),
      onOpenPeriodModal: () => onOpenPeriodModal?.(),
      onOpenCommandPalette: () => onOpenCommandPalette?.(),
      onOpenHelp: () => onOpenHelp?.(),
    }),
    [onNavigate, onOpenCommandPalette, onOpenDateModal, onOpenHelp, onOpenOtherVouchers, onOpenPeriodModal, onOpenVoucher]
  );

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

  const snapshotRows = [
    {
      label: 'Total Sales',
      sub: `${salesCount} invoices`,
      value: fmt(pnl.salesTotal),
      cls: 'text-[var(--sa-navy)] dark:text-[var(--sa-primary)]',
      onClick: () => onNavigate('report_register', { registerType: 'Sales' }),
    },
    {
      label: 'Total Purchases',
      sub: `${purchaseCount} bills`,
      value: fmt(pnl.purchaseTotal),
      cls: 'text-[var(--sa-text)]',
      onClick: () => onNavigate('report_register', { registerType: 'Purchase' }),
    },
    {
      label: 'Cash & Bank',
      sub: `${cashRows.length} cash · ${bankRows.length} bank`,
      value: formatDrCr(totalLiquiditySigned, { symbol: sym, decimals: dec, showZero: true }),
      cls: 'text-[var(--sa-accent-text)]',
      onClick: () => onNavigate('report_cash_bank', { reportTab: 'bank' }),
    },
    {
      label: pnl.netProfit >= 0 ? 'Net Profit' : 'Net Loss',
      sub: `Margin ${ratios.netProfitMargin.toFixed(1)}%`,
      value: fmt(Math.abs(pnl.netProfit)),
      cls: pnl.netProfit >= 0 ? 'text-[var(--sa-success)]' : 'text-[var(--sa-danger)]',
      onClick: () => onNavigate('report_pnl'),
    },
    {
      label: 'Receivables',
      sub: `${receivables.length} pending`,
      value: fmt(totalReceivablePaise),
      cls: 'text-[var(--sa-text)]',
      onClick: () => onNavigate('report_outstanding', { reportTab: 'receivables' }),
    },
    {
      label: 'Payables',
      sub: `${payables.length} pending`,
      value: fmt(totalPayablePaise),
      cls: 'text-[var(--sa-text)]',
      onClick: () => onNavigate('report_outstanding', { reportTab: 'payables' }),
    },
    {
      label: 'Closing Stock',
      sub: `${stockRows.length} items${lowStockAlerts.length > 0 ? ` · ${lowStockAlerts.length} low` : ''}`,
      value: fmt(bs.closingStockPaise),
      cls: lowStockAlerts.length > 0 ? 'text-[var(--sa-warning)]' : 'text-[var(--sa-text)]',
      onClick: () => onNavigate('report_stock_summary'),
    },
    {
      label: gst.netTotalPayable >= 0 ? 'GST Payable' : 'Excess GST ITC',
      sub: 'Net tax position',
      value: fmt(Math.abs(gst.netTotalPayable)),
      cls: gst.netTotalPayable > 0 ? 'text-[var(--sa-warning)]' : 'text-[var(--sa-accent-text)]',
      onClick: () => onNavigate('report_gst'),
    },
  ];

  const totalBarBase = Math.max(1, maxMonthlyVal);
  const directIndirectMax = Math.max(1, pnl.salesTotal, pnl.purchaseTotal, Math.abs(pnl.grossProfit), Math.abs(pnl.netProfit));

  return (
    <div className="h-full w-full flex overflow-hidden bg-[var(--sa-surface)] print-surface">
      {/* Main Area */}
      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        {/* Crisp View Switcher Sub-Header: Smart Desk | Dashboard */}
        <div className="h-8 bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] px-3 flex items-center justify-between gap-2 shrink-0 no-print">
          <div className="inline-flex items-center gap-1 rounded-[2px] p-0.5 bg-[var(--sa-bg)] border border-[var(--sa-border)]">
            <button
              type="button"
              onClick={() => switchHomeView('desk')}
              className={`px-2.5 py-0.5 rounded-[2px] text-[12px] font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                homeView === 'desk'
                  ? 'bg-[var(--sa-navy)] text-white'
                  : 'text-[var(--sa-text-secondary)] hover:bg-[var(--sa-surface-hover)]'
              }`}
            >
              <Menu className="w-3.5 h-3.5" />
              <span>Smart Desk</span>
            </button>
            <button
              type="button"
              onClick={() => switchHomeView('overview')}
              className={`px-2.5 py-0.5 rounded-[2px] text-[12px] font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                homeView === 'overview'
                  ? 'bg-[var(--sa-accent)] text-white'
                  : 'text-[var(--sa-text-secondary)] hover:bg-[var(--sa-surface-hover)]'
              }`}
            >
              <LayoutDashboard className="w-3.5 h-3.5" />
              <span>Dashboard</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5 min-w-0 overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => onNavigate('company_features')}
              className="h-6 px-2 rounded-[2px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] hover:bg-[var(--sa-surface-hover)] text-[11px] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              title="F11 — Company Features: GST, Inventory, Payroll, Cost Centres, Multi-Currency"
            >
              <SlidersHorizontal className="w-3 h-3 text-[var(--sa-navy)] dark:text-[var(--sa-accent-text)]" />
              <span className="font-mono font-bold text-[var(--sa-navy)] dark:text-[var(--sa-accent-text)]">F11</span>
              <span className="font-semibold text-[var(--sa-text)]">Features</span>
              <span className="hidden lg:inline text-[var(--sa-muted)]">· GST / Stock / Payroll</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="h-6 px-2 rounded-[2px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] hover:bg-[var(--sa-surface-hover)] text-[11px] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              title="F12 — Configure: Settings, Theme, Display, Keyboard Shortcuts"
            >
              <Settings className="w-3 h-3 text-[var(--sa-navy)] dark:text-[var(--sa-accent-text)]" />
              <span className="font-mono font-bold text-[var(--sa-navy)] dark:text-[var(--sa-accent-text)]">F12</span>
              <span className="font-semibold text-[var(--sa-text)]">Configure</span>
              <span className="hidden lg:inline text-[var(--sa-muted)]">· Settings / Theme</span>
            </button>
            <button
              type="button"
              onClick={() => onToggleCalculator?.()}
              className="h-6 px-2 rounded-[2px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] hover:bg-[var(--sa-surface-hover)] text-[11px] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              title="Accounting Calculator with GST shortcuts (Alt+N / Ctrl+N)"
            >
              <Calculator className="w-3 h-3 text-[var(--sa-accent-text)]" />
              <span className="font-mono font-bold text-[var(--sa-accent-text)]">Alt+N</span>
              <span className="font-semibold text-[var(--sa-text)]">Calculator</span>
            </button>
          </div>
        </div>

        {homeView === 'desk' ? (
          /* SMART DESK: Left Workspace (Company + Pulse + Snapshot + Recent Entries) | Right Full-Height Command Board */
          <div className="flex-1 min-h-0 overflow-y-auto md:overflow-hidden bg-[var(--sa-bg)]">
            <div className="w-full md:h-full min-h-full grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_350px] lg:grid-cols-[minmax(0,1fr)_410px] xl:grid-cols-[minmax(0,1fr)_460px] 2xl:grid-cols-[minmax(0,1fr)_500px] sa-desk-wrap items-stretch">
              {/* LEFT SIDE: Company Name & Details + Financial Pulse + Business Snapshot + Recent Entries */}
              <div className="min-w-0 min-h-0 md:h-full flex flex-col gap-2.5">
                {/* Company Name & Details Card */}
                <section className="w-full bg-[var(--sa-surface)] border border-[var(--sa-border-strong)] border-t-[3px] border-t-[var(--sa-navy)] rounded-[4px] px-4 py-2.5 flex flex-col xl:flex-row xl:items-center justify-between gap-2 shadow-[0_1px_4px_rgba(15,31,53,0.06)] shrink-0">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                      <h1 className="font-display text-[18px] font-bold text-[var(--sa-text)] truncate">
                        {company.name}
                      </h1>
                      <button
                        type="button"
                        onClick={() => onNavigate('companies')}
                        className="text-[12px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer whitespace-nowrap shrink-0"
                      >
                        Switch (F3)
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 text-[11.5px] text-[var(--sa-muted)] font-mono tabular-nums">
                      {company.gstin && (
                        <>
                          <span>GSTIN {company.gstin}</span>
                          <span aria-hidden="true">·</span>
                        </>
                      )}
                      {company.city && (
                        <>
                          <span className="font-sans">{company.city}{company.state ? `, ${company.state}` : ''}</span>
                          <span aria-hidden="true">·</span>
                        </>
                      )}
                      <span>
                        {dataset.vouchers.length} voucher{dataset.vouchers.length === 1 ? '' : 's'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {dataset.ledgers.length} ledger{dataset.ledgers.length === 1 ? '' : 's'}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center divide-x divide-[var(--sa-border)] border-t xl:border-t-0 pt-1.5 xl:pt-0 border-[var(--sa-border)] shrink-0">
                    <button
                      type="button"
                      onClick={() => onOpenPeriodModal?.()}
                      title="Change Accounting Period (Alt+F2)"
                      className="pr-3 text-left hover:opacity-80 cursor-pointer"
                    >
                      <div className="text-[10.5px] text-[var(--sa-muted)] leading-tight">Financial Period</div>
                      <div className="font-mono text-[12.5px] font-bold tabular-nums text-[var(--sa-text)] whitespace-nowrap">
                        {formatDateDisplay(fromDate, company.dateFormat)} – {formatDateDisplay(toDate, company.dateFormat)}
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => onOpenDateModal?.()}
                      title="Change Active Voucher Date (F2)"
                      className="px-3 text-left hover:opacity-80 cursor-pointer"
                    >
                      <div className="text-[10.5px] text-[var(--sa-muted)] leading-tight">Active Date (F2)</div>
                      <div className="font-mono text-[12.5px] font-bold tabular-nums text-[var(--sa-text)] whitespace-nowrap">
                        {formatWeekdayDate(currentDate || toDate, company.dateFormat)}
                      </div>
                    </button>

                    <div className="pl-3 text-left">
                      <div className="text-[10.5px] text-[var(--sa-muted)] leading-tight">Last Entry</div>
                      <div className="font-mono text-[12.5px] font-bold tabular-nums text-[var(--sa-text)] whitespace-nowrap">
                        {lastEntryDate ? formatDateDisplay(lastEntryDate, company.dateFormat) : 'No Entries'}
                      </div>
                    </div>
                  </div>
                </section>

                {/* Live Financial Pulse & Direct Statements */}
                <section className="w-full bg-[var(--sa-surface)] border border-[var(--sa-border-strong)] rounded-[4px] overflow-hidden shrink-0">
                  <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[var(--sa-border)]">
                    {/* Col 1: Liquidity Breakdown */}
                    <div className="sa-desk-pulse-cell flex flex-col justify-between gap-1.5 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold uppercase tracking-[0.03em] text-[var(--sa-navy)] dark:text-[var(--sa-accent-text)]">
                          Liquidity Breakdown
                        </span>
                        <button
                          type="button"
                          onClick={() => onNavigate('report_cash_bank', { reportTab: 'bank' })}
                          className="text-[11px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer shrink-0"
                        >
                          Cash/Bank ›
                        </button>
                      </div>
                      <div className="space-y-1 text-[12px]">
                        <button
                          type="button"
                          onClick={() => onNavigate('report_cash_bank', { reportTab: 'cash' })}
                          className="w-full flex items-center justify-between gap-2 text-left hover:text-[var(--sa-accent-text)] cursor-pointer"
                        >
                          <span className="text-[var(--sa-muted)] truncate">Cash in Hand ({cashRows.length})</span>
                          <span className="font-mono font-bold tabular-nums text-[var(--sa-text)] shrink-0">
                            {formatDrCr(cashBalanceSigned, { symbol: sym, decimals: dec, showZero: true })}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onNavigate('report_cash_bank', { reportTab: 'bank' })}
                          className="sa-desk-pulse-extra w-full flex items-center justify-between gap-2 text-left hover:text-[var(--sa-accent-text)] cursor-pointer"
                        >
                          <span className="text-[var(--sa-muted)] truncate">Bank Accounts ({bankRows.length})</span>
                          <span className="font-mono font-bold tabular-nums text-[var(--sa-text)] shrink-0">
                            {formatDrCr(bankBalanceSigned, { symbol: sym, decimals: dec, showZero: true })}
                          </span>
                        </button>
                      </div>
                    </div>

                    {/* Col 2: Tax & Stock Watch */}
                    <div className="sa-desk-pulse-cell flex flex-col justify-between gap-1.5 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold uppercase tracking-[0.03em] text-[var(--sa-navy)] dark:text-[var(--sa-accent-text)]">
                          Tax &amp; Stock Watch
                        </span>
                        <button
                          type="button"
                          onClick={() => onNavigate('report_gst')}
                          className="text-[11px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer shrink-0"
                        >
                          GST ›
                        </button>
                      </div>
                      <div className="space-y-1 text-[12px]">
                        <button
                          type="button"
                          onClick={() => onNavigate('report_gst')}
                          className="w-full flex items-center justify-between gap-2 text-left hover:text-[var(--sa-accent-text)] cursor-pointer"
                        >
                          <span className="text-[var(--sa-muted)] truncate">
                            {gst.netTotalPayable >= 0 ? 'Net GST Payable' : 'Excess GST ITC'}
                          </span>
                          <span className={`font-mono font-bold tabular-nums shrink-0 ${gst.netTotalPayable > 0 ? 'text-[var(--sa-warning)]' : 'text-[var(--sa-accent-text)]'}`}>
                            {fmt(Math.abs(gst.netTotalPayable))}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onNavigate('report_stock_summary')}
                          className="sa-desk-pulse-extra w-full flex items-center justify-between gap-2 text-left hover:text-[var(--sa-accent-text)] cursor-pointer"
                        >
                          <span className="text-[var(--sa-muted)] truncate">Inventory Watch</span>
                          <span className={`font-mono font-bold tabular-nums shrink-0 ${lowStockAlerts.length > 0 ? 'text-[var(--sa-warning)]' : 'text-[var(--sa-success)]'}`}>
                            {lowStockAlerts.length > 0 ? `${lowStockAlerts.length} Low Stock` : `${stockRows.length} Healthy`}
                          </span>
                        </button>
                      </div>
                    </div>

                    {/* Col 3: Margins & Ratios */}
                    <div className="sa-desk-pulse-cell flex flex-col justify-between gap-1.5 min-w-0 sm:border-t xl:border-t-0 border-[var(--sa-border)]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold uppercase tracking-[0.03em] text-[var(--sa-navy)] dark:text-[var(--sa-accent-text)]">
                          Margins &amp; Ratios
                        </span>
                        <button
                          type="button"
                          onClick={() => onNavigate('report_ratio')}
                          className="text-[11px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer shrink-0"
                        >
                          Ratios ›
                        </button>
                      </div>
                      <div className="space-y-1 text-[12px]">
                        <button
                          type="button"
                          onClick={() => onNavigate('report_pnl')}
                          className="w-full flex items-center justify-between gap-2 text-left hover:text-[var(--sa-accent-text)] cursor-pointer"
                        >
                          <span className="text-[var(--sa-muted)] truncate">Gross / Net Margin</span>
                          <span className="font-mono font-bold tabular-nums text-[var(--sa-text)] shrink-0">
                            {ratios.grossProfitMargin.toFixed(1)}% / {ratios.netProfitMargin.toFixed(1)}%
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onNavigate('report_ratio')}
                          className="sa-desk-pulse-extra w-full flex items-center justify-between gap-2 text-left hover:text-[var(--sa-accent-text)] cursor-pointer"
                        >
                          <span className="text-[var(--sa-muted)] truncate">Current / Quick Ratio</span>
                          <span className="font-mono font-bold tabular-nums text-[var(--sa-text)] shrink-0">
                            {ratios.currentRatio.toFixed(2)}:1 / {ratios.quickRatio.toFixed(2)}:1
                          </span>
                        </button>
                      </div>
                    </div>

                    {/* Col 4: Direct Statements & Books */}
                    <div className="sa-desk-pulse-cell flex flex-col justify-between gap-1.5 min-w-0 sm:border-t xl:border-t-0 border-[var(--sa-border)] no-print">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold uppercase tracking-[0.03em] text-[var(--sa-navy)] dark:text-[var(--sa-accent-text)]">
                          Direct Statements
                        </span>
                        <button
                          type="button"
                          onClick={() => onNavigate('reports_hub')}
                          className="text-[11px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer shrink-0"
                        >
                          All ›
                        </button>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        {[
                          { label: 'Trial Balance', screen: 'report_trial_balance' as ScreenId },
                          { label: 'Profit & Loss', screen: 'report_pnl' as ScreenId },
                          { label: 'Balance Sheet', screen: 'report_balance_sheet' as ScreenId },
                          { label: 'Ledger Book', screen: 'report_ledger' as ScreenId },
                        ].map((rep, rIdx) => (
                          <button
                            key={rep.screen}
                            type="button"
                            onClick={() => onNavigate(rep.screen)}
                            className={`${rIdx >= 2 ? 'sa-desk-pulse-extra ' : ''}px-2 py-1 rounded-[2px] border border-[var(--sa-border)] bg-[var(--sa-surface-alt)]/70 hover:bg-[var(--sa-select-bg)] hover:border-[var(--sa-navy)] text-[11.5px] font-semibold text-[var(--sa-text)] text-left truncate cursor-pointer transition-colors`}
                          >
                            {rep.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </section>

                {/* Business Snapshot 4x2 Matrix */}
                <section className="bg-[var(--sa-surface)] border border-[var(--sa-border-strong)] rounded-[4px] flex flex-col flex-[0.9] min-h-0 overflow-hidden">
                  <div className="px-3.5 py-1.5 bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] flex items-center justify-between gap-2 shrink-0">
                    <h2 className="font-display text-[13px] font-bold text-[var(--sa-navy)] dark:text-[var(--sa-accent-text)]">
                      Business Snapshot
                    </h2>
                    <div className="flex items-center gap-3 shrink-0">
                      {unreconciledCount > 0 && (
                        <button
                          type="button"
                          onClick={() => onNavigate('bank_reconciliation')}
                          className="text-[11.5px] font-semibold text-[var(--sa-warning)] hover:underline cursor-pointer whitespace-nowrap"
                        >
                          BRS Pending ({unreconciledCount}) ›
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => switchHomeView('overview')}
                        className="text-[12px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer whitespace-nowrap"
                      >
                        Open Visual Dashboard ›
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 sm:grid-rows-2 divide-x divide-y divide-[var(--sa-border)] flex-1">
                    {snapshotRows.map((row) => (
                      <button
                        key={row.label}
                        type="button"
                        onClick={row.onClick}
                        className="sa-desk-bottom-cell text-left hover:bg-[var(--sa-surface-alt)] cursor-pointer transition-colors duration-150 flex flex-col justify-center gap-1"
                      >
                        <div className="text-[12px] font-medium text-[var(--sa-muted)] truncate">
                          {row.label}
                        </div>
                        <div className={`font-mono text-[16px] xl:text-[18px] font-bold tabular-nums truncate ${row.cls}`}>
                          {row.value}
                        </div>
                        <div className="text-[11px] font-mono text-[var(--sa-muted)] truncate">
                          {row.sub}
                        </div>
                      </button>
                    ))}
                  </div>
                </section>

                {/* Recent Entries Full-Width Left Ledger */}
                <section className="bg-[var(--sa-surface)] border border-[var(--sa-border-strong)] rounded-[4px] flex flex-col flex-[1.4] min-h-0 overflow-hidden">
                  <div className="px-3.5 py-1.5 bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] flex items-center justify-between gap-2 shrink-0">
                    <h2 className="font-display text-[13px] font-bold text-[var(--sa-navy)] dark:text-[var(--sa-accent-text)]">
                      Recent Entries
                    </h2>
                    <button
                      type="button"
                      onClick={() => onNavigate('day_book')}
                      className="text-[12px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer whitespace-nowrap"
                    >
                      Day Book ›
                    </button>
                  </div>
                  <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                    {recentVouchers.length === 0 ? (
                      <div className="flex-1 px-4 py-4 flex flex-col items-center justify-center text-center text-[12.5px] text-[var(--sa-muted)] gap-2">
                        <div>No vouchers entered yet for this period.</div>
                        <button
                          type="button"
                          onClick={() => menuCallbacks.onOpenVoucher('Payment')}
                          className="px-3 py-1.5 rounded-[3px] bg-[var(--sa-navy)] text-white text-[12px] font-semibold cursor-pointer hover:opacity-90"
                        >
                          Record First Voucher
                        </button>
                      </div>
                    ) : (
                      <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-[var(--sa-border)]">
                        {recentVouchers.map((v) => (
                          <button
                            key={v.id}
                            type="button"
                            onClick={() =>
                              onNavigate('voucher_entry', { voucherType: v.voucherType, voucher: v, forceNewTab: true })
                            }
                            onContextMenu={(e) => {
                              e.preventDefault();
                              setCtxMenu({ x: e.clientX, y: e.clientY, v });
                            }}
                            className="w-full sa-desk-recent-row flex items-center justify-between gap-3 text-left hover:bg-[var(--sa-surface-alt)] cursor-pointer transition-colors duration-150"
                          >
                            <div className="min-w-0 flex items-center gap-3">
                              <span className="font-mono text-[11.5px] text-[var(--sa-muted)] whitespace-nowrap shrink-0 w-20">
                                {formatDateDisplay(v.date, company.dateFormat)}
                              </span>
                              <span className="px-1.5 py-0.5 rounded-[2px] bg-[var(--sa-surface-alt)] border border-[var(--sa-border)] font-mono text-[10.5px] font-semibold text-[var(--sa-navy)] dark:text-[var(--sa-accent-text)] whitespace-nowrap shrink-0">
                                {v.voucherType} #{v.voucherNo}
                              </span>
                              <span className="text-[12.5px] font-semibold text-[var(--sa-text)] truncate">
                                {v.partyLedgerName || v.entries[0]?.ledgerName || v.narration || v.voucherType}
                              </span>
                            </div>
                            <span className="font-mono text-[13px] font-bold tabular-nums text-[var(--sa-text)] shrink-0">
                              {fmt(v.totalDebitPaise || v.totalCreditPaise)}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="mt-auto px-3.5 py-1.5 border-t border-[var(--sa-border)] bg-[var(--sa-surface-alt)]/60 flex items-center justify-between gap-2 text-[11.5px] shrink-0 no-print">
                      <span className="text-[var(--sa-muted)]">
                        Click any entry to view or alter
                      </span>
                      <button
                        type="button"
                        onClick={() => onNavigate('day_book')}
                        className="font-mono text-[var(--sa-accent-text)] font-semibold hover:underline cursor-pointer"
                      >
                        {dataset.vouchers.length} total entr{dataset.vouchers.length === 1 ? 'y' : 'ies'} ›
                      </button>
                    </div>
                  </div>
                </section>
              </div>

              {/* RIGHT SIDE: Full-Height Vertical Command Board */}
              <aside className="min-w-0 min-h-0 md:h-full flex flex-col no-print">
                <ClassicControlMenu
                  variant="embedded"
                  companyName={company.name}
                  activeCompanyId={company.id}
                  isActive={isActive && homeView === 'desk'}
                  callbacks={menuCallbacks}
                />
              </aside>
            </div>
          </div>
        ) : (
          /* FULL VISUAL DASHBOARD: Zero-Scroll 3-Column Executive Cockpit */
          <div className="flex-1 min-h-0 overflow-y-auto lg:overflow-hidden bg-[var(--sa-bg)]">
            <div className="w-full lg:h-full min-h-full px-3 sm:px-4 py-2.5 flex flex-col gap-2.5">
              {/* Compact Company Header */}
              <section className="sa-card px-3.5 py-1.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 min-w-0">
                  <h1 className="font-display text-[15.5px] font-bold text-[var(--sa-text)] truncate">
                    {company.name} — Dashboard
                  </h1>
                  <div className="text-[11.5px] text-[var(--sa-muted)] font-mono tabular-nums truncate">
                    FY {formatDateDisplay(company.fyStart, company.dateFormat)} – {formatDateDisplay(company.fyEnd, company.dateFormat)}
                    {' · '}Period {formatDateDisplay(fromDate, company.dateFormat)} – {formatDateDisplay(toDate, company.dateFormat)}
                    {company.gstin ? ` · GSTIN ${company.gstin}` : ''}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => switchHomeView('desk')}
                  className="sa-btn !py-1 !px-2.5 text-[12px] no-print shrink-0"
                >
                  <Menu className="w-3.5 h-3.5 text-[var(--sa-accent-text)]" />
                  <span>Open Smart Desk</span>
                </button>
              </section>

              {/* 6-Cell KPI Strip */}
              <section className="sa-card overflow-hidden shrink-0">
                <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 divide-y md:divide-y-0 md:divide-x divide-[var(--sa-border)]">
                  {[
                    { label: 'Total Sales', value: fmt(pnl.salesTotal), sub: `${salesCount} invoice(s)`, cls: 'text-[var(--sa-navy)] dark:text-[var(--sa-primary)]', onClick: () => onNavigate('report_register', { registerType: 'Sales' }) },
                    { label: 'Total Purchases', value: fmt(pnl.purchaseTotal), sub: `${purchaseCount} bill(s)`, cls: 'text-[var(--sa-text)]', onClick: () => onNavigate('report_register', { registerType: 'Purchase' }) },
                    { label: 'Cash & Bank', value: formatDrCr(totalLiquiditySigned, { symbol: sym, decimals: dec, showZero: true }), sub: `${cashRows.length} cash · ${bankRows.length} bank`, cls: 'text-[var(--sa-accent-text)]', onClick: () => onNavigate('report_cash_bank', { reportTab: 'bank' }) },
                    { label: pnl.netProfit >= 0 ? 'Net Profit' : 'Net Loss', value: fmt(Math.abs(pnl.netProfit)), sub: `Margin ${ratios.netProfitMargin.toFixed(1)}%`, cls: pnl.netProfit >= 0 ? 'text-[var(--sa-success)]' : 'text-[var(--sa-danger)]', onClick: () => onNavigate('report_pnl') },
                    { label: 'Receivables', value: fmt(totalReceivablePaise), sub: `${receivables.length} pending`, cls: 'text-[var(--sa-text)]', onClick: () => onNavigate('report_outstanding', { reportTab: 'receivables' }) },
                    { label: 'Payables', value: fmt(totalPayablePaise), sub: `${payables.length} pending`, cls: 'text-[var(--sa-text)]', onClick: () => onNavigate('report_outstanding', { reportTab: 'payables' }) },
                  ].map((k) => (
                    <button
                      key={k.label}
                      type="button"
                      onClick={k.onClick}
                      className="px-3 py-2 text-left hover:bg-[var(--sa-select-bg)]/60 cursor-pointer flex flex-col justify-between gap-0.5 min-w-0"
                    >
                      <span className="text-[11px] font-semibold text-[var(--sa-muted)] truncate">{k.label}</span>
                      <span className={`font-mono text-[15px] font-bold tabular-nums leading-tight truncate ${k.cls}`}>{k.value}</span>
                      <span className="text-[10.5px] font-mono text-[var(--sa-muted)] truncate">{k.sub}</span>
                    </button>
                  ))}
                </div>
              </section>

              {/* 3-Column Zero-Scroll Cockpit Grid */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 flex-1 min-h-0 items-stretch">
                {/* Column 1 (5/12): Monthly Sales & Purchases + Recent Vouchers */}
                <div className="lg:col-span-5 flex flex-col gap-2.5 min-w-0 min-h-0">
                  <section className="sa-card overflow-hidden flex flex-col shrink-0">
                    <div className="sa-section-head !py-1.5 !px-3 shrink-0">
                      <span>Monthly Sales &amp; Purchases</span>
                      <div className="flex items-center gap-3 text-[11.5px] font-medium text-[var(--sa-text-secondary)] normal-case tracking-normal">
                        <span className="inline-flex items-center gap-1">
                          <span className="w-2 h-2 bg-[var(--sa-navy)] dark:bg-[var(--sa-primary)] inline-block rounded-[1px]" />
                          Sales
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span className="w-2 h-2 bg-[var(--sa-accent)] inline-block rounded-[1px]" />
                          Purchases
                        </span>
                      </div>
                    </div>
                    <div className="p-3">
                      {monthlyData.length === 0 ? (
                        <div className="py-8 text-center text-[12.5px] text-[var(--sa-muted)]">Select a valid accounting period to inspect monthly trends.</div>
                      ) : (
                        <div className="flex gap-2">
                          <div className="w-14 shrink-0 flex flex-col justify-between text-right text-[10.5px] font-mono text-[var(--sa-muted)] tabular-nums h-44 pb-5">
                            <span>{formatCompactAxis(maxMonthlyVal, sym)}</span>
                            <span>{formatCompactAxis(Math.round(maxMonthlyVal * 0.5), sym)}</span>
                            <span>{sym}0</span>
                          </div>
                          <div className="flex-1 min-w-0 overflow-x-auto">
                            <div className="min-w-[340px] relative">
                              <div className="absolute inset-x-0 top-0 h-[156px] flex flex-col justify-between pointer-events-none">
                                <div className="border-t border-dashed border-[var(--sa-border)]" />
                                <div className="border-t border-dashed border-[var(--sa-border)]" />
                                <div className="border-t border-dashed border-[var(--sa-border)]" />
                                <div className="border-t border-[var(--sa-border-strong)]" />
                              </div>
                              <div className="relative flex items-end justify-between gap-1 h-44">
                                {monthlyData.map((m) => {
                                  const sH = maxMonthlyVal > 0 ? Math.max(m.sales > 0 ? 4 : 0, Math.round((m.sales / totalBarBase) * 148)) : 0;
                                  const pH = maxMonthlyVal > 0 ? Math.max(m.purchases > 0 ? 4 : 0, Math.round((m.purchases / totalBarBase) * 148)) : 0;
                                  return (
                                    <div key={m.key} className="flex-1 flex flex-col items-center gap-1 min-w-[24px]">
                                      <div className="w-full flex items-end justify-center gap-[3px] h-[156px]">
                                        <div title={`${m.label} Sales: ${fmt(m.sales)}`} style={{ height: `${sH}px` }} className="w-3 bg-[var(--sa-navy)] dark:bg-[var(--sa-primary)] rounded-t-[1px] transition-all" />
                                        <div title={`${m.label} Purchases: ${fmt(m.purchases)}`} style={{ height: `${pH}px` }} className="w-3 bg-[var(--sa-accent)] rounded-t-[1px] transition-all" />
                                      </div>
                                      <span className="text-[10.5px] font-mono text-[var(--sa-muted)] whitespace-nowrap">{m.label}</span>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          </div>
                        </div>
                      )}
                      <div className="mt-2.5 pt-2.5 border-t border-[var(--sa-border)] grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-[11.5px]">
                        {[
                          { label: 'Sales', amt: pnl.salesTotal, cls: 'bg-[var(--sa-navy)] dark:bg-[var(--sa-primary)]', onClick: () => onNavigate('report_register', { registerType: 'Sales' }) },
                          { label: 'Purchases', amt: pnl.purchaseTotal, cls: 'bg-[var(--sa-accent)]', onClick: () => onNavigate('report_register', { registerType: 'Purchase' }) },
                          { label: pnl.grossProfit >= 0 ? 'Gross Profit' : 'Gross Loss', amt: pnl.grossProfit, cls: pnl.grossProfit >= 0 ? 'bg-[var(--sa-success)]' : 'bg-[var(--sa-danger)]', onClick: () => onNavigate('report_pnl') },
                          { label: pnl.netProfit >= 0 ? 'Net Profit' : 'Net Loss', amt: pnl.netProfit, cls: pnl.netProfit >= 0 ? 'bg-[var(--sa-success)]' : 'bg-[var(--sa-danger)]', onClick: () => onNavigate('report_pnl') },
                        ].map((item) => (
                          <button key={item.label} type="button" onClick={item.onClick} className="text-left cursor-pointer group min-w-0">
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-[var(--sa-muted)] font-medium group-hover:text-[var(--sa-text)] truncate">{item.label}</span>
                              <span className="font-mono font-bold tabular-nums shrink-0">{fmt(Math.abs(item.amt))}</span>
                            </div>
                            <div className="mt-1 h-1.5 w-full bg-[var(--sa-surface-alt)] rounded-[1px] overflow-hidden">
                              <div className={`h-full ${item.cls}`} style={{ width: `${Math.min(100, Math.round((Math.abs(item.amt) / directIndirectMax) * 100))}%` }} />
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  </section>

                  <section className="sa-card overflow-hidden flex flex-col flex-1 min-h-0">
                    <div className="sa-section-head !py-1.5 !px-3 shrink-0">
                      <span>Recent Vouchers ({dataset.vouchers.length})</span>
                      <button type="button" onClick={() => onNavigate('day_book')} className="text-[11.5px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer no-print normal-case tracking-normal">
                        Open Day Book ›
                      </button>
                    </div>
                    <div className="flex-1 min-h-0 overflow-auto">
                      <table className="w-full text-[12.5px] border-collapse">
                        <thead className="sticky top-0 z-10 bg-[var(--sa-surface-alt)]">
                          <tr>
                            <th className="px-2.5 py-1.5 text-left font-bold">Date</th>
                            <th className="px-2.5 py-1.5 text-left font-bold">Type</th>
                            <th className="px-2.5 py-1.5 text-left font-bold">No.</th>
                            <th className="px-2.5 py-1.5 text-left font-bold">Party / Particulars</th>
                            <th className="px-2.5 py-1.5 text-right font-bold">Amount</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--sa-border)]">
                          {recentVouchers.length === 0 ? (
                            <tr><td colSpan={5} className="px-3 py-8 text-center text-[var(--sa-muted)]">No vouchers recorded yet.</td></tr>
                          ) : (
                            recentVouchers.map((v) => (
                              <tr
                                key={v.id}
                                onClick={() => onNavigate('voucher_entry', { voucherType: v.voucherType, voucher: v, forceNewTab: true })}
                                onContextMenu={(e) => {
                                  e.preventDefault();
                                  setCtxMenu({ x: e.clientX, y: e.clientY, v });
                                }}
                                className="hover:bg-[var(--sa-select-bg)] cursor-pointer"
                              >
                                <td className="px-2.5 py-1.5 font-mono text-[var(--sa-muted)] whitespace-nowrap">{formatDateDisplay(v.date, company.dateFormat)}</td>
                                <td className="px-2.5 py-1.5 font-semibold whitespace-nowrap">{v.voucherType}</td>
                                <td className="px-2.5 py-1.5 font-mono whitespace-nowrap">{v.voucherNo}</td>
                                <td className="px-2.5 py-1.5 font-medium truncate max-w-[170px]">{v.partyLedgerName || v.entries[0]?.ledgerName || v.narration || v.voucherType}</td>
                                <td className="px-2.5 py-1.5 text-right font-mono font-bold tabular-nums whitespace-nowrap">{fmt(v.totalDebitPaise || v.totalCreditPaise)}</td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                    <div className="mt-auto px-3 py-1.5 border-t border-[var(--sa-border)] bg-[var(--sa-surface-alt)] flex items-center justify-between text-[11.5px] shrink-0 no-print">
                      <span className="text-[var(--sa-muted)]">
                        {periodVouchers.length} posting entr{periodVouchers.length === 1 ? 'y' : 'ies'} in period
                      </span>
                      <button type="button" onClick={() => onNavigate('day_book')} className="font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer">
                        View All ›
                      </button>
                    </div>
                  </section>
                </div>

                {/* Column 2 (4/12): Outstanding Bills + Cash & Bank Accounts */}
                <div className="lg:col-span-4 flex flex-col gap-2.5 min-w-0 min-h-0">
                  <section className="sa-card overflow-hidden flex flex-col flex-[1.3] min-h-0">
                    <div className="sa-section-head !py-1.5 !px-3 shrink-0">
                      <div className="flex items-center gap-2">
                        <span>Outstandings</span>
                        <div className="inline-flex border border-[var(--sa-border-strong)] rounded-[2px] overflow-hidden no-print normal-case tracking-normal">
                          <button type="button" onClick={() => setOsView('receivables')} className={`px-2 py-0.5 text-[11px] font-semibold cursor-pointer ${osView === 'receivables' ? 'bg-[var(--sa-navy)] text-white' : 'bg-[var(--sa-surface)] text-[var(--sa-text-secondary)]'}`}>
                            Rec ({receivables.length})
                          </button>
                          <button type="button" onClick={() => setOsView('payables')} className={`px-2 py-0.5 text-[11px] font-semibold cursor-pointer ${osView === 'payables' ? 'bg-[var(--sa-navy)] text-white' : 'bg-[var(--sa-surface)] text-[var(--sa-text-secondary)]'}`}>
                            Pay ({payables.length})
                          </button>
                        </div>
                      </div>
                      <button type="button" onClick={() => onNavigate('report_outstanding', { reportTab: osView })} className="text-[11.5px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer no-print normal-case tracking-normal">
                        Ageing ›
                      </button>
                    </div>
                    <div className="flex-1 min-h-0 overflow-auto">
                      <table className="w-full text-[12.5px] border-collapse">
                        <thead className="sticky top-0 z-10 bg-[var(--sa-surface-alt)]">
                          <tr>
                            <th className="px-2.5 py-1.5 text-left font-bold">Date</th>
                            <th className="px-2.5 py-1.5 text-left font-bold">Party Account</th>
                            <th className="px-2.5 py-1.5 text-right font-bold">Age</th>
                            <th className="px-2.5 py-1.5 text-right font-bold">Pending</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--sa-border)]">
                          {activeOutstandings.length === 0 ? (
                            <tr><td colSpan={4} className="px-3 py-8 text-center text-[var(--sa-muted)]">No pending {osView}.</td></tr>
                          ) : (
                            activeOutstandings.slice(0, 15).map((o, idx) => (
                              <tr key={`${o.partyLedgerId}_${o.billRef}_${idx}`} onClick={() => onNavigate('report_ledger', { ledgerId: o.partyLedgerId })} className="hover:bg-[var(--sa-select-bg)] cursor-pointer">
                                <td className="px-2.5 py-1.5 font-mono text-[var(--sa-muted)] whitespace-nowrap">{o.date === '2020-01-01' ? 'Op.' : formatDateDisplay(o.date, company.dateFormat)}</td>
                                <td className="px-2.5 py-1.5 font-semibold truncate max-w-[150px]" title={`${o.partyLedgerName} (${o.billRef})`}>{o.partyLedgerName}</td>
                                <td className="px-2.5 py-1.5 text-right font-mono text-[var(--sa-muted)] whitespace-nowrap">{o.ageDays}d</td>
                                <td className="px-2.5 py-1.5 text-right font-mono font-bold tabular-nums whitespace-nowrap">{fmt(o.pendingPaise)}</td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                    <div className="mt-auto px-3 py-1.5 border-t border-[var(--sa-border)] bg-[var(--sa-surface-alt)] flex items-center justify-between text-[11.5px] shrink-0">
                      <span className="text-[var(--sa-muted)]">
                        Total {osView === 'receivables' ? 'Receivable' : 'Payable'} ({activeOutstandings.length} bills)
                      </span>
                      <span className="font-mono font-bold tabular-nums text-[var(--sa-text)]">
                        {fmt(osView === 'receivables' ? totalReceivablePaise : totalPayablePaise)}
                      </span>
                    </div>
                  </section>

                  <section className="sa-card overflow-hidden flex flex-col flex-1 min-h-0">
                    <div className="sa-section-head !py-1.5 !px-3 shrink-0">
                      <span>Cash &amp; Bank Accounts</span>
                      <button type="button" onClick={() => onNavigate('report_cash_bank', { reportTab: 'bank' })} className="text-[11.5px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer no-print normal-case tracking-normal">
                        View Book ›
                      </button>
                    </div>
                    <div className="divide-y divide-[var(--sa-border)] text-[12.5px] flex-1 min-h-0 overflow-y-auto">
                      {[...cashRows, ...bankRows].length === 0 ? (
                        <div className="px-3 py-6 text-center text-[var(--sa-muted)]">No Cash or Bank accounts configured.</div>
                      ) : (
                        [...cashRows, ...bankRows].map((r) => (
                          <button key={r.ledger.id} type="button" onClick={() => onNavigate('report_ledger', { ledgerId: r.ledger.id })} className="w-full px-3 py-2 flex items-center justify-between text-left hover:bg-[var(--sa-select-bg)] cursor-pointer gap-2">
                            <div className="min-w-0">
                              <div className="font-semibold truncate leading-tight">{r.ledger.name}</div>
                              <div className="text-[10.5px] text-[var(--sa-muted)] truncate">{r.groupName}</div>
                            </div>
                            <div className="font-mono font-bold tabular-nums shrink-0">
                              {formatDrCr(r.closingSignedDr, { symbol: sym, decimals: dec, showZero: true })}
                            </div>
                          </button>
                        ))
                      )}
                    </div>
                    <div className="mt-auto px-3 py-1.5 border-t border-[var(--sa-border)] bg-[var(--sa-surface-alt)] flex items-center justify-between text-[11.5px] shrink-0">
                      {unreconciledCount > 0 ? (
                        <>
                          <span className="text-[var(--sa-warning)] font-semibold">{unreconciledCount} unreconciled item(s)</span>
                          <button type="button" onClick={() => onNavigate('bank_reconciliation')} className="font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer">Reconcile ›</button>
                        </>
                      ) : (
                        <>
                          <span className="text-[var(--sa-muted)]">Total Liquidity ({cashRows.length + bankRows.length} a/c)</span>
                          <span className="font-mono font-bold tabular-nums text-[var(--sa-accent-text)]">
                            {formatDrCr(totalLiquiditySigned, { symbol: sym, decimals: dec, showZero: true })}
                          </span>
                        </>
                      )}
                    </div>
                  </section>
                </div>

                {/* Column 3 (3/12): Tax & Key Ratios + Stock Watch + Reports & Quick Actions */}
                <div className="lg:col-span-3 flex flex-col gap-2.5 min-w-0 min-h-0">
                  <section className="sa-card overflow-hidden shrink-0">
                    <div className="sa-section-head !py-1.5 !px-3">
                      <span>Tax &amp; Key Ratios</span>
                      <button type="button" onClick={() => onNavigate('report_ratio')} className="text-[11.5px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer no-print normal-case tracking-normal">
                        All ›
                      </button>
                    </div>
                    <div className="divide-y divide-[var(--sa-border)] text-[12px]">
                      {[
                        { label: gst.netTotalPayable >= 0 ? 'Net GST Payable' : 'Excess GST ITC', val: fmt(Math.abs(gst.netTotalPayable)), cls: gst.netTotalPayable > 0 ? 'text-[var(--sa-warning)]' : 'text-[var(--sa-accent-text)]', onClick: () => onNavigate('report_gst') },
                        { label: 'Closing Stock Value', val: fmt(bs.closingStockPaise), cls: 'text-[var(--sa-text)]', onClick: () => onNavigate('report_stock_summary') },
                        { label: 'Working Capital', val: fmt(ratios.workingCapitalPaise), cls: ratios.workingCapitalPaise >= 0 ? 'text-[var(--sa-text)]' : 'text-[var(--sa-danger)]', onClick: () => onNavigate('report_ratio') },
                        { label: 'Gross Profit Margin', val: `${ratios.grossProfitMargin.toFixed(1)}%`, cls: 'text-[var(--sa-text)]', onClick: () => onNavigate('report_ratio') },
                        { label: 'Net Profit Margin', val: `${ratios.netProfitMargin.toFixed(1)}%`, cls: pnl.netProfit >= 0 ? 'text-[var(--sa-success)]' : 'text-[var(--sa-danger)]', onClick: () => onNavigate('report_ratio') },
                        { label: 'Current Ratio', val: `${ratios.currentRatio.toFixed(2)} : 1`, cls: 'text-[var(--sa-text)]', onClick: () => onNavigate('report_ratio') },
                        { label: 'Quick Ratio', val: `${ratios.quickRatio.toFixed(2)} : 1`, cls: 'text-[var(--sa-text)]', onClick: () => onNavigate('report_ratio') },
                        { label: 'Debt / Equity', val: `${ratios.debtEquityRatio.toFixed(2)} : 1`, cls: 'text-[var(--sa-text)]', onClick: () => onNavigate('report_ratio') },
                      ].map((item) => (
                        <button key={item.label} type="button" onClick={item.onClick} className="w-full px-3 py-1.5 flex items-center justify-between text-left hover:bg-[var(--sa-select-bg)] cursor-pointer gap-2">
                          <span className="text-[var(--sa-text-secondary)] font-medium truncate">{item.label}</span>
                          <span className={`font-mono font-bold tabular-nums shrink-0 ${item.cls}`}>{item.val}</span>
                        </button>
                      ))}
                    </div>
                  </section>

                  <section className="sa-card overflow-hidden flex flex-col flex-[0.9] min-h-0">
                    <div className="sa-section-head !py-1.5 !px-3 shrink-0">
                      <span>{lowStockAlerts.length > 0 ? `Stock Alerts (${lowStockAlerts.length})` : 'Top Stock Items'}</span>
                      <button type="button" onClick={() => onNavigate('report_stock_summary')} className="text-[11.5px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer no-print normal-case tracking-normal">
                        Summary ›
                      </button>
                    </div>
                    <div className="divide-y divide-[var(--sa-border)] text-[12px] flex-1 min-h-0 overflow-y-auto">
                      {lowStockAlerts.length > 0 ? (
                        lowStockAlerts.slice(0, 6).map((s) => (
                          <button key={s.item.id} type="button" onClick={() => onNavigate('report_stock_ledger', { reportTab: s.item.id })} className="w-full px-3 py-1.5 flex items-center justify-between text-left hover:bg-[var(--sa-select-bg)] cursor-pointer gap-2">
                            <span className="truncate font-medium">{s.item.name}</span>
                            <span className="font-mono font-bold tabular-nums text-[var(--sa-warning)] shrink-0">{s.closingQty} {s.item.unitSymbol}</span>
                          </button>
                        ))
                      ) : topStockItems.length > 0 ? (
                        topStockItems.map((s) => (
                          <button key={s.item.id} type="button" onClick={() => onNavigate('report_stock_ledger', { reportTab: s.item.id })} className="w-full px-3 py-1.5 flex items-center justify-between text-left hover:bg-[var(--sa-select-bg)] cursor-pointer gap-2">
                            <span className="truncate font-medium">{s.item.name}</span>
                            <span className="font-mono font-bold tabular-nums text-[var(--sa-text)] shrink-0">{fmt(s.closingValuePaise)}</span>
                          </button>
                        ))
                      ) : (
                        <div className="px-3 py-4 text-[12px] text-[var(--sa-muted)] text-center">No stock items configured yet.</div>
                      )}
                    </div>
                  </section>

                  <section className="sa-card overflow-hidden flex flex-col flex-[1.1] min-h-0 no-print">
                    <div className="sa-section-head !py-1.5 !px-3 shrink-0">
                      <span>Recent Reports &amp; Quick Access</span>
                      <button type="button" onClick={() => onNavigate('reports_hub')} className="text-[11.5px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer normal-case tracking-normal">
                        All ›
                      </button>
                    </div>
                    <div className="divide-y divide-[var(--sa-border)] text-[12px] flex-1 min-h-0 overflow-y-auto">
                      {(recentReports.length >= 6
                        ? recentReports.slice(0, 8)
                        : [
                            ...recentReports,
                            ...[
                              { title: 'Trial Balance', screen: 'report_trial_balance' as ScreenId },
                              { title: 'Profit & Loss Statement', screen: 'report_pnl' as ScreenId },
                              { title: 'Balance Sheet', screen: 'report_balance_sheet' as ScreenId },
                              { title: 'Transaction Day Book', screen: 'day_book' as ScreenId },
                              { title: 'GSTR-3B / GSTR-1 Summary', screen: 'report_gst' as ScreenId },
                              { title: 'Outstanding Ageing', screen: 'report_outstanding' as ScreenId },
                              { title: 'Stock Summary', screen: 'report_stock_summary' as ScreenId },
                              { title: 'Exception Reports & Audit', screen: 'exception_audit' as ScreenId },
                            ].filter((d) => !recentReports.some((r) => r.screen === d.screen)),
                          ].slice(0, 8)
                      ).map((rep) => (
                        <button key={rep.screen} type="button" onClick={() => onNavigate(rep.screen)} className="w-full px-3 py-1.5 flex items-center justify-between text-left hover:bg-[var(--sa-select-bg)] cursor-pointer gap-2">
                          <span className="font-semibold truncate">{rep.title}</span>
                          <span className="font-mono text-[10.5px] text-[var(--sa-muted)] shrink-0">Open</span>
                        </button>
                      ))}
                    </div>
                    <div className="mt-auto p-2 border-t border-[var(--sa-border)] bg-[var(--sa-surface-alt)] grid grid-cols-2 gap-1.5 shrink-0">
                      <button type="button" onClick={() => onNavigate('statutory_utilities')} className="px-2 py-1 rounded-[2px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] hover:bg-[var(--sa-select-bg)] text-[11px] font-semibold text-left truncate cursor-pointer">
                        GSTR-9 / CMP-08
                      </button>
                      <button type="button" onClick={() => onNavigate('statutory_utilities')} className="px-2 py-1 rounded-[2px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] hover:bg-[var(--sa-select-bg)] text-[11px] font-semibold text-left truncate cursor-pointer">
                        PF ECR / Form 16
                      </button>
                      <button type="button" onClick={() => onNavigate('advanced_inventory')} className="px-2 py-1 rounded-[2px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] hover:bg-[var(--sa-select-bg)] text-[11px] font-semibold text-left truncate cursor-pointer">
                        Stock Ageing / SO-PO
                      </button>
                      <button type="button" onClick={() => onNavigate('power_reports')} className="px-2 py-1 rounded-[2px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] hover:bg-[var(--sa-select-bg)] text-[11px] font-semibold text-left truncate cursor-pointer">
                        Scenario / Group Co.
                      </button>
                    </div>
                  </section>
                </div>
              </div>
            </div>
          </div>
        )}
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
