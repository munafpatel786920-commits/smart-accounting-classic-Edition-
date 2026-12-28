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
        {/* Unified Classic ERP Context & Navigation Bar */}
        <div className="min-h-[36px] bg-[var(--sa-surface)] border-b border-[var(--sa-border-strong)] px-3 py-0.5 flex flex-wrap lg:flex-nowrap items-center justify-between gap-x-3 gap-y-1 shrink-0 no-print">
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            <div className="inline-flex items-center border border-[var(--sa-border-strong)] rounded-[2px] overflow-hidden bg-[var(--sa-surface-alt)] divide-x divide-[var(--sa-border-strong)] shrink-0">
              <button
                type="button"
                onClick={() => switchHomeView('desk')}
                className={`px-3 py-1 text-[11.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
                  homeView === 'desk'
                    ? 'bg-[#152c4e] dark:bg-[#0d7468] text-white'
                    : 'text-[var(--sa-text-secondary)] hover:bg-[var(--sa-surface-hover)]'
                }`}
              >
                <Menu className="w-3.5 h-3.5" />
                <span>Smart Desk</span>
              </button>
              <button
                type="button"
                onClick={() => switchHomeView('overview')}
                className={`px-3 py-1 text-[11.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
                  homeView === 'overview'
                    ? 'bg-[#152c4e] dark:bg-[#0d7468] text-white'
                    : 'text-[var(--sa-text-secondary)] hover:bg-[var(--sa-surface-hover)]'
                }`}
              >
                <LayoutDashboard className="w-3.5 h-3.5" />
                <span>Dashboard</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('companies')}
                className="px-3 py-1 text-[11.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors text-[var(--sa-text-secondary)] hover:bg-[var(--sa-surface-hover)] whitespace-nowrap"
                title="Select / Switch Company (F3)"
              >
                <Building2 className="w-3.5 h-3.5" />
                <span>Company</span>
              </button>
            </div>

            <div className="hidden sm:block h-4 w-px bg-[var(--sa-border-strong)] shrink-0" />

            <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 min-w-0">
              <h1 className="font-display text-[14px] font-bold text-[#152c4e] dark:text-white truncate max-w-[260px]">
                {company.name}
              </h1>
              <span className="hidden md:inline text-[11px] text-[var(--sa-muted)] font-mono tabular-nums whitespace-nowrap">
                {dataset.vouchers.length} voucher{dataset.vouchers.length === 1 ? '' : 's'} · {dataset.ledgers.length} ledger{dataset.ledgers.length === 1 ? '' : 's'}
                {lastEntryDate ? ` · Last: ${formatDateDisplay(lastEntryDate, company.dateFormat)}` : ''}
                {company.gstin ? ` · ${company.gstin}` : ''}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 min-w-0 overflow-x-auto no-scrollbar shrink-0">
            <button
              type="button"
              onClick={() => onOpenDateModal?.()}
              title="Change Active Voucher Date (F2)"
              className="text-[11.5px] font-mono font-semibold text-[#152c4e] dark:text-[#eef4fb] hover:text-[var(--sa-accent-text)] cursor-pointer whitespace-nowrap shrink-0"
            >
              <span className="font-sans font-medium text-[var(--sa-muted)] mr-1">Date:</span>
              {formatWeekdayDate(currentDate || toDate, company.dateFormat)}
            </button>

            <span className="hidden lg:inline text-[var(--sa-border-strong)]">|</span>

            <button
              type="button"
              onClick={() => onOpenPeriodModal?.()}
              title="Change Accounting Period (Alt+F2)"
              className="hidden lg:inline-flex items-center text-[11.5px] font-mono font-semibold text-[#152c4e] dark:text-[#eef4fb] hover:text-[var(--sa-accent-text)] cursor-pointer whitespace-nowrap shrink-0"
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

            <div className="h-4 w-px bg-[var(--sa-border-strong)] shrink-0" />

            <button
              type="button"
              onClick={() => onNavigate('company_features')}
              className="h-7 px-2.5 rounded-[2px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface-alt)] hover:bg-[var(--sa-surface-hover)] text-[11.5px] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              title="F11 — Company Features: GST, Inventory, Payroll, Cost Centres, Multi-Currency"
            >
              <SlidersHorizontal className="w-3 h-3 text-[#152c4e] dark:text-[#5eead4]" />
              <span className="font-mono text-[10px] font-bold text-[var(--sa-accent-text)]">F11</span>
              <span className="font-semibold text-[var(--sa-text)]">Features</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="h-7 px-2.5 rounded-[2px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface-alt)] hover:bg-[var(--sa-surface-hover)] text-[11.5px] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              title="F12 — Configure: Settings, Theme, Display, Keyboard Shortcuts"
            >
              <Settings className="w-3 h-3 text-[#152c4e] dark:text-[#5eead4]" />
              <span className="font-mono text-[10px] font-bold text-[var(--sa-accent-text)]">F12</span>
              <span className="font-semibold text-[var(--sa-text)]">Configure</span>
            </button>
          </div>
        </div>

        {homeView === 'desk' ? (
          /* SMART DESK: Full-Screen Classic Desktop Accounting Window + Ruled Account Balance Strip */
          <div className="flex-1 min-h-0 flex flex-col bg-[var(--sa-bg)] overflow-hidden">
            <div className="flex-1 min-h-0 w-full p-1.5 sm:p-2 flex flex-col overflow-hidden no-print">
              <div className="flex-1 min-h-0 w-full flex flex-col overflow-hidden">
                <ClassicControlMenu
                  variant="embedded"
                  companyName={company.name}
                  activeCompanyId={company.id}
                  isActive={isActive && homeView === 'desk'}
                  callbacks={menuCallbacks}
                />
              </div>
            </div>

            {/* Classic Double-Ruled Account Summary Ledger Strip */}
            <div className="bg-[var(--sa-surface)] border-t border-[var(--sa-border-strong)] px-1.5 sm:px-2 shrink-0 no-print">
              <div className="w-full overflow-x-auto no-scrollbar">
                <div className="min-w-[760px] grid grid-cols-8 divide-x divide-[var(--sa-border)]">
                  {snapshotRows.map((row) => (
                    <button
                      key={row.label}
                      type="button"
                      onClick={row.onClick}
                      className="px-2.5 py-1.5 hover:bg-[var(--sa-surface-alt)] text-left flex flex-col justify-center gap-0.5 cursor-pointer min-w-0 transition-colors"
                    >
                      <span className="text-[9.5px] font-bold uppercase tracking-[0.06em] text-[var(--sa-muted)] truncate">
                        {row.label}
                      </span>
                      <span className={`font-mono text-[12px] font-bold tabular-nums leading-tight truncate ${row.cls}`}>
                        {row.value}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        ) : (
          /* CLASSIC ACCOUNTING SOFTWARE EXECUTIVE DASHBOARD (Full-Screen, Zero Outer Scroll on Desktop) */
          <div className="flex-1 min-h-0 overflow-y-auto lg:overflow-hidden bg-[var(--sa-bg)] p-1.5 sm:p-2 flex flex-col">
            <div className="w-full lg:flex-1 lg:min-h-0 bg-[var(--sa-surface)] border border-[var(--sa-border-strong)] rounded-[2px] shadow-[0_6px_24px_-18px_rgba(15,23,42,0.28)] overflow-hidden flex flex-col">
              {/* Authoritative Financial Navy Dashboard Title Bar */}
              <div className="h-8 px-3.5 bg-[#152c4e] dark:bg-[#132238] text-white border-b border-black/25 flex items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-mono text-[10px] font-bold text-[#5eead4] uppercase tracking-wider shrink-0">
                    MIS
                  </span>
                  <span className="text-white/35" aria-hidden="true">|</span>
                  <span className="text-[11px] font-bold uppercase tracking-[0.08em] truncate">
                    Financial Dashboard — {company.name}
                  </span>
                </div>
                <span className="font-mono text-[10.5px] text-white/80 whitespace-nowrap shrink-0 tabular-nums">
                  {formatDateDisplay(fromDate, company.dateFormat)} to {formatDateDisplay(toDate, company.dateFormat)}
                </span>
              </div>

              {/* Classic Function-Key Voucher Toolbar & Books Health Strip */}
              <div className="px-3 py-1 bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border)] flex flex-wrap lg:flex-nowrap items-center justify-between gap-x-4 gap-y-1 shrink-0 no-print">
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
                  <span className="text-[10.5px] font-bold uppercase tracking-[0.07em] text-[var(--sa-muted)] mr-1 whitespace-nowrap">
                    Quick Entry
                  </span>
                  <button
                    type="button"
                    onClick={() => triggerVoucherCreate('Sales')}
                    className="h-6.5 px-2.5 rounded-[2px] bg-[#152c4e] hover:bg-[#1d3c6a] dark:bg-[#0d7468] dark:hover:bg-[#0f8678] text-white text-[11.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                  >
                    <span className="font-mono text-[10px] text-[#5eead4]">F8</span>
                    <span>Sales</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => triggerVoucherCreate('Purchase')}
                    className="h-6.5 px-2.5 rounded-[2px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] hover:bg-[var(--sa-surface-hover)] text-[var(--sa-text)] text-[11.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                  >
                    <span className="font-mono text-[10px] font-bold text-[var(--sa-accent-text)]">F9</span>
                    <span>Purchase</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => triggerVoucherCreate('Receipt')}
                    className="h-6.5 px-2.5 rounded-[2px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] hover:bg-[var(--sa-surface-hover)] text-[var(--sa-text)] text-[11.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                  >
                    <span className="font-mono text-[10px] font-bold text-[var(--sa-accent-text)]">F6</span>
                    <span>Receipt</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => triggerVoucherCreate('Payment')}
                    className="h-6.5 px-2.5 rounded-[2px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] hover:bg-[var(--sa-surface-hover)] text-[var(--sa-text)] text-[11.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                  >
                    <span className="font-mono text-[10px] font-bold text-[var(--sa-accent-text)]">F5</span>
                    <span>Payment</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => triggerVoucherCreate('Journal')}
                    className="h-6.5 px-2.5 rounded-[2px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] hover:bg-[var(--sa-surface-hover)] text-[var(--sa-text)] text-[11.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                  >
                    <span className="font-mono text-[10px] font-bold text-[var(--sa-accent-text)]">F7</span>
                    <span>Journal</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('masters_create', { masterTab: 'ledgers', multiLedgerMode: 'create' })}
                    className="h-6.5 px-2.5 rounded-[2px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] hover:bg-[var(--sa-surface-hover)] text-[var(--sa-text)] text-[11.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                  >
                    <span className="font-mono text-[10px] font-bold text-[var(--sa-accent-text)]">Alt+M</span>
                    <span>Multi-Ledger</span>
                  </button>
                </div>

                {/* Live Books Health / Audit Watch */}
                <div className="flex items-center gap-x-2 text-[11.5px] overflow-x-auto no-scrollbar min-w-0">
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

              {/* 8-Cell Financial Snapshot Ledger Band */}
              <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 divide-y sm:divide-y-0 sm:divide-x divide-[var(--sa-border)] border-b-2 border-[#152c4e] dark:border-[#36496b] bg-[var(--sa-surface)] shrink-0">
                {snapshotRows.map((k) => (
                  <button
                    key={k.label}
                    type="button"
                    onClick={k.onClick}
                    className="px-2.5 py-1.5 text-left hover:bg-[var(--sa-surface-alt)] cursor-pointer flex flex-col justify-between gap-0.5 min-w-0 transition-colors"
                  >
                    <span className="text-[9.5px] font-bold uppercase tracking-[0.06em] text-[var(--sa-muted)] truncate">
                      {k.label}
                    </span>
                    <span className={`font-mono text-[12.5px] font-bold tabular-nums leading-tight truncate ${k.cls}`}>
                      {k.value}
                    </span>
                    <span className="text-[10px] font-mono text-[var(--sa-muted)] leading-tight truncate">
                      {k.sub}
                    </span>
                  </button>
                ))}
              </div>

              {/* Unified 3-Column Ruled Accounting Ledger Grid */}
              <div className="lg:flex-1 lg:min-h-0 grid grid-cols-1 lg:grid-cols-12 lg:divide-x divide-[var(--sa-border-strong)] items-stretch overflow-hidden">
                {/* COLUMN 1 (5/12): Monthly Analysis + Trading/Flow Table + Day Book */}
                <div className="lg:col-span-5 flex flex-col min-w-0 min-h-0 border-b lg:border-b-0 border-[var(--sa-border-strong)]">
                  {/* Monthly Ledger Analysis */}
                  <section className="flex flex-col shrink-0">
                    <div className="px-3 py-1.5 bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] flex flex-wrap items-center justify-between gap-2 shrink-0">
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="text-[10.5px] font-bold uppercase tracking-[0.07em] text-[#152c4e] dark:text-[#eef4fb] whitespace-nowrap">
                          Monthly Analysis
                        </span>
                        <div className="flex items-center gap-3 text-[11px] no-print">
                          <button
                            type="button"
                            onClick={() => setChartMode('trade')}
                            className={`font-semibold pb-0.5 border-b-2 -mb-[7px] cursor-pointer whitespace-nowrap transition-colors ${
                              chartMode === 'trade'
                                ? 'border-[#152c4e] dark:border-[#5eead4] text-[#152c4e] dark:text-[#5eead4]'
                                : 'border-transparent text-[var(--sa-muted)] hover:text-[var(--sa-text)]'
                            }`}
                          >
                            Sales / Purchase
                          </button>
                          <button
                            type="button"
                            onClick={() => setChartMode('cashflow')}
                            className={`font-semibold pb-0.5 border-b-2 -mb-[7px] cursor-pointer whitespace-nowrap transition-colors ${
                              chartMode === 'cashflow'
                                ? 'border-[#152c4e] dark:border-[#5eead4] text-[#152c4e] dark:text-[#5eead4]'
                                : 'border-transparent text-[var(--sa-muted)] hover:text-[var(--sa-text)]'
                            }`}
                          >
                            Receipt / Payment
                          </button>
                        </div>
                      </div>
                      <div className="hidden sm:flex items-center gap-3 text-[10.5px] font-medium text-[var(--sa-muted)] shrink-0">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="w-2 h-2 bg-[#152c4e] dark:bg-[#38bdf8] inline-block" />
                          {chartMode === 'trade' ? 'Sales' : 'Receipts'}
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <span className="w-2 h-2 bg-[#0d7468] dark:bg-[#2dd4bf] inline-block" />
                          {chartMode === 'trade' ? 'Purchases' : 'Payments'}
                        </span>
                      </div>
                    </div>

                    <div className="px-3 py-2">
                      {monthlyData.length === 0 ? (
                        <div className="py-4 text-center text-[11.5px] text-[var(--sa-muted)]">
                          Select a valid accounting period to inspect monthly trends.
                        </div>
                      ) : (
                        <div className="flex gap-2">
                          <div className="w-11 shrink-0 flex flex-col justify-between text-right text-[9.5px] font-mono text-[var(--sa-muted)] tabular-nums h-[84px] pb-3.5">
                            <span>{formatCompactAxis(maxMonthlyVal, sym)}</span>
                            <span>{formatCompactAxis(Math.round(maxMonthlyVal * 0.5), sym)}</span>
                            <span>{sym}0</span>
                          </div>
                          <div className="flex-1 min-w-0 overflow-x-auto no-scrollbar">
                            <div className="min-w-[300px] relative">
                              <div className="absolute inset-x-0 top-0 h-[68px] flex flex-col justify-between pointer-events-none">
                                <div className="border-t border-dashed border-[var(--sa-border)]" />
                                <div className="border-t border-dashed border-[var(--sa-border)]" />
                                <div className="border-t border-dashed border-[var(--sa-border)]" />
                                <div className="border-t border-[var(--sa-border-strong)]" />
                              </div>
                              <div className="relative flex items-end justify-between gap-1 h-[84px]">
                                {monthlyData.map((m) => {
                                  const primaryVal = chartMode === 'trade' ? m.sales : m.receipts;
                                  const secondaryVal = chartMode === 'trade' ? m.purchases : m.payments;
                                  const sH =
                                    maxMonthlyVal > 0
                                      ? Math.max(primaryVal > 0 ? 3 : 0, Math.round((primaryVal / totalBarBase) * 64))
                                      : 0;
                                  const pH =
                                    maxMonthlyVal > 0
                                      ? Math.max(secondaryVal > 0 ? 3 : 0, Math.round((secondaryVal / totalBarBase) * 64))
                                      : 0;
                                  const isSelected = selectedMonth?.key === m.key;
                                  return (
                                    <button
                                      key={m.key}
                                      type="button"
                                      onClick={() => setSelectedMonthKey(m.key)}
                                      className={`flex-1 flex flex-col items-center gap-0.5 min-w-[22px] py-0.5 cursor-pointer transition-colors ${
                                        isSelected ? 'bg-[var(--sa-surface-alt)]' : 'hover:bg-[var(--sa-surface-alt)]/60'
                                      }`}
                                      title={`${m.label} — ${
                                        chartMode === 'trade'
                                          ? `Sales ${fmt(m.sales)} · Purchases ${fmt(m.purchases)}`
                                          : `Receipts ${fmt(m.receipts)} · Payments ${fmt(m.payments)}`
                                      }`}
                                    >
                                      <div className="w-full flex items-end justify-center gap-[2px] h-[66px]">
                                        <div
                                          style={{ height: `${sH}px` }}
                                          className="w-2 bg-[#152c4e] dark:bg-[#38bdf8] transition-all"
                                        />
                                        <div
                                          style={{ height: `${pH}px` }}
                                          className="w-2 bg-[#0d7468] dark:bg-[#2dd4bf] transition-all"
                                        />
                                      </div>
                                      <span
                                        className={`text-[9px] font-mono leading-none whitespace-nowrap ${
                                          isSelected
                                            ? 'font-bold text-[#152c4e] dark:text-[#5eead4]'
                                            : 'text-[var(--sa-muted)]'
                                        }`}
                                      >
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

                      {selectedMonth && (
                        <div className="mt-2.5 pt-2 border-t border-[var(--sa-border)] flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono tabular-nums">
                            <span className="font-sans font-bold text-[#152c4e] dark:text-[#5eead4]">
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
                            className="font-sans text-[11px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer whitespace-nowrap"
                          >
                            {chartMode === 'trade' ? 'Sales Register ›' : 'Cash & Bank ›'}
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Classic Ruled Trading / Flow Summary Table */}
                    <div className="border-t border-[var(--sa-border)]">
                      <table className="w-full text-[11.5px] border-collapse">
                        <thead>
                          <tr className="bg-[var(--sa-surface-alt)]/60 border-b border-[var(--sa-border)] text-[9.5px] font-bold uppercase tracking-[0.07em] text-[var(--sa-muted)]">
                            <th className="px-3 py-1 text-left">Trading / Flow Head</th>
                            <th className="px-2.5 py-1 text-right">Amount ({sym})</th>
                            <th className="px-3 py-1 text-right w-14">Share</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--sa-border)]/70">
                          {(chartMode === 'trade'
                            ? [
                                {
                                  label: 'Sales Accounts',
                                  amt: pnl.salesTotal,
                                  cls: 'text-[#152c4e] dark:text-[#93c5fd]',
                                  onClick: () => onNavigate('report_register', { registerType: 'Sales' }),
                                },
                                {
                                  label: 'Purchase Accounts',
                                  amt: pnl.purchaseTotal,
                                  cls: 'text-[var(--sa-text)]',
                                  onClick: () => onNavigate('report_register', { registerType: 'Purchase' }),
                                },
                                {
                                  label: pnl.grossProfit >= 0 ? 'Gross Profit (c/f)' : 'Gross Loss (c/f)',
                                  amt: pnl.grossProfit,
                                  cls: pnl.grossProfit >= 0 ? 'text-[var(--sa-success)]' : 'text-[var(--sa-danger)]',
                                  onClick: () => onNavigate('report_pnl'),
                                },
                                {
                                  label: pnl.netProfit >= 0 ? 'Net Profit' : 'Net Loss',
                                  amt: pnl.netProfit,
                                  cls: pnl.netProfit >= 0 ? 'text-[var(--sa-success)]' : 'text-[var(--sa-danger)]',
                                  onClick: () => onNavigate('report_pnl'),
                                },
                              ]
                            : [
                                {
                                  label: 'Total Receipts',
                                  amt: receiptTotal,
                                  cls: 'text-[var(--sa-success)]',
                                  onClick: () => onNavigate('report_register', { registerType: 'Receipt' }),
                                },
                                {
                                  label: 'Total Payments',
                                  amt: paymentTotal,
                                  cls: 'text-[var(--sa-warning)]',
                                  onClick: () => onNavigate('report_register', { registerType: 'Payment' }),
                                },
                                {
                                  label: receiptTotal >= paymentTotal ? 'Net Cash Inflow' : 'Net Cash Outflow',
                                  amt: receiptTotal - paymentTotal,
                                  cls: receiptTotal >= paymentTotal ? 'text-[var(--sa-success)]' : 'text-[var(--sa-danger)]',
                                  onClick: () => onNavigate('report_cash_bank', { reportTab: 'bank' }),
                                },
                                {
                                  label: 'Closing Cash & Bank',
                                  amt: totalLiquiditySigned,
                                  cls: 'text-[var(--sa-accent-text)]',
                                  onClick: () => onNavigate('report_cash_bank', { reportTab: 'bank' }),
                                },
                              ]
                          ).map((item, idx) => {
                            const scaleMax =
                              chartMode === 'trade'
                                ? directIndirectMax
                                : Math.max(1, receiptTotal, paymentTotal, Math.abs(totalLiquiditySigned));
                            const pct = Math.min(100, Math.round((Math.abs(item.amt) / scaleMax) * 100));
                            return (
                              <tr
                                key={item.label}
                                onClick={item.onClick}
                                className={`cursor-pointer hover:bg-[var(--sa-surface-alt)] transition-colors ${
                                  idx === 3 ? 'border-b-[3px] border-double border-[var(--sa-border-strong)] font-semibold' : ''
                                }`}
                              >
                                <td className="px-3 py-1 font-medium text-[var(--sa-text-secondary)]">
                                  {item.label}
                                </td>
                                <td className={`px-2.5 py-1 text-right font-mono font-bold tabular-nums ${item.cls}`}>
                                  {fmt(Math.abs(item.amt))}
                                </td>
                                <td className="px-3 py-1 text-right font-mono text-[10.5px] text-[var(--sa-muted)] tabular-nums">
                                  {pct}%
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </section>

                  {/* Day Book Register */}
                  <section className="flex flex-col flex-1 min-h-[160px] lg:min-h-0 border-t border-[var(--sa-border-strong)]">
                    <div className="px-3 py-1.5 bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] flex flex-wrap items-center justify-between gap-2 shrink-0">
                      <div className="flex items-center gap-3">
                        <span className="text-[10.5px] font-bold uppercase tracking-[0.07em] text-[#152c4e] dark:text-[#eef4fb] whitespace-nowrap">
                          Day Book ({dataset.vouchers.length})
                        </span>
                        <div className="flex items-center gap-2 text-[10.5px] no-print">
                          {(['All', 'Sales', 'Purchase', 'Receipt', 'Payment'] as const).map((t) => (
                            <button
                              key={t}
                              type="button"
                              onClick={() => setRecentTypeFilter(t)}
                              className={`font-semibold pb-0.5 border-b-2 -mb-[7px] cursor-pointer whitespace-nowrap transition-colors ${
                                recentTypeFilter === t
                                  ? 'border-[#152c4e] dark:border-[#5eead4] text-[#152c4e] dark:text-[#5eead4]'
                                  : 'border-transparent text-[var(--sa-muted)] hover:text-[var(--sa-text)]'
                              }`}
                            >
                              {t === 'Purchase' ? 'Pur' : t === 'Receipt' ? 'Rec' : t === 'Payment' ? 'Pay' : t}
                            </button>
                          ))}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onNavigate('day_book')}
                        className="text-[10.5px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer no-print whitespace-nowrap"
                      >
                        Open Register ›
                      </button>
                    </div>
                    <div className="flex-1 min-h-0 overflow-auto">
                      <table className="w-full text-[11.5px] border-collapse">
                        <thead className="sticky top-0 z-10 bg-[var(--sa-surface)] border-b border-[var(--sa-border)]">
                          <tr className="text-[10px] font-bold uppercase tracking-[0.07em] text-[var(--sa-muted)]">
                            <th className="px-3 py-1.5 text-left">Date</th>
                            <th className="px-2 py-1.5 text-left">Type</th>
                            <th className="px-2 py-1.5 text-left">No.</th>
                            <th className="px-2 py-1.5 text-left">Particulars</th>
                            <th className="px-3 py-1.5 text-right">Amount</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--sa-border)]/70">
                          {recentVouchers.length === 0 ? (
                            <tr>
                              <td colSpan={5} className="px-4 py-8 text-center text-[12px] text-[var(--sa-muted)]">
                                {recentTypeFilter === 'All'
                                  ? 'No vouchers recorded yet.'
                                  : `No ${recentTypeFilter} vouchers recorded yet.`}
                              </td>
                            </tr>
                          ) : (
                            recentVouchers.map((v) => (
                              <tr
                                key={v.id}
                                onClick={() =>
                                  onNavigate('voucher_entry', { voucherType: v.voucherType, voucher: v, forceNewTab: true })
                                }
                                onContextMenu={(e) => {
                                  e.preventDefault();
                                  setCtxMenu({ x: e.clientX, y: e.clientY, v });
                                }}
                                className="hover:bg-[var(--sa-surface-alt)] cursor-pointer transition-colors"
                              >
                                <td className="px-3 py-1.5 font-mono text-[var(--sa-muted)] whitespace-nowrap tabular-nums">
                                  {formatDateDisplay(v.date, company.dateFormat)}
                                </td>
                                <td className={`px-2 py-1.5 font-semibold whitespace-nowrap ${getVoucherTypeTextClass(v.voucherType)}`}>
                                  {v.voucherType}
                                </td>
                                <td className="px-2 py-1.5 font-mono whitespace-nowrap tabular-nums">
                                  {v.voucherNo}
                                </td>
                                <td className="px-2 py-1.5 font-medium truncate max-w-[155px]">
                                  {v.partyLedgerName || v.entries[0]?.ledgerName || v.narration || v.voucherType}
                                </td>
                                <td className="px-3 py-1.5 text-right font-mono font-bold tabular-nums whitespace-nowrap">
                                  {fmt(v.totalDebitPaise || v.totalCreditPaise)}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                    <div className="mt-auto px-4 py-1.5 border-t border-[var(--sa-border)] bg-[var(--sa-surface-alt)]/70 flex items-center justify-between text-[11px] shrink-0 no-print">
                      <span className="text-[var(--sa-muted)] tabular-nums">
                        {periodVouchers.length} posting entr{periodVouchers.length === 1 ? 'y' : 'ies'} in period
                      </span>
                      <button
                        type="button"
                        onClick={() => onNavigate('day_book')}
                        className="font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer"
                      >
                        View All Vouchers ›
                      </button>
                    </div>
                  </section>
                </div>

                {/* COLUMN 2 (4/12): Bills Outstanding + Cash & Bank + GST Matrix */}
                <div className="lg:col-span-4 flex flex-col min-w-0 min-h-0 border-b lg:border-b-0 border-[var(--sa-border-strong)]">
                  {/* Bills Outstandings */}
                  <section className="flex flex-col flex-1 min-h-[160px] lg:min-h-0">
                    <div className="px-3 py-1.5 bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] flex flex-wrap items-center justify-between gap-2 shrink-0">
                      <div className="flex items-center gap-3">
                        <span className="text-[10.5px] font-bold uppercase tracking-[0.07em] text-[#152c4e] dark:text-[#eef4fb] whitespace-nowrap">
                          Outstandings
                        </span>
                        <div className="flex items-center gap-2.5 text-[10.5px] no-print">
                          <button
                            type="button"
                            onClick={() => setOsView('receivables')}
                            className={`font-semibold pb-0.5 border-b-2 -mb-[7px] cursor-pointer whitespace-nowrap transition-colors ${
                              osView === 'receivables'
                                ? 'border-[#152c4e] dark:border-[#5eead4] text-[#152c4e] dark:text-[#5eead4]'
                                : 'border-transparent text-[var(--sa-muted)] hover:text-[var(--sa-text)]'
                            }`}
                          >
                            Rec ({receivables.length})
                          </button>
                          <button
                            type="button"
                            onClick={() => setOsView('payables')}
                            className={`font-semibold pb-0.5 border-b-2 -mb-[7px] cursor-pointer whitespace-nowrap transition-colors ${
                              osView === 'payables'
                                ? 'border-[#152c4e] dark:border-[#5eead4] text-[#152c4e] dark:text-[#5eead4]'
                                : 'border-transparent text-[var(--sa-muted)] hover:text-[var(--sa-text)]'
                            }`}
                          >
                            Pay ({payables.length})
                          </button>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onNavigate('report_outstanding', { reportTab: osView })}
                        className="text-[10.5px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer no-print"
                      >
                        Ageing ›
                      </button>
                    </div>
                    <div className="flex-1 min-h-0 overflow-auto">
                      <table className="w-full text-[11.5px] border-collapse">
                        <thead className="sticky top-0 z-10 bg-[var(--sa-surface)] border-b border-[var(--sa-border)]">
                          <tr className="text-[10px] font-bold uppercase tracking-[0.07em] text-[var(--sa-muted)]">
                            <th className="px-3 py-1.5 text-left">Date</th>
                            <th className="px-2 py-1.5 text-left">Party</th>
                            <th className="px-2 py-1.5 text-right">Age</th>
                            <th className="px-3 py-1.5 text-right">Pending</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--sa-border)]/70">
                          {activeOutstandings.length === 0 ? (
                            <tr>
                              <td colSpan={4} className="px-4 py-8 text-center text-[12px] text-[var(--sa-muted)]">
                                No pending {osView}.
                              </td>
                            </tr>
                          ) : (
                            activeOutstandings.slice(0, 15).map((o, idx) => (
                              <tr
                                key={`${o.partyLedgerId}_${o.billRef}_${idx}`}
                                onClick={() => onNavigate('report_ledger', { ledgerId: o.partyLedgerId })}
                                className="hover:bg-[var(--sa-surface-alt)] cursor-pointer transition-colors"
                              >
                                <td className="px-3 py-1.5 font-mono text-[var(--sa-muted)] whitespace-nowrap tabular-nums">
                                  {o.date === '2020-01-01' ? 'Op.' : formatDateDisplay(o.date, company.dateFormat)}
                                </td>
                                <td
                                  className="px-2 py-1.5 font-medium truncate max-w-[140px]"
                                  title={`${o.partyLedgerName} (${o.billRef})`}
                                >
                                  {o.partyLedgerName}
                                </td>
                                <td
                                  className={`px-2 py-1.5 text-right font-mono whitespace-nowrap tabular-nums ${
                                    o.ageDays > 30 ? 'text-[var(--sa-danger)] font-bold' : 'text-[var(--sa-muted)]'
                                  }`}
                                >
                                  {o.ageDays}d{o.ageDays > 30 ? '!' : ''}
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
                    <div className="mt-auto px-4 py-1.5 border-t border-[var(--sa-border)] bg-[var(--sa-surface-alt)]/70 flex items-center justify-between text-[11.5px] shrink-0">
                      <span className="font-semibold text-[#152c4e] dark:text-[#cbd8ea] truncate">
                        Total {osView === 'receivables' ? 'Receivable' : 'Payable'} ({activeOutstandings.length})
                      </span>
                      <span className="font-mono font-bold tabular-nums text-[#152c4e] dark:text-white shrink-0">
                        {fmt(osView === 'receivables' ? totalReceivablePaise : totalPayablePaise)}
                      </span>
                    </div>
                  </section>

                  {/* Cash & Bank Balances */}
                  <section className="flex flex-col border-t border-[var(--sa-border-strong)] shrink-0">
                    <div className="px-3 py-1.5 bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] flex items-center justify-between gap-2">
                      <span className="text-[10.5px] font-bold uppercase tracking-[0.07em] text-[#152c4e] dark:text-[#eef4fb]">
                        Cash &amp; Bank Balances
                      </span>
                      <button
                        type="button"
                        onClick={() => onNavigate('report_cash_bank', { reportTab: 'bank' })}
                        className="text-[10.5px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer no-print"
                      >
                        Cash/Bank Book ›
                      </button>
                    </div>
                    <div className="max-h-[104px] overflow-y-auto">
                      {[...cashRows, ...bankRows].length === 0 ? (
                        <div className="px-4 py-5 text-center text-[12px] text-[var(--sa-muted)]">
                          No Cash or Bank accounts configured.
                        </div>
                      ) : (
                        <table className="w-full text-[11.5px] border-collapse">
                          <tbody className="divide-y divide-[var(--sa-border)]/70">
                            {[...cashRows, ...bankRows].map((r) => (
                              <tr
                                key={r.ledger.id}
                                onClick={() => onNavigate('report_ledger', { ledgerId: r.ledger.id })}
                                className="hover:bg-[var(--sa-surface-alt)] cursor-pointer transition-colors"
                              >
                                <td className="px-4 py-1.5">
                                  <div className="flex items-baseline justify-between gap-2 min-w-0">
                                    <span className="font-medium truncate">{r.ledger.name}</span>
                                    <span className="text-[10px] text-[var(--sa-muted)] shrink-0">{r.groupName}</span>
                                  </div>
                                </td>
                                <td
                                  className={`px-4 py-1.5 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                                    r.closingSignedDr < 0 ? 'text-[var(--sa-danger)]' : 'text-[var(--sa-text)]'
                                  }`}
                                >
                                  {formatDrCr(r.closingSignedDr, { symbol: sym, decimals: dec, showZero: true })}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                    <div className="mt-auto px-4 py-1.5 border-t border-[var(--sa-border)] bg-[var(--sa-surface-alt)]/70 flex items-center justify-between text-[11.5px] shrink-0">
                      {unreconciledCount > 0 ? (
                        <>
                          <span className="text-[var(--sa-warning)] font-semibold">
                            {unreconciledCount} unreconciled item(s)
                          </span>
                          <button
                            type="button"
                            onClick={() => onNavigate('bank_reconciliation')}
                            className="font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer"
                          >
                            Reconcile ›
                          </button>
                        </>
                      ) : (
                        <>
                          <span className="font-semibold text-[#152c4e] dark:text-[#cbd8ea]">
                            Total Liquidity ({cashRows.length + bankRows.length} a/c)
                          </span>
                          <span className="font-mono font-bold tabular-nums text-[var(--sa-accent-text)]">
                            {formatDrCr(totalLiquiditySigned, { symbol: sym, decimals: dec, showZero: true })}
                          </span>
                        </>
                      )}
                    </div>
                  </section>

                  {/* GST Tax Matrix (GSTR-3B) */}
                  <section className="flex flex-col border-t border-[var(--sa-border-strong)] shrink-0">
                    <div className="px-3 py-1.5 bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] flex items-center justify-between gap-2">
                      <span className="text-[10.5px] font-bold uppercase tracking-[0.07em] text-[#152c4e] dark:text-[#eef4fb]">
                        GST Tax Matrix (GSTR-3B)
                      </span>
                      <button
                        type="button"
                        onClick={() => onNavigate('report_gst')}
                        className="text-[10.5px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer no-print"
                      >
                        Open GST ›
                      </button>
                    </div>
                    <table className="w-full text-[11px] border-collapse">
                      <thead>
                        <tr className="bg-[var(--sa-surface-alt)]/50 border-b border-[var(--sa-border)] text-[9.5px] font-bold uppercase tracking-[0.07em] text-[var(--sa-muted)]">
                          <th className="px-3 py-1 text-left">Head</th>
                          <th className="px-2 py-1 text-right">Output</th>
                          <th className="px-2 py-1 text-right">Input ITC</th>
                          <th className="px-3 py-1 text-right">Net</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--sa-border)]/70 font-mono tabular-nums">
                        <tr onClick={() => onNavigate('report_gst')} className="hover:bg-[var(--sa-surface-alt)] cursor-pointer">
                          <td className="px-3 py-1 font-sans font-medium text-[var(--sa-text-secondary)]">CGST</td>
                          <td className="px-2 py-1 text-right">{fmt(gst.outputCgst)}</td>
                          <td className="px-2 py-1 text-right text-[var(--sa-accent-text)]">{fmt(gst.inputCgst)}</td>
                          <td className="px-3 py-1 text-right font-bold">{fmt(gst.netPayableCgst)}</td>
                        </tr>
                        <tr onClick={() => onNavigate('report_gst')} className="hover:bg-[var(--sa-surface-alt)] cursor-pointer">
                          <td className="px-3 py-1 font-sans font-medium text-[var(--sa-text-secondary)]">SGST</td>
                          <td className="px-2 py-1 text-right">{fmt(gst.outputSgst)}</td>
                          <td className="px-2 py-1 text-right text-[var(--sa-accent-text)]">{fmt(gst.inputSgst)}</td>
                          <td className="px-3 py-1 text-right font-bold">{fmt(gst.netPayableSgst)}</td>
                        </tr>
                        <tr onClick={() => onNavigate('report_gst')} className="hover:bg-[var(--sa-surface-alt)] cursor-pointer">
                          <td className="px-3 py-1 font-sans font-medium text-[var(--sa-text-secondary)]">IGST</td>
                          <td className="px-2 py-1 text-right">{fmt(gst.outputIgst)}</td>
                          <td className="px-2 py-1 text-right text-[var(--sa-accent-text)]">{fmt(gst.inputIgst)}</td>
                          <td className="px-3 py-1 text-right font-bold">{fmt(gst.netPayableIgst)}</td>
                        </tr>
                      </tbody>
                    </table>
                    <div className="px-4 py-1.5 border-t border-[var(--sa-border)] bg-[var(--sa-surface-alt)]/70 flex items-center justify-between gap-2 text-[11.5px] shrink-0">
                      <span className="font-semibold text-[#152c4e] dark:text-[#cbd8ea] truncate">
                        {gst.netTotalPayable >= 0 ? 'Net GST Payable' : 'Excess ITC Credit'}{' '}
                        <span className="font-mono font-normal text-[var(--sa-muted)]">
                          ({gst.b2bCount} B2B · {gst.b2cCount} B2C)
                        </span>
                      </span>
                      <span
                        className={`font-mono font-bold tabular-nums shrink-0 ${
                          gst.netTotalPayable > 0 ? 'text-[var(--sa-warning)]' : 'text-[var(--sa-accent-text)]'
                        }`}
                      >
                        {fmt(Math.abs(gst.netTotalPayable))}
                      </span>
                    </div>
                  </section>
                </div>

                {/* COLUMN 3 (3/12): Key Financial Ratios + Stock Watch + Reports Index */}
                <div className="lg:col-span-3 flex flex-col min-w-0 min-h-0">
                  {/* Key Financial Ratios */}
                  <section className="flex flex-col shrink-0">
                    <div className="px-3 py-1.5 bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] flex items-center justify-between gap-2">
                      <span className="text-[10.5px] font-bold uppercase tracking-[0.07em] text-[#152c4e] dark:text-[#eef4fb]">
                        Financial Ratios
                      </span>
                      <button
                        type="button"
                        onClick={() => onNavigate('report_ratio')}
                        className="text-[10.5px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer no-print"
                      >
                        Ratio Sheet ›
                      </button>
                    </div>
                    <table className="w-full text-[11px] border-collapse">
                      <tbody className="divide-y divide-[var(--sa-border)]/70">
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
                            label: 'Working Capital',
                            val: fmt(ratios.workingCapitalPaise),
                            cls: ratios.workingCapitalPaise >= 0 ? 'text-[var(--sa-text)]' : 'text-[var(--sa-danger)]',
                            onClick: () => onNavigate('report_ratio'),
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
                          {
                            label: 'Debt / Equity',
                            val: `${ratios.debtEquityRatio.toFixed(2)} : 1`,
                            cls: 'text-[var(--sa-text)]',
                            onClick: () => onNavigate('report_ratio'),
                          },
                        ].map((item) => (
                          <tr
                            key={item.label}
                            onClick={item.onClick}
                            className="hover:bg-[var(--sa-surface-alt)] cursor-pointer transition-colors"
                          >
                            <td className="px-3 py-1 font-medium text-[var(--sa-text-secondary)] truncate">
                              {item.label}
                            </td>
                            <td className={`px-3 py-1 text-right font-mono font-bold tabular-nums whitespace-nowrap ${item.cls}`}>
                              {item.val}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </section>

                  {/* Stock Alerts / Valuation */}
                  <section className="flex flex-col border-t border-[var(--sa-border-strong)] shrink-0">
                    <div className="px-3 py-1.5 bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] flex items-center justify-between gap-2">
                      <span className="text-[10.5px] font-bold uppercase tracking-[0.07em] text-[#152c4e] dark:text-[#eef4fb]">
                        {lowStockAlerts.length > 0 ? `Stock Alerts (${lowStockAlerts.length})` : 'Stock Valuation'}
                      </span>
                      <button
                        type="button"
                        onClick={() => onNavigate('report_stock_summary')}
                        className="text-[10.5px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer no-print"
                      >
                        Summary ›
                      </button>
                    </div>
                    <div className="max-h-[92px] overflow-y-auto">
                      {lowStockAlerts.length > 0 ? (
                        <table className="w-full text-[11.5px] border-collapse">
                          <tbody className="divide-y divide-[var(--sa-border)]/70">
                            {lowStockAlerts.slice(0, 6).map((s) => (
                              <tr
                                key={s.item.id}
                                onClick={() => onNavigate('report_stock_ledger', { reportTab: s.item.id })}
                                className="hover:bg-[var(--sa-surface-alt)] cursor-pointer"
                              >
                                <td className="px-4 py-1.5 font-medium truncate max-w-[140px]">
                                  {s.item.name}
                                </td>
                                <td className="px-4 py-1.5 text-right font-mono font-bold tabular-nums text-[var(--sa-warning)] whitespace-nowrap">
                                  {s.closingQty} {s.item.unitSymbol}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      ) : topStockItems.length > 0 ? (
                        <table className="w-full text-[11.5px] border-collapse">
                          <tbody className="divide-y divide-[var(--sa-border)]/70">
                            {topStockItems.map((s) => (
                              <tr
                                key={s.item.id}
                                onClick={() => onNavigate('report_stock_ledger', { reportTab: s.item.id })}
                                className="hover:bg-[var(--sa-surface-alt)] cursor-pointer"
                              >
                                <td className="px-4 py-1.5 font-medium truncate max-w-[140px]">
                                  {s.item.name}
                                </td>
                                <td className="px-4 py-1.5 text-right font-mono font-bold tabular-nums whitespace-nowrap">
                                  {fmt(s.closingValuePaise)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      ) : (
                        <div className="px-4 py-4 text-[12px] text-[var(--sa-muted)] text-center">
                          No stock items configured yet.
                        </div>
                      )}
                    </div>
                  </section>

                  {/* Statements & Statutory Quick Index */}
                  <section className="flex flex-col flex-1 min-h-0 border-t border-[var(--sa-border-strong)] no-print">
                    <div className="px-3 py-1.5 bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] flex items-center justify-between gap-2 shrink-0">
                      <span className="text-[10.5px] font-bold uppercase tracking-[0.07em] text-[#152c4e] dark:text-[#eef4fb]">
                        Statements &amp; Statutory
                      </span>
                      <button
                        type="button"
                        onClick={() => onNavigate('reports_hub')}
                        className="text-[10.5px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer"
                      >
                        All Reports ›
                      </button>
                    </div>
                    <div className="divide-y divide-[var(--sa-border)]/70 text-[11px] flex-1 min-h-0 overflow-y-auto">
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
                      ).map((rep) => (
                        <button
                          key={rep.screen}
                          type="button"
                          onClick={() => onNavigate(rep.screen)}
                          className="w-full px-3 py-1 flex items-center justify-between text-left hover:bg-[var(--sa-surface-alt)] cursor-pointer gap-2 transition-colors"
                        >
                          <span className="font-medium text-[var(--sa-text)] truncate">{rep.title}</span>
                          <span className="font-mono text-[10px] font-semibold text-[var(--sa-accent-text)] shrink-0">
                            Open ›
                          </span>
                        </button>
                      ))}
                    </div>
                    <div className="mt-auto border-t border-[var(--sa-border-strong)] bg-[var(--sa-surface-alt)]/70 grid grid-cols-2 text-[10.5px] font-semibold shrink-0">
                      <button
                        type="button"
                        onClick={() => onNavigate('report_gst')}
                        className="px-2.5 py-1.5 text-left text-[var(--sa-text-secondary)] border-r border-b border-[var(--sa-border)] hover:bg-[var(--sa-surface-hover)] hover:text-[#152c4e] dark:hover:text-[#5eead4] truncate cursor-pointer transition-colors"
                      >
                        GST &amp; E-Invoice
                      </button>
                      <button
                        type="button"
                        onClick={() => onNavigate('statutory_utilities')}
                        className="px-2.5 py-1.5 text-left text-[var(--sa-text-secondary)] border-b border-[var(--sa-border)] hover:bg-[var(--sa-surface-hover)] hover:text-[#152c4e] dark:hover:text-[#5eead4] truncate cursor-pointer transition-colors"
                      >
                        GSTR-9 / TDS / PF
                      </button>
                      <button
                        type="button"
                        onClick={() => onNavigate('advanced_inventory')}
                        className="px-2.5 py-1.5 text-left text-[var(--sa-text-secondary)] border-r border-[var(--sa-border)] hover:bg-[var(--sa-surface-hover)] hover:text-[#152c4e] dark:hover:text-[#5eead4] truncate cursor-pointer transition-colors"
                      >
                        Stock Ageing / SO-PO
                      </button>
                      <button
                        type="button"
                        onClick={() => onNavigate('power_reports')}
                        className="px-2.5 py-1.5 text-left text-[var(--sa-text-secondary)] hover:bg-[var(--sa-surface-hover)] hover:text-[#152c4e] dark:hover:text-[#5eead4] truncate cursor-pointer transition-colors"
                      >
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
