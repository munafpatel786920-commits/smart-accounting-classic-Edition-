import { useEffect, useMemo, useState } from 'react';
import { LayoutDashboard, Menu, PanelRightClose, PanelRightOpen } from 'lucide-react';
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
  onBack?: () => void;
}

const RAIL_STORAGE_KEY = 'sa_desk_rail_collapsed_v1';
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
  const [leftTab, setLeftTab] = useState<'summary' | 'recent'>('summary');
  const [osView, setOsView] = useState<'receivables' | 'payables'>('receivables');
  const [railCollapsed, setRailCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(RAIL_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });

  const toggleRail = () => {
    setRailCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(RAIL_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // ignore storage error
      }
      return next;
    });
  };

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
        .slice(0, 8),
    [dataset.vouchers]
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

  const quickRailKeys: { k: string; label: string; action: () => void }[] = [
    { k: 'F2', label: 'Date', action: () => onOpenDateModal?.() },
    { k: 'F3', label: 'Company', action: () => onNavigate('companies') },
    { k: 'F4', label: 'Contra', action: () => menuCallbacks.onOpenVoucher('Contra') },
    { k: 'F5', label: 'Payment', action: () => menuCallbacks.onOpenVoucher('Payment') },
    { k: 'F6', label: 'Receipt', action: () => menuCallbacks.onOpenVoucher('Receipt') },
    { k: 'F7', label: 'Journal', action: () => menuCallbacks.onOpenVoucher('Journal') },
    { k: 'F8', label: 'Sales', action: () => menuCallbacks.onOpenVoucher('Sales') },
    { k: 'F9', label: 'Purchase', action: () => menuCallbacks.onOpenVoucher('Purchase') },
    { k: 'F10', label: 'Other Vch', action: () => onOpenOtherVouchers?.() },
    { k: 'F11', label: 'Features', action: () => onNavigate('company_features') },
    { k: 'F12', label: 'Settings', action: () => onNavigate('settings') },
  ];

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
        <div className="h-9 bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] px-3 flex items-center justify-between gap-2 shrink-0 no-print">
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

          <span className="text-[11px] font-mono text-[var(--sa-muted)] hidden sm:inline whitespace-nowrap">
            {homeView === 'desk'
              ? '↑↓ / Letter / Enter · H Dashboard · / Search · Alt+Q Menu Anywhere'
              : 'Esc Smart Desk · Click any metric or row to drill down'}
          </span>
        </div>

        {homeView === 'desk' ? (
          /* SMART DESK: Calm Company Context Left | Centered Floating Single Menu Right */
          <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden">
            <section className="lg:w-[48%] xl:w-[46%] shrink-0 lg:shrink bg-[var(--sa-surface)] lg:border-r border-[var(--sa-border)] px-6 py-5 flex flex-col min-h-0 lg:overflow-y-auto">
              <div className="flex items-start justify-between gap-4 pb-4 border-b border-[var(--sa-border)]">
                <button
                  type="button"
                  onClick={() => onOpenPeriodModal?.()}
                  className="text-left group cursor-pointer"
                  title="Change Period (Alt+F2)"
                >
                  <div className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-[var(--sa-accent-text)]">
                    Active Period
                  </div>
                  <div className="mt-0.5 text-[14px] font-bold font-mono tabular-nums text-[var(--sa-text)] group-hover:underline">
                    {formatDateDisplay(fromDate, company.dateFormat)} – {formatDateDisplay(toDate, company.dateFormat)}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => onOpenDateModal?.()}
                  className="text-right group cursor-pointer"
                  title="Change Active Voucher Date (F2)"
                >
                  <div className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-[var(--sa-accent-text)]">
                    Active Date
                  </div>
                  <div className="mt-0.5 text-[14px] font-bold font-mono tabular-nums text-[var(--sa-text)] group-hover:underline">
                    {formatWeekdayDate(currentDate || toDate, company.dateFormat)}
                  </div>
                </button>
              </div>

              <div className="pt-4 pb-3 border-b-2 border-[var(--sa-navy)]/75 dark:border-[var(--sa-accent)]/60 flex items-end justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-[var(--sa-muted)]">
                    Active Company
                  </div>
                  <h1 className="mt-0.5 font-display text-[19px] font-bold text-[var(--sa-text)] truncate">
                    {company.name}
                  </h1>
                  {company.gstin && (
                    <div className="text-[11.5px] font-mono text-[var(--sa-muted)] mt-0.5">
                      GSTIN: {company.gstin}
                    </div>
                  )}
                </div>

                <div className="text-right shrink-0">
                  <div className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-[var(--sa-muted)]">
                    Last Entry
                  </div>
                  <div className="mt-0.5 font-mono text-[14px] font-bold tabular-nums text-[var(--sa-text)]">
                    {lastEntryDate ? formatDateDisplay(lastEntryDate, company.dateFormat) : 'No Entries'}
                  </div>
                  <div className="text-[11px] font-mono text-[var(--sa-muted)] mt-0.5">
                    {dataset.vouchers.length} voucher{dataset.vouchers.length === 1 ? '' : 's'}
                  </div>
                </div>
              </div>

              <div className="mt-5 flex items-center justify-between gap-2 border-b border-[var(--sa-border)] pb-1.5 no-print">
                <div className="flex items-center gap-4 text-[12.5px]">
                  <button
                    type="button"
                    onClick={() => setLeftTab('summary')}
                    className={`pb-1 -mb-[7px] border-b-2 font-semibold cursor-pointer transition-colors ${
                      leftTab === 'summary'
                        ? 'border-[var(--sa-accent)] text-[var(--sa-text)]'
                        : 'border-transparent text-[var(--sa-muted)] hover:text-[var(--sa-text)]'
                    }`}
                  >
                    At a Glance
                  </button>
                  <button
                    type="button"
                    onClick={() => setLeftTab('recent')}
                    className={`pb-1 -mb-[7px] border-b-2 font-semibold cursor-pointer transition-colors ${
                      leftTab === 'recent'
                        ? 'border-[var(--sa-accent)] text-[var(--sa-text)]'
                        : 'border-transparent text-[var(--sa-muted)] hover:text-[var(--sa-text)]'
                    }`}
                  >
                    Recent Vouchers ({recentVouchers.length})
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => switchHomeView('overview')}
                  className="text-[11.5px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer"
                >
                  Full Dashboard ›
                </button>
              </div>

              {leftTab === 'summary' ? (
                <div className="mt-1 divide-y divide-[var(--sa-border)]/70">
                  {snapshotRows.map((row) => (
                    <button
                      key={row.label}
                      type="button"
                      onClick={row.onClick}
                      className="w-full py-2.5 px-1 flex items-center justify-between gap-3 text-left hover:bg-[var(--sa-surface-alt)] rounded-[2px] cursor-pointer transition-colors"
                    >
                      <div className="min-w-0">
                        <span className="text-[13.5px] font-semibold text-[var(--sa-text)]">{row.label}</span>
                        <span className="ml-2 text-[11.5px] text-[var(--sa-muted)] font-mono">{row.sub}</span>
                      </div>
                      <span className={`font-mono text-[13.5px] font-bold tabular-nums shrink-0 ${row.cls}`}>
                        {row.value}
                      </span>
                    </button>
                  ))}
                  {unreconciledCount > 0 && (
                    <button
                      type="button"
                      onClick={() => onNavigate('bank_reconciliation')}
                      className="w-full py-2 px-1 flex items-center justify-between gap-3 text-left hover:bg-[var(--sa-surface-alt)] rounded-[2px] cursor-pointer"
                    >
                      <span className="text-[12.5px] font-semibold text-[var(--sa-warning)]">
                        Bank Reconciliation Pending
                      </span>
                      <span className="font-mono text-[12px] font-bold text-[var(--sa-warning)]">
                        {unreconciledCount} item{unreconciledCount === 1 ? '' : 's'}
                      </span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="mt-1 divide-y divide-[var(--sa-border)]/70">
                  {recentVouchers.length === 0 ? (
                    <div className="py-10 text-center text-[13px] text-[var(--sa-muted)]">
                      No vouchers entered yet. Press <strong>V</strong> in Smart Desk to start.
                    </div>
                  ) : (
                    recentVouchers.map((v) => (
                      <button
                        key={v.id}
                        type="button"
                        onClick={() => onNavigate('voucher_entry', { voucherType: v.voucherType, voucher: v, forceNewTab: true })}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          setCtxMenu({ x: e.clientX, y: e.clientY, v });
                        }}
                        className="w-full py-2 px-1 flex items-center justify-between gap-3 text-left hover:bg-[var(--sa-surface-alt)] rounded-[2px] cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="text-[13.5px] font-semibold text-[var(--sa-text)] truncate">
                            {v.partyLedgerName || v.entries[0]?.ledgerName || v.narration || v.voucherType}
                          </div>
                          <div className="text-[11px] font-mono text-[var(--sa-muted)]">
                            {formatDateDisplay(v.date, company.dateFormat)} · {v.voucherType} #{v.voucherNo}
                          </div>
                        </div>
                        <span className="font-mono text-[13px] font-bold tabular-nums text-[var(--sa-text)] shrink-0">
                          {fmt(v.totalDebitPaise || v.totalCreditPaise)}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              )}
            </section>

            <section className="flex-1 min-w-0 bg-[var(--sa-bg)]/55 flex items-center justify-center p-5 sm:p-8 lg:overflow-y-auto no-print">
              <ClassicControlMenu
                variant="embedded"
                companyName={company.name}
                activeCompanyId={company.id}
                isActive={isActive && homeView === 'desk'}
                callbacks={menuCallbacks}
              />
            </section>
          </div>
        ) : (
          /* FULL VISUAL DASHBOARD: KPIs, Monthly Bar Chart, Recent Vouchers, Outstandings, Ratios, Alerts */
          <div className="flex-1 overflow-y-auto bg-[var(--sa-bg)] p-3.5 sm:p-4 space-y-3.5">
            {/* Company Header */}
            <section className="sa-card px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h1 className="font-display text-[17px] font-bold text-[var(--sa-text)]">
                  {company.name} — Dashboard
                </h1>
                <div className="text-[12.5px] text-[var(--sa-muted)] font-mono tabular-nums">
                  FY {formatDateDisplay(company.fyStart, company.dateFormat)} – {formatDateDisplay(company.fyEnd, company.dateFormat)}
                  {' · '}Period {formatDateDisplay(fromDate, company.dateFormat)} – {formatDateDisplay(toDate, company.dateFormat)}
                  {company.gstin ? ` · GSTIN ${company.gstin}` : ''}
                </div>
              </div>
              <button
                type="button"
                onClick={() => switchHomeView('desk')}
                className="sa-btn text-[12px] no-print"
              >
                <Menu className="w-3.5 h-3.5 text-[var(--sa-accent-text)]" />
                <span>Open Smart Desk</span>
              </button>
            </section>

            {/* 6-Cell KPI Strip */}
            <section className="sa-card overflow-hidden">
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
                    className="p-3 text-left hover:bg-[var(--sa-select-bg)]/60 cursor-pointer flex flex-col justify-between gap-1 min-w-0"
                  >
                    <span className="text-[12px] font-semibold text-[var(--sa-muted)] truncate">{k.label}</span>
                    <span className={`font-mono text-[16px] font-bold tabular-nums leading-tight truncate ${k.cls}`}>{k.value}</span>
                    <span className="text-[11px] font-mono text-[var(--sa-muted)] truncate">{k.sub}</span>
                  </button>
                ))}
              </div>
            </section>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-start">
              {/* Left 8: Chart + Recent Vouchers + Outstandings */}
              <div className="lg:col-span-8 space-y-3.5 min-w-0">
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
                      <div className="py-8 text-center text-[13px] text-[var(--sa-muted)]">Select a valid accounting period to inspect monthly trends.</div>
                    ) : (
                      <div className="flex gap-2">
                        <div className="w-16 shrink-0 flex flex-col justify-between text-right text-[11px] font-mono text-[var(--sa-muted)] tabular-nums h-44 pb-5">
                          <span>{formatCompactAxis(maxMonthlyVal, sym)}</span>
                          <span>{formatCompactAxis(Math.round(maxMonthlyVal * 0.5), sym)}</span>
                          <span>{sym}0</span>
                        </div>
                        <div className="flex-1 min-w-0 overflow-x-auto">
                          <div className="min-w-[400px] relative">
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
                                      <div title={`${m.label} Sales: ${fmt(m.sales)}`} style={{ height: `${sH}px` }} className="w-3 bg-[var(--sa-navy)] dark:bg-[var(--sa-primary)] rounded-t-[1px]" />
                                      <div title={`${m.label} Purchases: ${fmt(m.purchases)}`} style={{ height: `${pH}px` }} className="w-3 bg-[var(--sa-accent)] rounded-t-[1px]" />
                                    </div>
                                    <span className="text-[11px] font-mono text-[var(--sa-muted)] whitespace-nowrap">{m.label}</span>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        </div>
                      </div>
                    )}
                    <div className="mt-3.5 pt-3 border-t border-[var(--sa-border)] grid grid-cols-2 sm:grid-cols-4 gap-3 text-[12.5px]">
                      {[
                        { label: 'Sales', amt: pnl.salesTotal, cls: 'bg-[var(--sa-navy)] dark:bg-[var(--sa-primary)]', onClick: () => onNavigate('report_register', { registerType: 'Sales' }) },
                        { label: 'Purchases', amt: pnl.purchaseTotal, cls: 'bg-[var(--sa-accent)]', onClick: () => onNavigate('report_register', { registerType: 'Purchase' }) },
                        { label: pnl.grossProfit >= 0 ? 'Gross Profit' : 'Gross Loss', amt: pnl.grossProfit, cls: pnl.grossProfit >= 0 ? 'bg-[var(--sa-success)]' : 'bg-[var(--sa-danger)]', onClick: () => onNavigate('report_pnl') },
                        { label: pnl.netProfit >= 0 ? 'Net Profit' : 'Net Loss', amt: pnl.netProfit, cls: pnl.netProfit >= 0 ? 'bg-[var(--sa-success)]' : 'bg-[var(--sa-danger)]', onClick: () => onNavigate('report_pnl') },
                      ].map((item) => (
                        <button key={item.label} type="button" onClick={item.onClick} className="text-left cursor-pointer group">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[var(--sa-muted)] font-medium group-hover:text-[var(--sa-text)]">{item.label}</span>
                            <span className="font-mono font-bold tabular-nums">{fmt(Math.abs(item.amt))}</span>
                          </div>
                          <div className="mt-1 h-1.5 w-full bg-[var(--sa-surface-alt)] rounded-[1px] overflow-hidden">
                            <div className={`h-full ${item.cls}`} style={{ width: `${Math.min(100, Math.round((Math.abs(item.amt) / directIndirectMax) * 100))}%` }} />
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                </section>

                <section className="sa-card overflow-hidden">
                  <div className="sa-section-head">
                    <span>Recent Vouchers ({dataset.vouchers.length} total)</span>
                    <button type="button" onClick={() => onNavigate('day_book')} className="text-[12px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer no-print">
                      Open Day Book
                    </button>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-[13.5px] border-collapse">
                      <thead>
                        <tr>
                          <th className="px-3 py-1.5 text-left font-bold">Date</th>
                          <th className="px-3 py-1.5 text-left font-bold">Type</th>
                          <th className="px-3 py-1.5 text-left font-bold">Voucher No.</th>
                          <th className="px-3 py-1.5 text-left font-bold">Party / Particulars</th>
                          <th className="px-3 py-1.5 text-right font-bold">Amount</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--sa-border)]">
                        {recentVouchers.length === 0 ? (
                          <tr><td colSpan={5} className="px-4 py-8 text-center text-[var(--sa-muted)]">No vouchers recorded yet.</td></tr>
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
                              <td className="px-3 py-1.5 font-mono text-[var(--sa-muted)] whitespace-nowrap">{formatDateDisplay(v.date, company.dateFormat)}</td>
                              <td className="px-3 py-1.5 font-semibold whitespace-nowrap">{v.voucherType}</td>
                              <td className="px-3 py-1.5 font-mono whitespace-nowrap">{v.voucherNo}</td>
                              <td className="px-3 py-1.5 font-medium">{v.partyLedgerName || v.entries[0]?.ledgerName || v.narration || v.voucherType}</td>
                              <td className="px-3 py-1.5 text-right font-mono font-bold tabular-nums whitespace-nowrap">{fmt(v.totalDebitPaise || v.totalCreditPaise)}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>

                <section className="sa-card overflow-hidden">
                  <div className="sa-section-head">
                    <div className="flex items-center gap-2.5">
                      <span>Outstanding Bills</span>
                      <div className="inline-flex border border-[var(--sa-border-strong)] rounded-[2px] overflow-hidden no-print">
                        <button type="button" onClick={() => setOsView('receivables')} className={`px-2 py-0.5 text-[11.5px] font-semibold cursor-pointer ${osView === 'receivables' ? 'bg-[var(--sa-navy)] text-white' : 'bg-[var(--sa-surface)] text-[var(--sa-text-secondary)]'}`}>
                          Receivables ({receivables.length})
                        </button>
                        <button type="button" onClick={() => setOsView('payables')} className={`px-2 py-0.5 text-[11.5px] font-semibold cursor-pointer ${osView === 'payables' ? 'bg-[var(--sa-navy)] text-white' : 'bg-[var(--sa-surface)] text-[var(--sa-text-secondary)]'}`}>
                          Payables ({payables.length})
                        </button>
                      </div>
                    </div>
                    <button type="button" onClick={() => onNavigate('report_outstanding', { reportTab: osView })} className="text-[12px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer no-print">
                      Ageing Report
                    </button>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-[13.5px] border-collapse">
                      <thead>
                        <tr>
                          <th className="px-3 py-1.5 text-left font-bold">Date</th>
                          <th className="px-3 py-1.5 text-left font-bold">Bill Ref</th>
                          <th className="px-3 py-1.5 text-left font-bold">Party Account</th>
                          <th className="px-3 py-1.5 text-right font-bold">Age</th>
                          <th className="px-3 py-1.5 text-right font-bold">Pending</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--sa-border)]">
                        {activeOutstandings.length === 0 ? (
                          <tr><td colSpan={5} className="px-4 py-6 text-center text-[var(--sa-muted)]">No pending {osView}.</td></tr>
                        ) : (
                          activeOutstandings.slice(0, 6).map((o, idx) => (
                            <tr key={`${o.partyLedgerId}_${o.billRef}_${idx}`} onClick={() => onNavigate('report_ledger', { ledgerId: o.partyLedgerId })} className="hover:bg-[var(--sa-select-bg)] cursor-pointer">
                              <td className="px-3 py-1.5 font-mono text-[var(--sa-muted)] whitespace-nowrap">{o.date === '2020-01-01' ? 'Opening' : formatDateDisplay(o.date, company.dateFormat)}</td>
                              <td className="px-3 py-1.5 font-mono whitespace-nowrap">{o.billRef}</td>
                              <td className="px-3 py-1.5 font-semibold">{o.partyLedgerName}</td>
                              <td className="px-3 py-1.5 text-right font-mono text-[var(--sa-muted)] whitespace-nowrap">{o.ageDays}d</td>
                              <td className="px-3 py-1.5 text-right font-mono font-bold tabular-nums whitespace-nowrap">{fmt(o.pendingPaise)}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>
              </div>

              {/* Right 4: Cash/Bank + Ratios/Tax + Stock Alerts + Recent Reports */}
              <div className="lg:col-span-4 space-y-3.5 min-w-0">
                <section className="sa-card overflow-hidden">
                  <div className="sa-section-head">
                    <span>Cash &amp; Bank Accounts</span>
                    <button type="button" onClick={() => onNavigate('report_cash_bank', { reportTab: 'bank' })} className="text-[12px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer no-print">
                      View Book
                    </button>
                  </div>
                  <div className="divide-y divide-[var(--sa-border)] text-[13px]">
                    {[...cashRows, ...bankRows].length === 0 ? (
                      <div className="px-3 py-4 text-center text-[var(--sa-muted)]">No Cash or Bank accounts configured.</div>
                    ) : (
                      [...cashRows, ...bankRows].map((r) => (
                        <button key={r.ledger.id} type="button" onClick={() => onNavigate('report_ledger', { ledgerId: r.ledger.id })} className="w-full px-3 py-2 flex items-center justify-between text-left hover:bg-[var(--sa-select-bg)] cursor-pointer gap-2">
                          <div className="min-w-0">
                            <div className="font-semibold truncate">{r.ledger.name}</div>
                            <div className="text-[11.5px] text-[var(--sa-muted)] truncate">{r.groupName}</div>
                          </div>
                          <div className="font-mono font-bold tabular-nums shrink-0">
                            {formatDrCr(r.closingSignedDr, { symbol: sym, decimals: dec, showZero: true })}
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                  {unreconciledCount > 0 && (
                    <div className="px-3 py-1.5 border-t border-[var(--sa-border)] bg-[var(--sa-surface-alt)] flex items-center justify-between text-[12px]">
                      <span className="text-[var(--sa-warning)] font-semibold">{unreconciledCount} unreconciled item(s)</span>
                      <button type="button" onClick={() => onNavigate('bank_reconciliation')} className="font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer">Reconcile</button>
                    </div>
                  )}
                </section>

                <section className="sa-card overflow-hidden">
                  <div className="sa-section-head">
                    <span>Tax &amp; Key Ratios</span>
                    <button type="button" onClick={() => onNavigate('report_ratio')} className="text-[12px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer no-print">
                      All Ratios
                    </button>
                  </div>
                  <div className="divide-y divide-[var(--sa-border)] text-[13px]">
                    {[
                      { label: gst.netTotalPayable >= 0 ? 'Net GST Payable' : 'Excess GST ITC', val: fmt(Math.abs(gst.netTotalPayable)), cls: gst.netTotalPayable > 0 ? 'text-[var(--sa-warning)]' : 'text-[var(--sa-accent-text)]', onClick: () => onNavigate('report_gst') },
                      { label: 'Closing Stock Value', val: fmt(bs.closingStockPaise), cls: 'text-[var(--sa-text)]', onClick: () => onNavigate('report_stock_summary') },
                      { label: 'Gross Profit Margin', val: `${ratios.grossProfitMargin.toFixed(1)}%`, cls: 'text-[var(--sa-text)]', onClick: () => onNavigate('report_ratio') },
                      { label: 'Net Profit Margin', val: `${ratios.netProfitMargin.toFixed(1)}%`, cls: pnl.netProfit >= 0 ? 'text-[var(--sa-success)]' : 'text-[var(--sa-danger)]', onClick: () => onNavigate('report_ratio') },
                      { label: 'Current Ratio', val: `${ratios.currentRatio.toFixed(2)} : 1`, cls: 'text-[var(--sa-text)]', onClick: () => onNavigate('report_ratio') },
                      { label: 'Quick Ratio', val: `${ratios.quickRatio.toFixed(2)} : 1`, cls: 'text-[var(--sa-text)]', onClick: () => onNavigate('report_ratio') },
                    ].map((item) => (
                      <button key={item.label} type="button" onClick={item.onClick} className="w-full px-3 py-1.5 flex items-center justify-between text-left hover:bg-[var(--sa-select-bg)] cursor-pointer gap-2">
                        <span className="text-[var(--sa-text-secondary)] font-medium">{item.label}</span>
                        <span className={`font-mono font-bold tabular-nums shrink-0 ${item.cls}`}>{item.val}</span>
                      </button>
                    ))}
                  </div>
                </section>

                <section className="sa-card overflow-hidden">
                  <div className="sa-section-head">
                    <span>Stock Alerts</span>
                    <button type="button" onClick={() => onNavigate('report_stock_summary')} className="text-[12px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer no-print">
                      Stock Summary
                    </button>
                  </div>
                  {lowStockAlerts.length === 0 ? (
                    <div className="px-3 py-3 text-[12.5px] text-[var(--sa-muted)]">All {stockRows.length} tracked stock items are healthy.</div>
                  ) : (
                    <div className="divide-y divide-[var(--sa-border)] text-[13px]">
                      {lowStockAlerts.slice(0, 5).map((s) => (
                        <button key={s.item.id} type="button" onClick={() => onNavigate('report_stock_ledger', { reportTab: s.item.id })} className="w-full px-3 py-1.5 flex items-center justify-between text-left hover:bg-[var(--sa-select-bg)] cursor-pointer gap-2">
                          <span className="truncate font-medium">{s.item.name}</span>
                          <span className="font-mono font-bold tabular-nums text-[var(--sa-warning)] shrink-0">{s.closingQty} {s.item.unitSymbol}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </section>

                <section className="sa-card overflow-hidden no-print">
                  <div className="sa-section-head">
                    <span>Recent Reports</span>
                    <button type="button" onClick={() => onNavigate('reports_hub')} className="text-[12px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer">
                      All Reports
                    </button>
                  </div>
                  <div className="divide-y divide-[var(--sa-border)] text-[13px]">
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
                      <button key={rep.screen} type="button" onClick={() => onNavigate(rep.screen)} className="w-full px-3 py-1.5 flex items-center justify-between text-left hover:bg-[var(--sa-select-bg)] cursor-pointer">
                        <span className="font-semibold truncate">{rep.title}</span>
                        <span className="font-mono text-[11px] text-[var(--sa-muted)] shrink-0">Open</span>
                      </button>
                    ))}
                  </div>
                </section>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Slim Right-Edge Quick Function Keys Rail */}
      <aside
        className={`hidden md:flex flex-col shrink-0 bg-[var(--sa-surface-alt)] border-l border-[var(--sa-border-strong)] no-print transition-[width] duration-150 ${
          railCollapsed ? 'w-10' : 'w-[126px]'
        }`}
        aria-label="Quick Function Keys"
      >
        <div className="h-9 px-1.5 border-b border-[var(--sa-border)] flex items-center justify-between shrink-0">
          {!railCollapsed && (
            <span className="text-[10.5px] font-bold uppercase tracking-[0.07em] text-[var(--sa-muted)] pl-1 truncate">
              Quick Keys
            </span>
          )}
          <button
            type="button"
            onClick={toggleRail}
            title={railCollapsed ? 'Expand Quick Keys Rail' : 'Collapse Quick Keys Rail'}
            className="w-6 h-6 rounded-[2px] hover:bg-[var(--sa-surface-hover)] text-[var(--sa-muted)] hover:text-[var(--sa-text)] inline-flex items-center justify-center cursor-pointer mx-auto"
          >
            {railCollapsed ? <PanelRightOpen className="w-3.5 h-3.5" /> : <PanelRightClose className="w-3.5 h-3.5" />}
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-1.5 space-y-1">
          {quickRailKeys.map((item) => (
            <button
              key={item.k}
              type="button"
              onClick={item.action}
              title={`${item.k}: ${item.label}`}
              className={`w-full rounded-[2px] border border-[var(--sa-border)] bg-[var(--sa-surface)] hover:bg-[var(--sa-select-bg)] hover:border-[var(--sa-accent)] text-left cursor-pointer transition-colors flex items-center ${
                railCollapsed ? 'justify-center py-1.5 px-0.5' : 'justify-between gap-1 px-2 py-1.5'
              }`}
            >
              <span className="font-mono text-[11px] font-bold text-[var(--sa-accent-text)] shrink-0">
                {item.k}
              </span>
              {!railCollapsed && (
                <span className="text-[12px] font-medium text-[var(--sa-text)] truncate">
                  {item.label}
                </span>
              )}
            </button>
          ))}
        </div>
      </aside>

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
