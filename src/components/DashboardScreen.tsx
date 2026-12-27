import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  LayoutDashboard,
  Menu,
  Settings,
  SlidersHorizontal,
} from 'lucide-react';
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

function getVoucherTypeTextClass(vt: VoucherKind): string {
  if (vt === 'Sales' || vt === 'Credit Note') return 'text-[var(--sa-accent-text)]';
  if (vt === 'Purchase' || vt === 'Debit Note') return 'text-[var(--sa-navy)] dark:text-[var(--sa-primary)]';
  if (vt === 'Receipt') return 'text-[var(--sa-success)]';
  if (vt === 'Payment') return 'text-[var(--sa-warning)]';
  return 'text-[var(--sa-muted)]';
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
  const [osView, setOsView] = useState<'receivables' | 'payables'>('receivables');
  const [chartMode, setChartMode] = useState<'trade' | 'cashflow'>('trade');
  const [selectedMonthKey, setSelectedMonthKey] = useState<string | null>(null);
  const [recentTypeFilter, setRecentTypeFilter] = useState<'All' | 'Sales' | 'Purchase' | 'Receipt' | 'Payment'>('All');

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
  const receiptTotal = periodVouchers
    .filter((v) => v.voucherType === 'Receipt')
    .reduce((s, v) => s + (v.totalDebitPaise || v.totalCreditPaise || 0), 0);
  const paymentTotal = periodVouchers
    .filter((v) => v.voucherType === 'Payment')
    .reduce((s, v) => s + (v.totalDebitPaise || v.totalCreditPaise || 0), 0);

  const monthlyData = useMemo(() => {
    const base = buildMonthSeries(fromDate, toDate);
    const map = new Map<
      string,
      { sales: number; purchases: number; salesCount: number; purchaseCount: number; receipts: number; payments: number; receiptCount: number; paymentCount: number }
    >();
    for (const m of base) {
      map.set(m.key, { sales: 0, purchases: 0, salesCount: 0, purchaseCount: 0, receipts: 0, payments: 0, receiptCount: 0, paymentCount: 0 });
    }
    for (const v of periodVouchers) {
      const key = v.date.slice(0, 7);
      const bucket = map.get(key);
      if (!bucket) continue;
      const amt = v.totalDebitPaise || v.totalCreditPaise || 0;
      if (v.voucherType === 'Sales') {
        bucket.sales += amt;
        bucket.salesCount += 1;
      } else if (v.voucherType === 'Purchase') {
        bucket.purchases += amt;
        bucket.purchaseCount += 1;
      } else if (v.voucherType === 'Receipt') {
        bucket.receipts += amt;
        bucket.receiptCount += 1;
      } else if (v.voucherType === 'Payment') {
        bucket.payments += amt;
        bucket.paymentCount += 1;
      }
    }
    return base.map((m) => ({
      ...m,
      ...(map.get(m.key) || { sales: 0, purchases: 0, salesCount: 0, purchaseCount: 0, receipts: 0, payments: 0, receiptCount: 0, paymentCount: 0 }),
    }));
  }, [fromDate, periodVouchers, toDate]);

  useEffect(() => {
    if (monthlyData.length === 0) {
      setSelectedMonthKey(null);
      return;
    }
    setSelectedMonthKey((prev) => {
      if (prev && monthlyData.some((m) => m.key === prev)) return prev;
      const lastActive = [...monthlyData].reverse().find((m) => m.sales > 0 || m.purchases > 0 || m.receipts > 0 || m.payments > 0);
      return lastActive?.key || monthlyData[monthlyData.length - 1].key;
    });
  }, [monthlyData]);

  const maxMonthlyVal = useMemo(() => {
    let max = 0;
    for (const m of monthlyData) {
      const a = chartMode === 'trade' ? m.sales : m.receipts;
      const b = chartMode === 'trade' ? m.purchases : m.payments;
      if (a > max) max = a;
      if (b > max) max = b;
    }
    return max;
  }, [monthlyData, chartMode]);

  const selectedMonth = useMemo(
    () => monthlyData.find((m) => m.key === selectedMonthKey) || monthlyData[monthlyData.length - 1] || null,
    [monthlyData, selectedMonthKey]
  );

  const recentVouchers = useMemo(
    () =>
      [...dataset.vouchers]
        .filter((v) => recentTypeFilter === 'All' || v.voucherType === recentTypeFilter)
        .sort((a, b) => (a.date === b.date ? b.voucherNo.localeCompare(a.voucherNo) : b.date.localeCompare(a.date)))
        .slice(0, 20),
    [dataset.vouchers, recentTypeFilter]
  );

  const topStockItems = useMemo(
    () =>
      [...stockRows]
        .sort((a, b) => b.closingValuePaise - a.closingValuePaise)
        .slice(0, 5),
    [stockRows]
  );

  const lastEntryDate = dataset.vouchers[0]
    ? [...dataset.vouchers].sort((a, b) => b.date.localeCompare(a.date))[0]?.date || ''
    : '';
  const totalReceivablePaise = receivables.reduce((s, r) => s + r.pendingPaise, 0);
  const totalPayablePaise = payables.reduce((s, p) => s + p.pendingPaise, 0);
  const overdueReceivables = receivables.filter((r) => r.ageDays > 30);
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

  const triggerVoucherCreate = (kind: VoucherKind) => {
    if (onOpenVoucher) onOpenVoucher(kind);
    else onNavigate('voucher_entry', { voucherType: kind, voucher: null, forceNewTab: true });
  };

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
      sub: overdueReceivables.length > 0 ? `${overdueReceivables.length} overdue >30d` : `${receivables.length} pending`,
      value: fmt(totalReceivablePaise),
      cls: overdueReceivables.length > 0 ? 'text-[var(--sa-warning)]' : 'text-[var(--sa-text)]',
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

  const attentionItems = [
    ...(overdueReceivables.length > 0
      ? [
          {
            id: 'overdue',
            label: `${overdueReceivables.length} overdue receivable${overdueReceivables.length === 1 ? '' : 's'} (>30d)`,
            tone: 'text-[var(--sa-danger)] hover:underline',
            onClick: () => onNavigate('report_outstanding', { reportTab: 'receivables' }),
          },
        ]
      : []),
    ...(unreconciledCount > 0
      ? [
          {
            id: 'brs',
            label: `${unreconciledCount} unreconciled bank item${unreconciledCount === 1 ? '' : 's'}`,
            tone: 'text-[var(--sa-warning)] hover:underline',
            onClick: () => onNavigate('bank_reconciliation'),
          },
        ]
      : []),
    ...(lowStockAlerts.length > 0
      ? [
          {
            id: 'stock',
            label: `${lowStockAlerts.length} low/negative stock item${lowStockAlerts.length === 1 ? '' : 's'}`,
            tone: 'text-[var(--sa-warning)] hover:underline',
            onClick: () => onNavigate('report_stock_summary'),
          },
        ]
      : []),
    ...(cashBalanceSigned < 0
      ? [
          {
            id: 'negcash',
            label: `Negative cash balance (${fmt(Math.abs(cashBalanceSigned))})`,
            tone: 'text-[var(--sa-danger)] hover:underline',
            onClick: () => onNavigate('report_cash_bank', { reportTab: 'cash' }),
          },
        ]
      : []),
  ];

  return (
    <div className="h-full w-full flex overflow-hidden bg-[var(--sa-surface)] print-surface">
      {/* Main Area */}
      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        {/* Unified Clean Context & Navigation Bar */}
        <div className="min-h-[38px] bg-[var(--sa-surface)] border-b border-[var(--sa-border)] px-3 sm:px-4 py-1 flex flex-wrap lg:flex-nowrap items-center justify-between gap-x-3 gap-y-1 shrink-0 no-print">
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            <div className="inline-flex items-center gap-0.5 rounded-[5px] p-0.5 bg-[var(--sa-surface-alt)] border border-[var(--sa-border)] shrink-0">
              <button
                type="button"
                onClick={() => switchHomeView('desk')}
                className={`px-2.5 py-0.5 rounded-[4px] text-[11.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
                  homeView === 'desk'
                    ? 'bg-[var(--sa-navy)] text-white shadow-xs'
                    : 'text-[var(--sa-text-secondary)] hover:bg-[var(--sa-surface-hover)]'
                }`}
              >
                <Menu className="w-3.5 h-3.5" />
                <span>Smart Desk</span>
              </button>
              <button
                type="button"
                onClick={() => switchHomeView('overview')}
                className={`px-2.5 py-0.5 rounded-[4px] text-[11.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
                  homeView === 'overview'
                    ? 'bg-[var(--sa-navy)] text-white shadow-xs'
                    : 'text-[var(--sa-text-secondary)] hover:bg-[var(--sa-surface-hover)]'
                }`}
              >
                <LayoutDashboard className="w-3.5 h-3.5" />
                <span>Dashboard</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('companies')}
                className="px-2.5 py-0.5 rounded-[4px] text-[11.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors text-[var(--sa-text-secondary)] hover:bg-[var(--sa-surface-hover)] whitespace-nowrap"
                title="Select / Switch Company (F3)"
              >
                <Building2 className="w-3.5 h-3.5" />
                <span>Company</span>
              </button>
            </div>

            <div className="hidden sm:block h-4 w-px bg-[var(--sa-border)] shrink-0" />

            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 min-w-0">
              <h1 className="font-display text-[14px] font-bold text-[var(--sa-text)] truncate max-w-[240px]">
                {company.name}
              </h1>
              <span className="hidden md:inline text-[11px] text-[var(--sa-muted)] font-mono tabular-nums whitespace-nowrap">
                {dataset.vouchers.length} voucher{dataset.vouchers.length === 1 ? '' : 's'} · {dataset.ledgers.length} ledger{dataset.ledgers.length === 1 ? '' : 's'}
                {lastEntryDate ? ` · Last: ${formatDateDisplay(lastEntryDate, company.dateFormat)}` : ''}
                {company.gstin ? ` · ${company.gstin}` : ''}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 min-w-0 overflow-x-auto no-scrollbar shrink-0">
            <button
              type="button"
              onClick={() => onOpenDateModal?.()}
              title="Change Active Voucher Date (F2)"
              className="text-[11.5px] font-mono font-semibold text-[var(--sa-text)] hover:text-[var(--sa-accent-text)] cursor-pointer whitespace-nowrap shrink-0"
            >
              <span className="font-sans font-medium text-[var(--sa-muted)] mr-1">Date:</span>
              {formatWeekdayDate(currentDate || toDate, company.dateFormat)}
            </button>

            <span className="hidden lg:inline text-[var(--sa-border-strong)]">·</span>

            <button
              type="button"
              onClick={() => onOpenPeriodModal?.()}
              title="Change Accounting Period (Alt+F2)"
              className="hidden lg:inline-flex items-center text-[11.5px] font-mono font-semibold text-[var(--sa-text)] hover:text-[var(--sa-accent-text)] cursor-pointer whitespace-nowrap shrink-0"
            >
              <span className="font-sans font-medium text-[var(--sa-muted)] mr-1">Period:</span>
              {formatDateDisplay(fromDate, company.dateFormat)} – {formatDateDisplay(toDate, company.dateFormat)}
            </button>

            {unreconciledCount > 0 && (
              <button
                type="button"
                onClick={() => onNavigate('bank_reconciliation')}
                className="text-[11.5px] font-semibold text-[var(--sa-warning)] hover:underline cursor-pointer whitespace-nowrap shrink-0"
              >
                BRS ({unreconciledCount})
              </button>
            )}

            <div className="h-4 w-px bg-[var(--sa-border)] shrink-0" />

            <button
              type="button"
              onClick={() => onNavigate('company_features')}
              className="h-6.5 px-2 rounded-[4px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface-alt)] hover:bg-[var(--sa-surface-hover)] text-[11px] inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
              title="F11 — Company Features: GST, Inventory, Payroll, Cost Centres, Multi-Currency"
            >
              <SlidersHorizontal className="w-3 h-3 text-[var(--sa-navy)] dark:text-[var(--sa-accent-text)]" />
              <span className="sa-kbd !py-0 !px-1 !text-[9.5px]">F11</span>
              <span className="font-semibold text-[var(--sa-text)]">Features</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="h-6.5 px-2 rounded-[4px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface-alt)] hover:bg-[var(--sa-surface-hover)] text-[11px] inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
              title="F12 — Configure: Settings, Theme, Display, Keyboard Shortcuts"
            >
              <Settings className="w-3 h-3 text-[var(--sa-navy)] dark:text-[var(--sa-accent-text)]" />
              <span className="sa-kbd !py-0 !px-1 !text-[9.5px]">F12</span>
              <span className="font-semibold text-[var(--sa-text)]">Configure</span>
            </button>
          </div>
        </div>

        {homeView === 'desk' ? (
          /* SMART DESK: Full-Screen Command Navigator with Clean Bottom Account Snapshot Strip */
          <div className="flex-1 min-h-0 flex flex-col bg-[var(--sa-surface)] overflow-hidden">
            <div className="flex-1 min-h-0 w-full flex flex-col overflow-hidden no-print">
              <ClassicControlMenu
                variant="embedded"
                companyName={company.name}
                activeCompanyId={company.id}
                isActive={isActive && homeView === 'desk'}
                callbacks={menuCallbacks}
              />
            </div>

            {/* Compact Single-Row Account Summary Footer Strip */}
            <div className="bg-[var(--sa-surface-alt)] border-t border-[var(--sa-border)] px-3 sm:px-5 py-1 flex items-center divide-x divide-[var(--sa-border)] overflow-x-auto no-scrollbar shrink-0 no-print">
              {snapshotRows.map((row) => (
                <button
                  key={row.label}
                  type="button"
                  onClick={row.onClick}
                  className="px-2.5 first:pl-1 py-0.5 hover:bg-[var(--sa-surface-hover)] rounded-[4px] text-left flex items-baseline gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                >
                  <span className="text-[11px] font-medium text-[var(--sa-muted)]">{row.label}</span>
                  <span className={`font-mono text-[12px] font-bold tabular-nums ${row.cls}`}>{row.value}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          /* CLASSIC ACCOUNTING SOFTWARE DASHBOARD: Crisp Ledger Grids, Function-Key Toolbar & 3-Column Financial Sheet */
          <div className="flex-1 min-h-0 overflow-y-auto lg:overflow-hidden bg-[#e6ecf4] dark:bg-[#09101d]">
            <div className="w-full lg:h-full px-2.5 sm:px-3.5 py-1.5 flex flex-col gap-1.5">
              {/* Classic Function-Key Accounting Toolbar + Books Health Strip */}
              <div className="bg-[var(--sa-surface)] border border-[#b9c7da] dark:border-[#2c3d59] rounded-[3px] px-2.5 py-1 flex flex-wrap lg:flex-nowrap items-center justify-between gap-2 shadow-2xs shrink-0 no-print">
                <div className="flex items-center gap-1 overflow-x-auto no-scrollbar shrink-0">
                  <span className="text-[10.5px] font-bold uppercase tracking-wider text-[#152c4e] dark:text-[#93c5fd] mr-0.5 whitespace-nowrap">
                    Voucher Entry:
                  </span>
                  <button
                    type="button"
                    onClick={() => triggerVoucherCreate('Sales')}
                    className="h-6 px-2 rounded-[3px] bg-[#152c4e] hover:bg-[#1d3c6a] dark:bg-[#0d7468] dark:hover:bg-[#0f8678] text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                  >
                    <span className="font-mono text-[9.5px] px-1 bg-white/15 rounded-[2px]">F8</span>
                    <span>Sales</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => triggerVoucherCreate('Purchase')}
                    className="h-6 px-2 rounded-[3px] border border-[#b9c7da] dark:border-[#36496b] bg-[#f4f7fb] dark:bg-[#162238] hover:bg-[#e5edf7] dark:hover:bg-[#1e2e4a] text-[var(--sa-text)] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                  >
                    <span className="sa-kbd !py-0 !px-1 !text-[9.5px]">F9</span>
                    <span>Purchase</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => triggerVoucherCreate('Receipt')}
                    className="h-6 px-2 rounded-[3px] border border-[#b9c7da] dark:border-[#36496b] bg-[#f4f7fb] dark:bg-[#162238] hover:bg-[#e5edf7] dark:hover:bg-[#1e2e4a] text-[var(--sa-text)] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                  >
                    <span className="sa-kbd !py-0 !px-1 !text-[9.5px]">F6</span>
                    <span>Receipt</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => triggerVoucherCreate('Payment')}
                    className="h-6 px-2 rounded-[3px] border border-[#b9c7da] dark:border-[#36496b] bg-[#f4f7fb] dark:bg-[#162238] hover:bg-[#e5edf7] dark:hover:bg-[#1e2e4a] text-[var(--sa-text)] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                  >
                    <span className="sa-kbd !py-0 !px-1 !text-[9.5px]">F5</span>
                    <span>Payment</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => triggerVoucherCreate('Journal')}
                    className="h-6 px-2 rounded-[3px] border border-[#b9c7da] dark:border-[#36496b] bg-[#f4f7fb] dark:bg-[#162238] hover:bg-[#e5edf7] dark:hover:bg-[#1e2e4a] text-[var(--sa-text)] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                  >
                    <span className="sa-kbd !py-0 !px-1 !text-[9.5px]">F7</span>
                    <span>Journal</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('masters_create', { masterTab: 'ledgers', multiLedgerMode: 'create' })}
                    className="h-6 px-2 rounded-[3px] border border-[#b9c7da] dark:border-[#36496b] bg-[#f4f7fb] dark:bg-[#162238] hover:bg-[#e5edf7] dark:hover:bg-[#1e2e4a] text-[var(--sa-text)] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                  >
                    <span className="sa-kbd !py-0 !px-1 !text-[9.5px]">Alt+M</span>
                    <span>Multi-Ledger</span>
                  </button>
                </div>

                {/* Live Audit & Books Health */}
                <div className="flex items-center gap-x-2 text-[11px] overflow-x-auto no-scrollbar min-w-0">
                  {attentionItems.length === 0 ? (
                    <span className="inline-flex items-center gap-1.5 text-[var(--sa-accent-text)] font-semibold whitespace-nowrap">
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      <span>Books Balanced · No Overdue Alerts</span>
                    </span>
                  ) : (
                    <>
                      <span className="inline-flex items-center gap-1 text-[var(--sa-muted)] font-semibold whitespace-nowrap shrink-0">
                        <AlertTriangle className="w-3.5 h-3.5 text-[var(--sa-warning)] shrink-0" />
                        <span>Audit Watch:</span>
                      </span>
                      {attentionItems.map((item, idx) => (
                        <span key={item.id} className="inline-flex items-center gap-2 whitespace-nowrap shrink-0">
                          {idx > 0 && <span className="text-[var(--sa-border-strong)]">|</span>}
                          <button
                            type="button"
                            onClick={item.onClick}
                            className={`font-semibold cursor-pointer ${item.tone}`}
                          >
                            {item.label}
                          </button>
                        </span>
                      ))}
                    </>
                  )}
                </div>
              </div>

              {/* Classic Accountant's 8-Cell Financial Summary Matrix */}
              <section className="bg-[var(--sa-surface)] border border-[#b9c7da] dark:border-[#2c3d59] rounded-[3px] overflow-hidden shrink-0 shadow-2xs">
                <div className="bg-[#152c4e] dark:bg-[#132238] text-white px-2.5 py-0.5 flex items-center justify-between text-[10.5px] font-semibold tracking-wide">
                  <span className="uppercase truncate">Financial Snapshot — {company.name}</span>
                  <span className="font-mono text-white/80 whitespace-nowrap shrink-0">
                    {formatDateDisplay(fromDate, company.dateFormat)} to {formatDateDisplay(toDate, company.dateFormat)}
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 divide-y sm:divide-y-0 sm:divide-x divide-[#d3deec] dark:divide-[#273854]">
                  {snapshotRows.map((k) => (
                    <button
                      key={k.label}
                      type="button"
                      onClick={k.onClick}
                      className="px-2.5 py-1 text-left hover:bg-[#eaf1fa] dark:hover:bg-[#182740] cursor-pointer flex flex-col justify-between gap-0 min-w-0 transition-colors"
                    >
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--sa-muted)] truncate">{k.label}</span>
                      <span className={`font-mono text-[13px] font-bold tabular-nums leading-tight truncate ${k.cls}`}>{k.value}</span>
                      <span className="text-[10px] font-mono text-[var(--sa-muted)] leading-tight truncate">{k.sub}</span>
                    </button>
                  ))}
                </div>
              </section>

              {/* 3-Column Classic Accounting Ledger Sheet */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-2 items-stretch lg:flex-1 lg:min-h-0">
                {/* Column 1 (5/12): Period Analysis Graph + Day Book Register */}
                <div className="lg:col-span-5 flex flex-col gap-2 min-w-0 lg:h-full lg:min-h-0">
                  <section className="bg-[var(--sa-surface)] border border-[#b9c7da] dark:border-[#2c3d59] rounded-[3px] overflow-hidden flex flex-col shrink-0 shadow-2xs">
                    <div className="bg-[#eef3fa] dark:bg-[#18253b] border-b border-[#b9c7da] dark:border-[#324666] px-2.5 py-1 flex items-center justify-between gap-2 shrink-0">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-[11.5px] font-bold uppercase tracking-wide text-[#152c4e] dark:text-[#e2eaf6] truncate">
                          Monthly Ledger Analysis
                        </span>
                        <div className="inline-flex border border-[#b9c7da] dark:border-[#36496b] rounded-[3px] overflow-hidden bg-[var(--sa-surface)] no-print">
                          <button
                            type="button"
                            onClick={() => setChartMode('trade')}
                            className={`px-1.5 py-0.5 text-[10px] font-bold cursor-pointer whitespace-nowrap transition-colors ${
                              chartMode === 'trade'
                                ? 'bg-[#152c4e] dark:bg-[#0d7468] text-white'
                                : 'text-[var(--sa-text-secondary)] hover:bg-[var(--sa-surface-hover)]'
                            }`}
                          >
                            Sales / Purchase
                          </button>
                          <button
                            type="button"
                            onClick={() => setChartMode('cashflow')}
                            className={`px-1.5 py-0.5 text-[10px] font-bold cursor-pointer whitespace-nowrap border-l border-[#b9c7da] dark:border-[#36496b] transition-colors ${
                              chartMode === 'cashflow'
                                ? 'bg-[#152c4e] dark:bg-[#0d7468] text-white'
                                : 'text-[var(--sa-text-secondary)] hover:bg-[var(--sa-surface-hover)]'
                            }`}
                          >
                            Receipt / Payment
                          </button>
                        </div>
                      </div>
                      <div className="hidden sm:flex items-center gap-2.5 text-[10.5px] font-semibold text-[var(--sa-text-secondary)] shrink-0">
                        <span className="inline-flex items-center gap-1">
                          <span className="w-2 h-2 bg-[#152c4e] dark:bg-[#38bdf8] inline-block" />
                          {chartMode === 'trade' ? 'Sales' : 'Receipts'}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span className="w-2 h-2 bg-[#0d7468] dark:bg-[#2dd4bf] inline-block" />
                          {chartMode === 'trade' ? 'Purchases' : 'Payments'}
                        </span>
                      </div>
                    </div>

                    <div className="p-2">
                      {monthlyData.length === 0 ? (
                        <div className="py-5 text-center text-[12px] text-[var(--sa-muted)]">Select a valid accounting period to inspect monthly trends.</div>
                      ) : (
                        <div className="flex gap-1.5">
                          <div className="w-12 shrink-0 flex flex-col justify-between text-right text-[10px] font-mono text-[var(--sa-muted)] tabular-nums h-[96px] pb-4">
                            <span>{formatCompactAxis(maxMonthlyVal, sym)}</span>
                            <span>{formatCompactAxis(Math.round(maxMonthlyVal * 0.5), sym)}</span>
                            <span>{sym}0</span>
                          </div>
                          <div className="flex-1 min-w-0 overflow-x-auto no-scrollbar">
                            <div className="min-w-[320px] relative">
                              <div className="absolute inset-x-0 top-0 h-[80px] flex flex-col justify-between pointer-events-none">
                                <div className="border-t border-dashed border-[#d5dfec] dark:border-[#2a3b56]" />
                                <div className="border-t border-dashed border-[#d5dfec] dark:border-[#2a3b56]" />
                                <div className="border-t border-dashed border-[#d5dfec] dark:border-[#2a3b56]" />
                                <div className="border-t border-[#9fb1c8] dark:border-[#3c5070]" />
                              </div>
                              <div className="relative flex items-end justify-between gap-1 h-[96px]">
                                {monthlyData.map((m) => {
                                  const primaryVal = chartMode === 'trade' ? m.sales : m.receipts;
                                  const secondaryVal = chartMode === 'trade' ? m.purchases : m.payments;
                                  const sH = maxMonthlyVal > 0 ? Math.max(primaryVal > 0 ? 3 : 0, Math.round((primaryVal / totalBarBase) * 76)) : 0;
                                  const pH = maxMonthlyVal > 0 ? Math.max(secondaryVal > 0 ? 3 : 0, Math.round((secondaryVal / totalBarBase) * 76)) : 0;
                                  const isSelected = selectedMonth?.key === m.key;
                                  return (
                                    <button
                                      key={m.key}
                                      type="button"
                                      onClick={() => setSelectedMonthKey(m.key)}
                                      className={`flex-1 flex flex-col items-center gap-0.5 min-w-[24px] py-0.5 cursor-pointer transition-colors ${
                                        isSelected ? 'bg-[#e6eef9] dark:bg-[#192842]' : 'hover:bg-[var(--sa-surface-alt)]'
                                      }`}
                                      title={`${m.label} — ${chartMode === 'trade' ? `Sales ${fmt(m.sales)} · Purchases ${fmt(m.purchases)}` : `Receipts ${fmt(m.receipts)} · Payments ${fmt(m.payments)}`}`}
                                    >
                                      <div className="w-full flex items-end justify-center gap-[2px] h-[78px]">
                                        <div
                                          style={{ height: `${sH}px` }}
                                          className="w-2.5 bg-[#152c4e] dark:bg-[#38bdf8] transition-all"
                                        />
                                        <div
                                          style={{ height: `${pH}px` }}
                                          className="w-2.5 bg-[#0d7468] dark:bg-[#2dd4bf] transition-all"
                                        />
                                      </div>
                                      <span className={`text-[9.5px] font-mono leading-none whitespace-nowrap ${isSelected ? 'font-bold text-[#152c4e] dark:text-[#5eead4]' : 'text-[var(--sa-muted)]'}`}>
                                        {m.label}
                                      </span>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          </div>
                        </div>
                      )}

                      {/* Selected Month Breakdown Bar */}
                      {selectedMonth && (
                        <div className="mt-1.5 px-2 py-1 bg-[#f4f7fb] dark:bg-[#152033] border border-[#cfdbe9] dark:border-[#2c3d59] flex items-center justify-between gap-2 text-[11px]">
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono tabular-nums">
                            <span className="font-sans font-bold text-[#152c4e] dark:text-[#93c5fd]">
                              {selectedMonth.label}:
                            </span>
                            {chartMode === 'trade' ? (
                              <>
                                <span>
                                  Sales <strong>{fmt(selectedMonth.sales)}</strong>{' '}
                                  <span className="text-[var(--sa-muted)]">({selectedMonth.salesCount})</span>
                                </span>
                                <span className="text-[var(--sa-border-strong)]">|</span>
                                <span>
                                  Purchases <strong>{fmt(selectedMonth.purchases)}</strong>{' '}
                                  <span className="text-[var(--sa-muted)]">({selectedMonth.purchaseCount})</span>
                                </span>
                              </>
                            ) : (
                              <>
                                <span>
                                  Receipts <strong>{fmt(selectedMonth.receipts)}</strong>{' '}
                                  <span className="text-[var(--sa-muted)]">({selectedMonth.receiptCount})</span>
                                </span>
                                <span className="text-[var(--sa-border-strong)]">|</span>
                                <span>
                                  Payments <strong>{fmt(selectedMonth.payments)}</strong>{' '}
                                  <span className="text-[var(--sa-muted)]">({selectedMonth.paymentCount})</span>
                                </span>
                              </>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              chartMode === 'trade'
                                ? onNavigate('report_register', { registerType: 'Sales' })
                                : onNavigate('report_cash_bank', { reportTab: 'bank' })
                            }
                            className="font-sans font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer whitespace-nowrap"
                          >
                            {chartMode === 'trade' ? 'Sales Register ›' : 'Cash & Bank ›'}
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Classic Trading & P&L Summary Register Strip */}
                    <div className="border-t border-[#b9c7da] dark:border-[#324666]">
                      <table className="w-full text-[11px] border-collapse">
                        <thead>
                          <tr className="bg-[#f4f7fb] dark:bg-[#162238] border-b border-[#d3deec] dark:border-[#2a3b56] text-[10px] uppercase tracking-wider text-[var(--sa-muted)]">
                            <th className="px-2.5 py-0.5 text-left font-bold border-r border-[#e1e8f2] dark:border-[#26354d]">Trading / Flow Head</th>
                            <th className="px-2.5 py-0.5 text-right font-bold border-r border-[#e1e8f2] dark:border-[#26354d]">Amount ({sym})</th>
                            <th className="px-2.5 py-0.5 text-right font-bold">Share</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#e3eaf3] dark:divide-[#24324b]">
                          {(chartMode === 'trade'
                            ? [
                                { label: 'Sales Accounts', amt: pnl.salesTotal, cls: 'text-[#152c4e] dark:text-[#93c5fd]', onClick: () => onNavigate('report_register', { registerType: 'Sales' }) },
                                { label: 'Purchase Accounts', amt: pnl.purchaseTotal, cls: 'text-[var(--sa-text)]', onClick: () => onNavigate('report_register', { registerType: 'Purchase' }) },
                                { label: pnl.grossProfit >= 0 ? 'Gross Profit (c/f)' : 'Gross Loss (c/f)', amt: pnl.grossProfit, cls: pnl.grossProfit >= 0 ? 'text-[var(--sa-success)]' : 'text-[var(--sa-danger)]', onClick: () => onNavigate('report_pnl') },
                                { label: pnl.netProfit >= 0 ? 'Net Profit' : 'Net Loss', amt: pnl.netProfit, cls: pnl.netProfit >= 0 ? 'text-[var(--sa-success)]' : 'text-[var(--sa-danger)]', onClick: () => onNavigate('report_pnl') },
                              ]
                            : [
                                { label: 'Total Receipts', amt: receiptTotal, cls: 'text-[var(--sa-success)]', onClick: () => onNavigate('report_register', { registerType: 'Receipt' }) },
                                { label: 'Total Payments', amt: paymentTotal, cls: 'text-[var(--sa-warning)]', onClick: () => onNavigate('report_register', { registerType: 'Payment' }) },
                                { label: receiptTotal >= paymentTotal ? 'Net Cash Inflow' : 'Net Cash Outflow', amt: receiptTotal - paymentTotal, cls: receiptTotal >= paymentTotal ? 'text-[var(--sa-success)]' : 'text-[var(--sa-danger)]', onClick: () => onNavigate('report_cash_bank', { reportTab: 'bank' }) },
                                { label: 'Closing Cash & Bank', amt: totalLiquiditySigned, cls: 'text-[var(--sa-accent-text)]', onClick: () => onNavigate('report_cash_bank', { reportTab: 'bank' }) },
                              ]
                          ).map((item, idx) => {
                            const scaleMax = chartMode === 'trade' ? directIndirectMax : Math.max(1, receiptTotal, paymentTotal, Math.abs(totalLiquiditySigned));
                            const pct = Math.min(100, Math.round((Math.abs(item.amt) / scaleMax) * 100));
                            return (
                              <tr
                                key={item.label}
                                onClick={item.onClick}
                                className={`cursor-pointer hover:bg-[#eaf1fa] dark:hover:bg-[#192842] transition-colors ${idx % 2 === 1 ? 'bg-[#fafcff] dark:bg-[#131d30]' : ''}`}
                              >
                                <td className="px-2.5 py-[3px] font-semibold text-[var(--sa-text-secondary)] border-r border-[#e3eaf3] dark:border-[#24324b]">{item.label}</td>
                                <td className={`px-2.5 py-[3px] text-right font-mono font-bold tabular-nums border-r border-[#e3eaf3] dark:border-[#24324b] ${item.cls}`}>
                                  {fmt(Math.abs(item.amt))}
                                </td>
                                <td className="px-2.5 py-[3px] text-right font-mono text-[10px] text-[var(--sa-muted)] tabular-nums">{pct}%</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </section>

                  <section className="bg-[var(--sa-surface)] border border-[#b9c7da] dark:border-[#2c3d59] rounded-[3px] overflow-hidden flex flex-col flex-1 min-h-[210px] lg:min-h-0 shadow-2xs">
                    <div className="bg-[#eef3fa] dark:bg-[#18253b] border-b border-[#b9c7da] dark:border-[#324666] px-2.5 py-1 flex flex-wrap items-center justify-between gap-2 shrink-0">
                      <div className="flex items-center gap-2">
                        <span className="text-[11.5px] font-bold uppercase tracking-wide text-[#152c4e] dark:text-[#e2eaf6]">
                          Day Book ({dataset.vouchers.length})
                        </span>
                        <div className="inline-flex border border-[#b9c7da] dark:border-[#36496b] rounded-[3px] overflow-hidden bg-[var(--sa-surface)] no-print">
                          {(['All', 'Sales', 'Purchase', 'Receipt', 'Payment'] as const).map((t, i) => (
                            <button
                              key={t}
                              type="button"
                              onClick={() => setRecentTypeFilter(t)}
                              className={`px-1.5 py-0.5 text-[10px] font-bold cursor-pointer whitespace-nowrap transition-colors ${
                                i > 0 ? 'border-l border-[#d3deec] dark:border-[#2c3d59]' : ''
                              } ${
                                recentTypeFilter === t
                                  ? 'bg-[#152c4e] dark:bg-[#0d7468] text-white'
                                  : 'text-[var(--sa-text-secondary)] hover:bg-[var(--sa-surface-hover)]'
                              }`}
                            >
                              {t === 'Purchase' ? 'Pur' : t === 'Receipt' ? 'Rec' : t === 'Payment' ? 'Pay' : t}
                            </button>
                          ))}
                        </div>
                      </div>
                      <button type="button" onClick={() => onNavigate('day_book')} className="text-[10.5px] font-bold text-[var(--sa-accent-text)] hover:underline cursor-pointer no-print">
                        Open Register ›
                      </button>
                    </div>
                    <div className="flex-1 min-h-0 max-h-[300px] lg:max-h-none overflow-auto">
                      <table className="w-full text-[11.5px] border-collapse">
                        <thead className="sticky top-0 z-10 bg-[#f4f7fb] dark:bg-[#162238] border-b border-[#b9c7da] dark:border-[#324666]">
                          <tr className="text-[10px] uppercase tracking-wider text-[var(--sa-muted)]">
                            <th className="px-2 py-1 text-left font-bold border-r border-[#e1e8f2] dark:border-[#26354d]">Date</th>
                            <th className="px-2 py-1 text-left font-bold border-r border-[#e1e8f2] dark:border-[#26354d]">Vch Type</th>
                            <th className="px-2 py-1 text-left font-bold border-r border-[#e1e8f2] dark:border-[#26354d]">Vch No.</th>
                            <th className="px-2 py-1 text-left font-bold border-r border-[#e1e8f2] dark:border-[#26354d]">Particulars</th>
                            <th className="px-2 py-1 text-right font-bold">Amount</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#e3eaf3] dark:divide-[#24324b]">
                          {recentVouchers.length === 0 ? (
                            <tr>
                              <td colSpan={5} className="px-3 py-6 text-center text-[var(--sa-muted)]">
                                {recentTypeFilter === 'All' ? 'No vouchers recorded yet.' : `No ${recentTypeFilter} vouchers recorded yet.`}
                              </td>
                            </tr>
                          ) : (
                            recentVouchers.map((v, idx) => (
                              <tr
                                key={v.id}
                                onClick={() => onNavigate('voucher_entry', { voucherType: v.voucherType, voucher: v, forceNewTab: true })}
                                onContextMenu={(e) => {
                                  e.preventDefault();
                                  setCtxMenu({ x: e.clientX, y: e.clientY, v });
                                }}
                                className={`hover:bg-[#e6eef9] dark:hover:bg-[#192842] cursor-pointer transition-colors ${idx % 2 === 1 ? 'bg-[#fafcff] dark:bg-[#131d30]' : ''}`}
                              >
                                <td className="px-2 py-1 font-mono text-[var(--sa-muted)] whitespace-nowrap border-r border-[#e8eef6] dark:border-[#223047]">{formatDateDisplay(v.date, company.dateFormat)}</td>
                                <td className={`px-2 py-1 font-semibold whitespace-nowrap border-r border-[#e8eef6] dark:border-[#223047] ${getVoucherTypeTextClass(v.voucherType)}`}>{v.voucherType}</td>
                                <td className="px-2 py-1 font-mono whitespace-nowrap border-r border-[#e8eef6] dark:border-[#223047]">{v.voucherNo}</td>
                                <td className="px-2 py-1 font-medium truncate max-w-[165px] border-r border-[#e8eef6] dark:border-[#223047]">{v.partyLedgerName || v.entries[0]?.ledgerName || v.narration || v.voucherType}</td>
                                <td className="px-2 py-1 text-right font-mono font-bold tabular-nums whitespace-nowrap">{fmt(v.totalDebitPaise || v.totalCreditPaise)}</td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                    <div className="mt-auto px-2.5 py-1 border-t-2 border-[#b9c7da] dark:border-[#324666] bg-[#eef3fa] dark:bg-[#18253b] flex items-center justify-between text-[11px] shrink-0 no-print">
                      <span className="text-[var(--sa-muted)] font-medium">
                        {periodVouchers.length} posting entr{periodVouchers.length === 1 ? 'y' : 'ies'} in period
                      </span>
                      <button type="button" onClick={() => onNavigate('day_book')} className="font-bold text-[var(--sa-accent-text)] hover:underline cursor-pointer">
                        View All Vouchers ›
                      </button>
                    </div>
                  </section>
                </div>

                {/* Column 2 (4/12): Bills Outstanding + Cash & Bank Book + GST Statutory Summary */}
                <div className="lg:col-span-4 flex flex-col gap-2 min-w-0 lg:h-full lg:min-h-0">
                  <section className="bg-[var(--sa-surface)] border border-[#b9c7da] dark:border-[#2c3d59] rounded-[3px] overflow-hidden flex flex-col flex-1 min-h-[190px] lg:min-h-0 shadow-2xs">
                    <div className="bg-[#eef3fa] dark:bg-[#18253b] border-b border-[#b9c7da] dark:border-[#324666] px-2.5 py-1 flex items-center justify-between gap-2 shrink-0">
                      <div className="flex items-center gap-2">
                        <span className="text-[11.5px] font-bold uppercase tracking-wide text-[#152c4e] dark:text-[#e2eaf6]">
                          Bills Outstandings
                        </span>
                        <div className="inline-flex border border-[#b9c7da] dark:border-[#36496b] rounded-[3px] overflow-hidden bg-[var(--sa-surface)] no-print">
                          <button
                            type="button"
                            onClick={() => setOsView('receivables')}
                            className={`px-1.5 py-0.5 text-[10px] font-bold cursor-pointer whitespace-nowrap transition-colors ${
                              osView === 'receivables'
                                ? 'bg-[#152c4e] dark:bg-[#0d7468] text-white'
                                : 'text-[var(--sa-text-secondary)] hover:bg-[var(--sa-surface-hover)]'
                            }`}
                          >
                            Rec ({receivables.length})
                          </button>
                          <button
                            type="button"
                            onClick={() => setOsView('payables')}
                            className={`px-1.5 py-0.5 text-[10px] font-bold cursor-pointer whitespace-nowrap border-l border-[#d3deec] dark:border-[#2c3d59] transition-colors ${
                              osView === 'payables'
                                ? 'bg-[#152c4e] dark:bg-[#0d7468] text-white'
                                : 'text-[var(--sa-text-secondary)] hover:bg-[var(--sa-surface-hover)]'
                            }`}
                          >
                            Pay ({payables.length})
                          </button>
                        </div>
                      </div>
                      <button type="button" onClick={() => onNavigate('report_outstanding', { reportTab: osView })} className="text-[10.5px] font-bold text-[var(--sa-accent-text)] hover:underline cursor-pointer no-print">
                        Ageing ›
                      </button>
                    </div>
                    <div className="flex-1 min-h-0 max-h-[260px] lg:max-h-none overflow-auto">
                      <table className="w-full text-[11.5px] border-collapse">
                        <thead className="sticky top-0 z-10 bg-[#f4f7fb] dark:bg-[#162238] border-b border-[#b9c7da] dark:border-[#324666]">
                          <tr className="text-[10px] uppercase tracking-wider text-[var(--sa-muted)]">
                            <th className="px-2 py-1 text-left font-bold border-r border-[#e1e8f2] dark:border-[#26354d]">Date</th>
                            <th className="px-2 py-1 text-left font-bold border-r border-[#e1e8f2] dark:border-[#26354d]">Party Account</th>
                            <th className="px-2 py-1 text-right font-bold border-r border-[#e1e8f2] dark:border-[#26354d]">Age</th>
                            <th className="px-2 py-1 text-right font-bold">Pending</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#e3eaf3] dark:divide-[#24324b]">
                          {activeOutstandings.length === 0 ? (
                            <tr><td colSpan={4} className="px-3 py-6 text-center text-[var(--sa-muted)]">No pending {osView}.</td></tr>
                          ) : (
                            activeOutstandings.slice(0, 15).map((o, idx) => (
                              <tr
                                key={`${o.partyLedgerId}_${o.billRef}_${idx}`}
                                onClick={() => onNavigate('report_ledger', { ledgerId: o.partyLedgerId })}
                                className={`hover:bg-[#e6eef9] dark:hover:bg-[#192842] cursor-pointer transition-colors ${idx % 2 === 1 ? 'bg-[#fafcff] dark:bg-[#131d30]' : ''}`}
                              >
                                <td className="px-2 py-1 font-mono text-[var(--sa-muted)] whitespace-nowrap border-r border-[#e8eef6] dark:border-[#223047]">{o.date === '2020-01-01' ? 'Op.' : formatDateDisplay(o.date, company.dateFormat)}</td>
                                <td className="px-2 py-1 font-semibold truncate max-w-[140px] border-r border-[#e8eef6] dark:border-[#223047]" title={`${o.partyLedgerName} (${o.billRef})`}>{o.partyLedgerName}</td>
                                <td className={`px-2 py-1 text-right font-mono whitespace-nowrap border-r border-[#e8eef6] dark:border-[#223047] ${o.ageDays > 30 ? 'text-[var(--sa-danger)] font-bold' : 'text-[var(--sa-muted)]'}`}>
                                  {o.ageDays}d{o.ageDays > 30 ? '!' : ''}
                                </td>
                                <td className="px-2 py-1 text-right font-mono font-bold tabular-nums whitespace-nowrap">{fmt(o.pendingPaise)}</td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                    <div className="mt-auto px-2.5 py-1 border-t-2 border-[#b9c7da] dark:border-[#324666] bg-[#eef3fa] dark:bg-[#18253b] flex items-center justify-between text-[11px] shrink-0">
                      <span className="font-bold text-[#152c4e] dark:text-[#cbd8ea] truncate">
                        Total {osView === 'receivables' ? 'Receivable' : 'Payable'} ({activeOutstandings.length} bills)
                      </span>
                      <span className="font-mono font-bold tabular-nums text-[#152c4e] dark:text-white shrink-0">
                        {fmt(osView === 'receivables' ? totalReceivablePaise : totalPayablePaise)}
                      </span>
                    </div>
                  </section>

                  <section className="bg-[var(--sa-surface)] border border-[#b9c7da] dark:border-[#2c3d59] rounded-[3px] overflow-hidden flex flex-col shrink-0 shadow-2xs">
                    <div className="bg-[#eef3fa] dark:bg-[#18253b] border-b border-[#b9c7da] dark:border-[#324666] px-2.5 py-1 flex items-center justify-between gap-2 shrink-0">
                      <span className="text-[11.5px] font-bold uppercase tracking-wide text-[#152c4e] dark:text-[#e2eaf6]">
                        Cash &amp; Bank Balances
                      </span>
                      <button type="button" onClick={() => onNavigate('report_cash_bank', { reportTab: 'bank' })} className="text-[10.5px] font-bold text-[var(--sa-accent-text)] hover:underline cursor-pointer no-print">
                        Cash/Bank Book ›
                      </button>
                    </div>
                    <div className="max-h-[115px] overflow-y-auto">
                      {[...cashRows, ...bankRows].length === 0 ? (
                        <div className="px-3 py-4 text-center text-[11.5px] text-[var(--sa-muted)]">No Cash or Bank accounts configured.</div>
                      ) : (
                        <table className="w-full text-[11.5px] border-collapse">
                          <thead className="sticky top-0 bg-[#f4f7fb] dark:bg-[#162238] border-b border-[#d3deec] dark:border-[#2a3b56]">
                            <tr className="text-[10px] uppercase tracking-wider text-[var(--sa-muted)]">
                              <th className="px-2 py-0.5 text-left font-bold border-r border-[#e1e8f2] dark:border-[#26354d]">Ledger Account</th>
                              <th className="px-2 py-0.5 text-right font-bold">Closing Bal.</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#e3eaf3] dark:divide-[#24324b]">
                            {[...cashRows, ...bankRows].map((r, idx) => (
                              <tr
                                key={r.ledger.id}
                                onClick={() => onNavigate('report_ledger', { ledgerId: r.ledger.id })}
                                className={`hover:bg-[#e6eef9] dark:hover:bg-[#192842] cursor-pointer transition-colors ${idx % 2 === 1 ? 'bg-[#fafcff] dark:bg-[#131d30]' : ''}`}
                              >
                                <td className="px-2 py-1 border-r border-[#e8eef6] dark:border-[#223047]">
                                  <div className="flex items-baseline justify-between gap-2 min-w-0">
                                    <span className="font-semibold truncate">{r.ledger.name}</span>
                                    <span className="text-[9.5px] text-[var(--sa-muted)] shrink-0">{r.groupName}</span>
                                  </div>
                                </td>
                                <td className={`px-2 py-1 text-right font-mono font-bold tabular-nums whitespace-nowrap ${r.closingSignedDr < 0 ? 'text-[var(--sa-danger)]' : 'text-[var(--sa-text)]'}`}>
                                  {formatDrCr(r.closingSignedDr, { symbol: sym, decimals: dec, showZero: true })}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                    <div className="mt-auto px-2.5 py-1 border-t-2 border-[#b9c7da] dark:border-[#324666] bg-[#eef3fa] dark:bg-[#18253b] flex items-center justify-between text-[11px] shrink-0">
                      {unreconciledCount > 0 ? (
                        <>
                          <span className="text-[var(--sa-warning)] font-bold">{unreconciledCount} unreconciled item(s)</span>
                          <button type="button" onClick={() => onNavigate('bank_reconciliation')} className="font-bold text-[var(--sa-accent-text)] hover:underline cursor-pointer">Reconcile ›</button>
                        </>
                      ) : (
                        <>
                          <span className="font-bold text-[#152c4e] dark:text-[#cbd8ea]">Total Liquidity ({cashRows.length + bankRows.length} a/c)</span>
                          <span className="font-mono font-bold tabular-nums text-[var(--sa-accent-text)]">
                            {formatDrCr(totalLiquiditySigned, { symbol: sym, decimals: dec, showZero: true })}
                          </span>
                        </>
                      )}
                    </div>
                  </section>

                  {/* Classic 4-Column GST Tax Ledger Matrix */}
                  <section className="bg-[var(--sa-surface)] border border-[#b9c7da] dark:border-[#2c3d59] rounded-[3px] overflow-hidden flex flex-col shrink-0 shadow-2xs">
                    <div className="bg-[#eef3fa] dark:bg-[#18253b] border-b border-[#b9c7da] dark:border-[#324666] px-2.5 py-1 flex items-center justify-between gap-2 shrink-0">
                      <span className="text-[11.5px] font-bold uppercase tracking-wide text-[#152c4e] dark:text-[#e2eaf6]">
                        GST Tax Matrix (GSTR-3B)
                      </span>
                      <button type="button" onClick={() => onNavigate('report_gst')} className="text-[10.5px] font-bold text-[var(--sa-accent-text)] hover:underline cursor-pointer no-print">
                        Open GST ›
                      </button>
                    </div>
                    <table className="w-full text-[11px] border-collapse">
                      <thead>
                        <tr className="bg-[#f4f7fb] dark:bg-[#162238] border-b border-[#d3deec] dark:border-[#2a3b56] text-[10px] uppercase tracking-wider text-[var(--sa-muted)]">
                          <th className="px-2 py-0.5 text-left font-bold border-r border-[#e1e8f2] dark:border-[#26354d]">Head</th>
                          <th className="px-2 py-0.5 text-right font-bold border-r border-[#e1e8f2] dark:border-[#26354d]">Output</th>
                          <th className="px-2 py-0.5 text-right font-bold border-r border-[#e1e8f2] dark:border-[#26354d]">Input ITC</th>
                          <th className="px-2 py-0.5 text-right font-bold">Net</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#e3eaf3] dark:divide-[#24324b] font-mono tabular-nums">
                        <tr onClick={() => onNavigate('report_gst')} className="hover:bg-[#e6eef9] dark:hover:bg-[#192842] cursor-pointer">
                          <td className="px-2 py-[3px] font-sans font-semibold border-r border-[#e8eef6] dark:border-[#223047]">CGST</td>
                          <td className="px-2 py-[3px] text-right border-r border-[#e8eef6] dark:border-[#223047]">{fmt(gst.outputCgst)}</td>
                          <td className="px-2 py-[3px] text-right text-[var(--sa-accent-text)] border-r border-[#e8eef6] dark:border-[#223047]">{fmt(gst.inputCgst)}</td>
                          <td className="px-2 py-[3px] text-right font-bold">{fmt(gst.netPayableCgst)}</td>
                        </tr>
                        <tr onClick={() => onNavigate('report_gst')} className="bg-[#fafcff] dark:bg-[#131d30] hover:bg-[#e6eef9] dark:hover:bg-[#192842] cursor-pointer">
                          <td className="px-2 py-[3px] font-sans font-semibold border-r border-[#e8eef6] dark:border-[#223047]">SGST</td>
                          <td className="px-2 py-[3px] text-right border-r border-[#e8eef6] dark:border-[#223047]">{fmt(gst.outputSgst)}</td>
                          <td className="px-2 py-[3px] text-right text-[var(--sa-accent-text)] border-r border-[#e8eef6] dark:border-[#223047]">{fmt(gst.inputSgst)}</td>
                          <td className="px-2 py-[3px] text-right font-bold">{fmt(gst.netPayableSgst)}</td>
                        </tr>
                        <tr onClick={() => onNavigate('report_gst')} className="hover:bg-[#e6eef9] dark:hover:bg-[#192842] cursor-pointer">
                          <td className="px-2 py-[3px] font-sans font-semibold border-r border-[#e8eef6] dark:border-[#223047]">IGST</td>
                          <td className="px-2 py-[3px] text-right border-r border-[#e8eef6] dark:border-[#223047]">{fmt(gst.outputIgst)}</td>
                          <td className="px-2 py-[3px] text-right text-[var(--sa-accent-text)] border-r border-[#e8eef6] dark:border-[#223047]">{fmt(gst.inputIgst)}</td>
                          <td className="px-2 py-[3px] text-right font-bold">{fmt(gst.netPayableIgst)}</td>
                        </tr>
                      </tbody>
                    </table>
                    <div className="mt-auto px-2.5 py-1 border-t-2 border-[#b9c7da] dark:border-[#324666] bg-[#eef3fa] dark:bg-[#18253b] flex items-center justify-between gap-2 text-[11px] shrink-0">
                      <span className="font-bold text-[#152c4e] dark:text-[#cbd8ea] truncate">
                        {gst.netTotalPayable >= 0 ? 'Net GST Payable' : 'Excess ITC Credit'} <span className="font-mono font-normal text-[var(--sa-muted)]">({gst.b2bCount} B2B · {gst.b2cCount} B2C)</span>
                      </span>
                      <span className={`font-mono font-bold tabular-nums shrink-0 ${gst.netTotalPayable > 0 ? 'text-[var(--sa-warning)]' : 'text-[var(--sa-accent-text)]'}`}>
                        {fmt(Math.abs(gst.netTotalPayable))}
                      </span>
                    </div>
                  </section>
                </div>

                {/* Column 3 (3/12): Financial Ratios + Stock Watch + Classic Reports Index */}
                <div className="lg:col-span-3 flex flex-col gap-2 min-w-0 lg:h-full lg:min-h-0">
                  <section className="bg-[var(--sa-surface)] border border-[#b9c7da] dark:border-[#2c3d59] rounded-[3px] overflow-hidden shrink-0 shadow-2xs">
                    <div className="bg-[#eef3fa] dark:bg-[#18253b] border-b border-[#b9c7da] dark:border-[#324666] px-2.5 py-1 flex items-center justify-between gap-2">
                      <span className="text-[11.5px] font-bold uppercase tracking-wide text-[#152c4e] dark:text-[#e2eaf6]">
                        Key Financial Ratios
                      </span>
                      <button type="button" onClick={() => onNavigate('report_ratio')} className="text-[10.5px] font-bold text-[var(--sa-accent-text)] hover:underline cursor-pointer no-print">
                        Ratio Sheet ›
                      </button>
                    </div>
                    <table className="w-full text-[11px] border-collapse">
                      <tbody className="divide-y divide-[#e3eaf3] dark:divide-[#24324b]">
                        {[
                          { label: gst.netTotalPayable >= 0 ? 'Net GST Payable' : 'Excess GST ITC', val: fmt(Math.abs(gst.netTotalPayable)), cls: gst.netTotalPayable > 0 ? 'text-[var(--sa-warning)]' : 'text-[var(--sa-accent-text)]', onClick: () => onNavigate('report_gst') },
                          { label: 'Closing Stock Value', val: fmt(bs.closingStockPaise), cls: 'text-[var(--sa-text)]', onClick: () => onNavigate('report_stock_summary') },
                          { label: 'Working Capital', val: fmt(ratios.workingCapitalPaise), cls: ratios.workingCapitalPaise >= 0 ? 'text-[var(--sa-text)]' : 'text-[var(--sa-danger)]', onClick: () => onNavigate('report_ratio') },
                          { label: 'Gross Profit Margin', val: `${ratios.grossProfitMargin.toFixed(1)}%`, cls: 'text-[var(--sa-text)]', onClick: () => onNavigate('report_ratio') },
                          { label: 'Net Profit Margin', val: `${ratios.netProfitMargin.toFixed(1)}%`, cls: pnl.netProfit >= 0 ? 'text-[var(--sa-success)]' : 'text-[var(--sa-danger)]', onClick: () => onNavigate('report_ratio') },
                          { label: 'Current Ratio', val: `${ratios.currentRatio.toFixed(2)} : 1`, cls: 'text-[var(--sa-text)]', onClick: () => onNavigate('report_ratio') },
                          { label: 'Quick Ratio', val: `${ratios.quickRatio.toFixed(2)} : 1`, cls: 'text-[var(--sa-text)]', onClick: () => onNavigate('report_ratio') },
                          { label: 'Debt / Equity', val: `${ratios.debtEquityRatio.toFixed(2)} : 1`, cls: 'text-[var(--sa-text)]', onClick: () => onNavigate('report_ratio') },
                        ].map((item, idx) => (
                          <tr
                            key={item.label}
                            onClick={item.onClick}
                            className={`hover:bg-[#e6eef9] dark:hover:bg-[#192842] cursor-pointer transition-colors ${idx % 2 === 1 ? 'bg-[#fafcff] dark:bg-[#131d30]' : ''}`}
                          >
                            <td className="px-2.5 py-[3px] font-medium text-[var(--sa-text-secondary)] truncate border-r border-[#e8eef6] dark:border-[#223047]">{item.label}</td>
                            <td className={`px-2.5 py-[3px] text-right font-mono font-bold tabular-nums whitespace-nowrap ${item.cls}`}>{item.val}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </section>

                  <section className="bg-[var(--sa-surface)] border border-[#b9c7da] dark:border-[#2c3d59] rounded-[3px] overflow-hidden flex flex-col shrink-0 shadow-2xs">
                    <div className="bg-[#eef3fa] dark:bg-[#18253b] border-b border-[#b9c7da] dark:border-[#324666] px-2.5 py-1 flex items-center justify-between gap-2 shrink-0">
                      <span className="text-[11.5px] font-bold uppercase tracking-wide text-[#152c4e] dark:text-[#e2eaf6]">
                        {lowStockAlerts.length > 0 ? `Stock Alerts (${lowStockAlerts.length})` : 'Stock Valuation'}
                      </span>
                      <button type="button" onClick={() => onNavigate('report_stock_summary')} className="text-[10.5px] font-bold text-[var(--sa-accent-text)] hover:underline cursor-pointer no-print">
                        Stock Summary ›
                      </button>
                    </div>
                    <div className="max-h-[104px] overflow-y-auto">
                      {lowStockAlerts.length > 0 ? (
                        <table className="w-full text-[11px] border-collapse">
                          <tbody className="divide-y divide-[#e3eaf3] dark:divide-[#24324b]">
                            {lowStockAlerts.slice(0, 6).map((s, idx) => (
                              <tr key={s.item.id} onClick={() => onNavigate('report_stock_ledger', { reportTab: s.item.id })} className={`hover:bg-[#e6eef9] dark:hover:bg-[#192842] cursor-pointer ${idx % 2 === 1 ? 'bg-[#fafcff] dark:bg-[#131d30]' : ''}`}>
                                <td className="px-2.5 py-[3px] font-medium truncate max-w-[140px] border-r border-[#e8eef6] dark:border-[#223047]">{s.item.name}</td>
                                <td className="px-2.5 py-[3px] text-right font-mono font-bold tabular-nums text-[var(--sa-warning)] whitespace-nowrap">{s.closingQty} {s.item.unitSymbol}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      ) : topStockItems.length > 0 ? (
                        <table className="w-full text-[11px] border-collapse">
                          <tbody className="divide-y divide-[#e3eaf3] dark:divide-[#24324b]">
                            {topStockItems.map((s, idx) => (
                              <tr key={s.item.id} onClick={() => onNavigate('report_stock_ledger', { reportTab: s.item.id })} className={`hover:bg-[#e6eef9] dark:hover:bg-[#192842] cursor-pointer ${idx % 2 === 1 ? 'bg-[#fafcff] dark:bg-[#131d30]' : ''}`}>
                                <td className="px-2.5 py-[3px] font-medium truncate max-w-[140px] border-r border-[#e8eef6] dark:border-[#223047]">{s.item.name}</td>
                                <td className="px-2.5 py-[3px] text-right font-mono font-bold tabular-nums whitespace-nowrap">{fmt(s.closingValuePaise)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      ) : (
                        <div className="px-3 py-3 text-[11.5px] text-[var(--sa-muted)] text-center">No stock items configured yet.</div>
                      )}
                    </div>
                  </section>

                  <section className="bg-[var(--sa-surface)] border border-[#b9c7da] dark:border-[#2c3d59] rounded-[3px] overflow-hidden flex flex-col flex-1 min-h-0 shadow-2xs no-print">
                    <div className="bg-[#eef3fa] dark:bg-[#18253b] border-b border-[#b9c7da] dark:border-[#324666] px-2.5 py-1 flex items-center justify-between gap-2 shrink-0">
                      <span className="text-[11.5px] font-bold uppercase tracking-wide text-[#152c4e] dark:text-[#e2eaf6]">
                        Statements &amp; Statutory
                      </span>
                      <button type="button" onClick={() => onNavigate('reports_hub')} className="text-[10.5px] font-bold text-[var(--sa-accent-text)] hover:underline cursor-pointer">
                        All Reports ›
                      </button>
                    </div>
                    <div className="divide-y divide-[#e3eaf3] dark:divide-[#24324b] text-[11px] flex-1 min-h-0 overflow-y-auto">
                      {(recentReports.length >= 6
                        ? recentReports.slice(0, 7)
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
                          ].slice(0, 7)
                      ).map((rep, idx) => (
                        <button
                          key={rep.screen}
                          type="button"
                          onClick={() => onNavigate(rep.screen)}
                          className={`w-full px-2.5 py-[3.5px] flex items-center justify-between text-left hover:bg-[#e6eef9] dark:hover:bg-[#192842] cursor-pointer gap-2 transition-colors ${idx % 2 === 1 ? 'bg-[#fafcff] dark:bg-[#131d30]' : ''}`}
                        >
                          <span className="font-semibold truncate">{rep.title}</span>
                          <span className="font-mono text-[10px] font-bold text-[var(--sa-accent-text)] shrink-0">Open ›</span>
                        </button>
                      ))}
                    </div>
                    <div className="mt-auto p-1.5 border-t-2 border-[#b9c7da] dark:border-[#324666] bg-[#eef3fa] dark:bg-[#18253b] grid grid-cols-2 gap-1 shrink-0">
                      <button type="button" onClick={() => onNavigate('report_gst')} className="px-2 py-1 rounded-[3px] border border-[#b9c7da] dark:border-[#36496b] bg-[var(--sa-surface)] hover:bg-[#e6eef9] dark:hover:bg-[#192842] text-[10.5px] font-semibold text-left truncate cursor-pointer transition-colors">
                        GST &amp; E-Invoice
                      </button>
                      <button type="button" onClick={() => onNavigate('statutory_utilities')} className="px-2 py-1 rounded-[3px] border border-[#b9c7da] dark:border-[#36496b] bg-[var(--sa-surface)] hover:bg-[#e6eef9] dark:hover:bg-[#192842] text-[10.5px] font-semibold text-left truncate cursor-pointer transition-colors">
                        GSTR-9 / TDS / PF
                      </button>
                      <button type="button" onClick={() => onNavigate('advanced_inventory')} className="px-2 py-1 rounded-[3px] border border-[#b9c7da] dark:border-[#36496b] bg-[var(--sa-surface)] hover:bg-[#e6eef9] dark:hover:bg-[#192842] text-[10.5px] font-semibold text-left truncate cursor-pointer transition-colors">
                        Stock Ageing / SO-PO
                      </button>
                      <button type="button" onClick={() => onNavigate('power_reports')} className="px-2 py-1 rounded-[3px] border border-[#b9c7da] dark:border-[#36496b] bg-[var(--sa-surface)] hover:bg-[#e6eef9] dark:hover:bg-[#192842] text-[10.5px] font-semibold text-left truncate cursor-pointer transition-colors">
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
