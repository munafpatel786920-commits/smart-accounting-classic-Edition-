import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  Boxes,
  Calendar,
  ChevronDown,
  ChevronRight,
  Columns3,
  Copy,
  Download,
  FileSpreadsheet,
  GitCompareArrows,
  Landmark,
  Layers,
  Mail,
  MessageCircle,
  Printer,
  Receipt,
  Scale,
  Search,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import type { Company, CompanyDataset, ScreenId, Voucher } from '../types/accounting';
import type { NavOptions } from '../types/workspace';
import {
  buildLedgerShareMessage,
  buildMailtoUrl,
  buildWhatsAppUrl,
  loadCashflowSettings,
} from '../utils/partyCashflow';
import {
  computeBalanceSheet,
  computeCashFlow,
  computeGodownSummary,
  computeGroupSummary,
  computeGstSummary,
  computeIndirectTaxSummary,
  computeLedgerBalances,
  computeLedgerMovements,
  computeOutstandings,
  computeProfitAndLoss,
  computeRatios,
  computeStockSummary,
} from '../utils/accountingEngine';
import { isGroupDescendant } from '../utils/constants';
import { exportRowsToCSV, exportRowsToExcel, triggerPrint } from '../utils/exportUtils';
import { matchesCharKey } from '../utils/keyboard';
import { formatDateDisplay, formatDrCr, formatMoney } from '../utils/money';
import {
  DesktopContextMenu,
  SortableTh,
  trackRecentReport,
  type ContextMenuItem,
} from './DesktopControls';

interface FinancialReportsProps {
  screen: ScreenId;
  isActive?: boolean;
  company: Company;
  dataset: CompanyDataset;
  fromDate: string;
  toDate: string;
  initialLedgerId?: string;
  initialTab?: string;
  onOpenLedger: (ledgerId: string) => void;
  onOpenVoucher: (voucher: Voucher) => void;
  onOpenPeriodModal?: () => void;
  onNavigateReport?: (screen: ScreenId, opts?: NavOptions) => void;
  onBack: () => void;
}

function shiftYearIso(iso: string, yearsDelta: number): string {
  const parts = iso.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return iso;
  const [y, m, d] = parts;
  const targetYear = y + yearsDelta;
  const maxDay = new Date(targetYear, m, 0).getDate();
  const safeDay = Math.min(d, maxDay);
  return `${String(targetYear).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(safeDay).padStart(2, '0')}`;
}

function formatVariancePct(curr: number, prev: number): string {
  if (prev === 0) return curr === 0 ? '0.0%' : '—';
  const pct = ((curr - prev) / Math.abs(prev)) * 100;
  return `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
}

interface ReportCatalogItem {
  id: string;
  category:
    | 'Financial Statements'
    | 'Books & Ledgers'
    | 'Inventory & Valuation'
    | 'Receivables & Payables'
    | 'Taxation & Statutory'
    | 'Payroll & Budgeting';
  title: string;
  description: string;
  screen: ScreenId;
  opts?: NavOptions;
  metric?: string;
}

export function FinancialReports({
  screen,
  isActive = true,
  company,
  dataset,
  fromDate,
  toDate,
  initialLedgerId,
  initialTab,
  onOpenLedger,
  onOpenVoucher,
  onOpenPeriodModal,
  onNavigateReport,
  onBack,
}: FinancialReportsProps) {
  const [detailed, setDetailed] = useState(true);
  const [comparePeriod, setComparePeriod] = useState(false);
  const [search, setSearch] = useState('');
  const [hubQuery, setHubQuery] = useState('');
  const [selectedLedgerId, setSelectedLedgerId] = useState(
    initialLedgerId || dataset.ledgers[0]?.id || ''
  );
  const [selectedGodownId, setSelectedGodownId] = useState<string>('ALL');
  const [gstTab, setGstTab] = useState<'gstr3b' | 'gstr1' | 'hsn' | 'itc'>('gstr3b');
  const [osTab, setOsTab] = useState<'receivables' | 'payables'>(
    initialTab === 'payables' ? 'payables' : 'receivables'
  );
  const [cashBankTab, setCashBankTab] = useState<'cash' | 'bank'>(
    initialTab === 'bank' ? 'bank' : 'cash'
  );
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(() => new Set());
  const [showColMenu, setShowColMenu] = useState(false);
  const [cols, setCols] = useState({
    group: true,
    opening: true,
    periodTurnover: true,
    hsn: true,
    avgRate: true,
  });

  const [sortState, setSortState] = useState<{ key: string; dir: 'asc' | 'desc' }>({
    key: '',
    dir: 'asc',
  });
  const [selIdx, setSelIdx] = useState(0);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    items: ContextMenuItem[];
  } | null>(null);

  const colMenuRef = useRef<HTMLDivElement>(null);

  const toggleSort = (key: string) => {
    setSortState((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
        : { key, dir: 'asc' }
    );
  };

  useEffect(() => {
    setSortState({ key: '', dir: 'asc' });
    setSelIdx(0);
    setSearch('');
  }, [screen, gstTab, osTab, cashBankTab]);

  useEffect(() => {
    if (initialLedgerId) setSelectedLedgerId(initialLedgerId);
  }, [initialLedgerId]);

  useEffect(() => {
    if (screen === 'report_outstanding') {
      setOsTab(initialTab === 'payables' ? 'payables' : 'receivables');
    }
    if (screen === 'report_cash_bank') {
      setCashBankTab(initialTab === 'bank' ? 'bank' : 'cash');
    }
  }, [screen, initialTab]);

  useEffect(() => {
    if (!showColMenu) return;
    const onDocClick = (e: MouseEvent) => {
      if (colMenuRef.current && !colMenuRef.current.contains(e.target as Node)) {
        setShowColMenu(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [showColMenu]);

  useEffect(() => {
    if (!isActive) return;
    const h = (e: KeyboardEvent) => {
      if (contextMenu) return;
      if (e.altKey && (e.key === 'F1' || e.key === 'F5')) {
        e.preventDefault();
        e.stopPropagation();
        setDetailed((d) => !d);
      } else if ((e.ctrlKey || e.metaKey) && matchesCharKey(e, 'p')) {
        e.preventDefault();
        e.stopPropagation();
        triggerPrint();
      } else if (e.key === 'Escape') {
        if (showColMenu) {
          e.preventDefault();
          e.stopPropagation();
          setShowColMenu(false);
          return;
        }
        const activeEl = document.activeElement as HTMLElement | null;
        const tag = (activeEl?.tagName || '').toLowerCase();
        if (tag === 'input' || tag === 'select' || tag === 'textarea') {
          if (search) {
            e.preventDefault();
            e.stopPropagation();
            setSearch('');
            return;
          }
          activeEl?.blur();
        }
        e.preventDefault();
        e.stopPropagation();
        onBack();
      }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [contextMenu, isActive, onBack, search, showColMenu]);

  const sym = company.currencySymbol || '₹';
  const dec = company.decimalPlaces ?? 2;
  const fmt = useCallback(
    (m: number, showZero = false) => formatMoney(m, { symbol: sym, decimals: dec, showZero }),
    [sym, dec]
  );

  const prevFromDate = useMemo(() => shiftYearIso(fromDate, -1), [fromDate]);
  const prevToDate = useMemo(() => shiftYearIso(toDate, -1), [toDate]);

  const bs = useMemo(() => computeBalanceSheet(dataset, fromDate, toDate), [dataset, fromDate, toDate]);
  const pnl = useMemo(() => computeProfitAndLoss(dataset, fromDate, toDate), [dataset, fromDate, toDate]);
  const trialRows = useMemo(() => computeLedgerBalances(dataset, fromDate, toDate), [dataset, fromDate, toDate]);
  const grpSummary = useMemo(() => computeGroupSummary(dataset, fromDate, toDate), [dataset, fromDate, toDate]);
  const godownSummary = useMemo(() => computeGodownSummary(dataset, fromDate, toDate), [dataset, fromDate, toDate]);
  const stockRows = useMemo(
    () => computeStockSummary(dataset, fromDate, toDate, selectedGodownId),
    [dataset, fromDate, toDate, selectedGodownId]
  );
  const gst = useMemo(() => computeGstSummary(dataset, fromDate, toDate), [dataset, fromDate, toDate]);
  const ratios = useMemo(() => computeRatios(dataset, fromDate, toDate), [dataset, fromDate, toDate]);
  const cashFlow = useMemo(() => computeCashFlow(dataset, fromDate, toDate), [dataset, fromDate, toDate]);
  const outstandings = useMemo(() => computeOutstandings(dataset, osTab, toDate), [dataset, osTab, toDate]);

  const prevBs = useMemo(
    () => (comparePeriod ? computeBalanceSheet(dataset, prevFromDate, prevToDate) : null),
    [comparePeriod, dataset, prevFromDate, prevToDate]
  );
  const prevPnl = useMemo(
    () => (comparePeriod ? computeProfitAndLoss(dataset, prevFromDate, prevToDate) : null),
    [comparePeriod, dataset, prevFromDate, prevToDate]
  );
  const prevTrialRows = useMemo(
    () => (comparePeriod ? computeLedgerBalances(dataset, prevFromDate, prevToDate) : null),
    [comparePeriod, dataset, prevFromDate, prevToDate]
  );
  const prevGrpSummary = useMemo(
    () => (comparePeriod ? computeGroupSummary(dataset, prevFromDate, prevToDate) : null),
    [comparePeriod, dataset, prevFromDate, prevToDate]
  );
  const prevStockRows = useMemo(
    () => (comparePeriod ? computeStockSummary(dataset, prevFromDate, prevToDate, selectedGodownId) : null),
    [comparePeriod, dataset, prevFromDate, prevToDate, selectedGodownId]
  );
  const prevRatios = useMemo(
    () => (comparePeriod ? computeRatios(dataset, prevFromDate, prevToDate) : null),
    [comparePeriod, dataset, prevFromDate, prevToDate]
  );

  const prevTrialMap = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of prevTrialRows || []) m.set(r.ledger.id, r.closingSignedDr);
    return m;
  }, [prevTrialRows]);

  const prevGrpMap = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of prevGrpSummary || []) m.set(r.group.id, r.closingSignedDr);
    return m;
  }, [prevGrpSummary]);

  const prevStockMap = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of prevStockRows || []) m.set(s.item.id, s.closingValuePaise);
    return m;
  }, [prevStockRows]);

  const titleMap: Partial<Record<ScreenId, string>> = useMemo(
    () => ({
      reports_hub: 'Financial Reports & Analytics Hub',
      report_balance_sheet: 'Balance Sheet',
      report_pnl: 'Profit & Loss Statement',
      report_trial_balance: 'Trial Balance',
      report_group_summary: 'Group Summary',
      report_ledger: 'Ledger Account Statement',
      report_cash_bank: cashBankTab === 'bank' ? 'Bank Book' : 'Cash Book',
      report_stock_summary: 'Stock Summary',
      report_stock_ledger: 'Stock Ledger',
      report_outstanding: osTab === 'payables' ? 'Outstanding Payables' : 'Outstanding Receivables',
      report_ageing: 'Receivables & Payables Ageing',
      report_cash_flow: 'Cash Flow Statement',
      report_funds_flow: 'Funds Flow Statement',
      report_ratio: 'Principal Ratio Analysis',
      report_cost_centre: 'Cost Centre Summary',
      report_budget: 'Budget Variance Report',
      report_gst: 'GST Statutory Reports',
      report_tds: 'TDS / TCS Summary',
      report_vat: 'VAT / CST Reports',
      report_excise: 'Excise Duty (Central Excise / CENVAT)',
      report_service_tax: 'Service Tax Summary',
      report_payroll: 'Payroll Salary Register',
    }),
    [cashBankTab, osTab]
  );

  const title = titleMap[screen] || 'Financial Report';

  const indirectTaxMeta = useMemo(() => {
    if (screen === 'report_vat') {
      return {
        taxType: 'VAT' as const,
        label: 'VAT',
        fullTitle: 'Value Added Tax (VAT)',
      };
    }
    if (screen === 'report_excise') {
      return {
        taxType: 'Excise' as const,
        label: 'Excise Duty',
        fullTitle: 'Central Excise Duty',
      };
    }
    if (screen === 'report_service_tax') {
      return {
        taxType: 'Service Tax' as const,
        label: 'Service Tax',
        fullTitle: 'Service Tax',
      };
    }
    return null;
  }, [screen]);

  const indirectTaxSummary = useMemo(() => {
    if (!indirectTaxMeta) return null;
    return computeIndirectTaxSummary(dataset, fromDate, toDate, indirectTaxMeta.taxType);
  }, [indirectTaxMeta, dataset, fromDate, toDate]);

  useEffect(() => {
    if (isActive && screen !== 'reports_hub') {
      trackRecentReport(screen, title);
    }
  }, [isActive, screen, title]);

  const supportsComparison =
    screen === 'report_balance_sheet' ||
    screen === 'report_pnl' ||
    screen === 'report_trial_balance' ||
    screen === 'report_group_summary' ||
    screen === 'report_stock_summary' ||
    screen === 'report_stock_ledger' ||
    screen === 'report_ratio';

  const supportsColumns =
    screen === 'report_trial_balance' ||
    screen === 'report_group_summary' ||
    screen === 'report_stock_summary' ||
    screen === 'report_stock_ledger';

  const supportsDetailsToggle =
    screen === 'report_balance_sheet' ||
    screen === 'report_pnl' ||
    screen === 'report_ledger' ||
    screen === 'report_cash_bank';

  const toggleSection = (key: string) => {
    setCollapsedSections((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  // Filtered + Sorted Data Views
  const displayedTrialOrGroup = useMemo(() => {
    const base = (screen === 'report_group_summary' ? grpSummary : trialRows).filter((r) => {
      const label = 'ledger' in r ? r.ledger.name : r.group.name;
      const under = 'ledger' in r ? r.groupName : r.group.nature;
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return label.toLowerCase().includes(q) || under.toLowerCase().includes(q);
    });
    if (!sortState.key) return base;
    const mult = sortState.dir === 'asc' ? 1 : -1;
    return [...base].sort((a, b) => {
      const aLabel = 'ledger' in a ? a.ledger.name : a.group.name;
      const bLabel = 'ledger' in b ? b.ledger.name : b.group.name;
      const aUnder = 'ledger' in a ? a.groupName : a.group.nature;
      const bUnder = 'ledger' in b ? b.groupName : b.group.nature;
      let cmp = 0;
      if (sortState.key === 'name') cmp = aLabel.localeCompare(bLabel);
      else if (sortState.key === 'under') cmp = aUnder.localeCompare(bUnder);
      else if (sortState.key === 'opening') cmp = a.openingSignedDr - b.openingSignedDr;
      else if (sortState.key === 'debit') cmp = a.periodDebit - b.periodDebit;
      else if (sortState.key === 'credit') cmp = a.periodCredit - b.periodCredit;
      else if (sortState.key === 'closingDr') {
        cmp = (a.closingSignedDr > 0 ? a.closingSignedDr : 0) - (b.closingSignedDr > 0 ? b.closingSignedDr : 0);
      } else if (sortState.key === 'closingCr') {
        cmp = (a.closingSignedDr < 0 ? -a.closingSignedDr : 0) - (b.closingSignedDr < 0 ? -b.closingSignedDr : 0);
      }
      return cmp * mult;
    });
  }, [grpSummary, screen, search, sortState, trialRows]);

  const displayedStock = useMemo(() => {
    const base = stockRows.filter((s) => {
      if (
        selectedGodownId !== 'ALL' &&
        s.openingQty === 0 &&
        s.inwardQty === 0 &&
        s.outwardQty === 0 &&
        s.closingQty === 0
      ) {
        return false;
      }
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return s.item.name.toLowerCase().includes(q) || (s.item.hsnCode || '').toLowerCase().includes(q);
    });
    if (!sortState.key) return base;
    const mult = sortState.dir === 'asc' ? 1 : -1;
    return [...base].sort((a, b) => {
      let cmp = 0;
      if (sortState.key === 'name') cmp = a.item.name.localeCompare(b.item.name);
      else if (sortState.key === 'hsn') cmp = (a.item.hsnCode || '').localeCompare(b.item.hsnCode || '');
      else if (sortState.key === 'opening') cmp = a.openingQty - b.openingQty;
      else if (sortState.key === 'inward') cmp = a.inwardQty - b.inwardQty;
      else if (sortState.key === 'outward') cmp = a.outwardQty - b.outwardQty;
      else if (sortState.key === 'closingQty') cmp = a.closingQty - b.closingQty;
      else if (sortState.key === 'avgRate') cmp = a.closingRatePaise - b.closingRatePaise;
      else if (sortState.key === 'closingValue') cmp = a.closingValuePaise - b.closingValuePaise;
      return cmp * mult;
    });
  }, [search, selectedGodownId, sortState, stockRows]);

  const displayedOutstandings = useMemo(() => {
    const base = outstandings.filter((o) => {
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return o.partyLedgerName.toLowerCase().includes(q) || o.billRef.toLowerCase().includes(q);
    });
    if (!sortState.key) return base;
    const mult = sortState.dir === 'asc' ? 1 : -1;
    return [...base].sort((a, b) => {
      let cmp = 0;
      if (sortState.key === 'date') cmp = a.date.localeCompare(b.date);
      else if (sortState.key === 'billRef') cmp = a.billRef.localeCompare(b.billRef);
      else if (sortState.key === 'party') cmp = a.partyLedgerName.localeCompare(b.partyLedgerName);
      else if (sortState.key === 'total') cmp = a.totalPaise - b.totalPaise;
      else if (sortState.key === 'pending') cmp = a.pendingPaise - b.pendingPaise;
      else if (sortState.key === 'ageDays') cmp = a.ageDays - b.ageDays;
      else if (sortState.key === 'bucket') cmp = a.bucket.localeCompare(b.bucket);
      return cmp * mult;
    });
  }, [outstandings, search, sortState]);

  const sortedGstr1 = useMemo(() => {
    const base = gst.salesVouchers;
    if (!sortState.key) return base;
    const mult = sortState.dir === 'asc' ? 1 : -1;
    return [...base].sort((a, b) => {
      let cmp = 0;
      if (sortState.key === 'date') cmp = a.date.localeCompare(b.date);
      else if (sortState.key === 'voucherNo') cmp = a.voucherNo.localeCompare(b.voucherNo, undefined, { numeric: true });
      else if (sortState.key === 'party') cmp = (a.partyLedgerName || '').localeCompare(b.partyLedgerName || '');
      else if (sortState.key === 'gstin') cmp = (a.partyGstin || '').localeCompare(b.partyGstin || '');
      else if (sortState.key === 'type') cmp = (a.partyGstin ? 'B2B' : 'B2C').localeCompare(b.partyGstin ? 'B2B' : 'B2C');
      else if (sortState.key === 'taxable') cmp = (a.taxableTotalPaise || 0) - (b.taxableTotalPaise || 0);
      else if (sortState.key === 'cgstSgst') {
        cmp = (a.cgstTotalPaise || 0) + (a.sgstTotalPaise || 0) - ((b.cgstTotalPaise || 0) + (b.sgstTotalPaise || 0));
      } else if (sortState.key === 'igst') cmp = (a.igstTotalPaise || 0) - (b.igstTotalPaise || 0);
      else if (sortState.key === 'total') cmp = a.totalDebitPaise - b.totalDebitPaise;
      return cmp * mult;
    });
  }, [gst.salesVouchers, sortState]);

  const sortedHsn = useMemo(() => {
    const base = gst.hsnSummary;
    if (!sortState.key) return base;
    const mult = sortState.dir === 'asc' ? 1 : -1;
    return [...base].sort((a, b) => {
      let cmp = 0;
      if (sortState.key === 'hsn') cmp = a.hsn.localeCompare(b.hsn);
      else if (sortState.key === 'rate') cmp = a.gstRate - b.gstRate;
      else if (sortState.key === 'qty') cmp = a.qty - b.qty;
      else if (sortState.key === 'taxable') cmp = a.taxable - b.taxable;
      else if (sortState.key === 'cgst') cmp = a.cgst - b.cgst;
      else if (sortState.key === 'sgst') cmp = a.sgst - b.sgst;
      else if (sortState.key === 'igst') cmp = a.igst - b.igst;
      else if (sortState.key === 'total') cmp = a.total - b.total;
      return cmp * mult;
    });
  }, [gst.hsnSummary, sortState]);

  const sortedItc = useMemo(() => {
    const base = gst.purchaseVouchers;
    if (!sortState.key) return base;
    const mult = sortState.dir === 'asc' ? 1 : -1;
    return [...base].sort((a, b) => {
      let cmp = 0;
      if (sortState.key === 'date') cmp = a.date.localeCompare(b.date);
      else if (sortState.key === 'voucherNo') cmp = a.voucherNo.localeCompare(b.voucherNo, undefined, { numeric: true });
      else if (sortState.key === 'party') cmp = (a.partyLedgerName || '').localeCompare(b.partyLedgerName || '');
      else if (sortState.key === 'taxable') cmp = (a.taxableTotalPaise || 0) - (b.taxableTotalPaise || 0);
      else if (sortState.key === 'cgst') cmp = (a.cgstTotalPaise || 0) - (b.cgstTotalPaise || 0);
      else if (sortState.key === 'sgst') cmp = (a.sgstTotalPaise || 0) - (b.sgstTotalPaise || 0);
      else if (sortState.key === 'igst') cmp = (a.igstTotalPaise || 0) - (b.igstTotalPaise || 0);
      return cmp * mult;
    });
  }, [gst.purchaseVouchers, sortState]);

  const sortedCashFlow = useMemo(() => {
    const base = cashFlow.rows;
    if (!sortState.key) return base;
    const mult = sortState.dir === 'asc' ? 1 : -1;
    return [...base].sort((a, b) => {
      let cmp = 0;
      if (sortState.key === 'date') cmp = a.date.localeCompare(b.date);
      else if (sortState.key === 'type') cmp = a.voucherType.localeCompare(b.voucherType);
      else if (sortState.key === 'voucherNo') cmp = a.voucherNo.localeCompare(b.voucherNo, undefined, { numeric: true });
      else if (sortState.key === 'particulars') cmp = a.particulars.localeCompare(b.particulars);
      else if (sortState.key === 'inflow') cmp = a.inflow - b.inflow;
      else if (sortState.key === 'outflow') cmp = a.outflow - b.outflow;
      return cmp * mult;
    });
  }, [cashFlow.rows, sortState]);

  const handleExport = useCallback(
    (kind: 'excel' | 'csv') => {
      let rows: Record<string, unknown>[] = [];
      if (screen === 'report_trial_balance') {
        rows = trialRows.map((r) => ({
          Ledger: r.ledger.name,
          Group: r.groupName,
          Opening: r.openingSignedDr / 100,
          Debit: r.periodDebit / 100,
          Credit: r.periodCredit / 100,
          Closing: r.closingSignedDr / 100,
          ...(comparePeriod ? { PriorClosing: (prevTrialMap.get(r.ledger.id) ?? 0) / 100 } : {}),
        }));
      } else if (screen === 'report_group_summary') {
        rows = grpSummary.map((r) => ({
          Group: r.group.name,
          Nature: r.group.nature,
          Opening: r.openingSignedDr / 100,
          Debit: r.periodDebit / 100,
          Credit: r.periodCredit / 100,
          Closing: r.closingSignedDr / 100,
          ...(comparePeriod ? { PriorClosing: (prevGrpMap.get(r.group.id) ?? 0) / 100 } : {}),
        }));
      } else if (screen === 'report_stock_summary' || screen === 'report_stock_ledger') {
        const gdwLabel =
          selectedGodownId === 'ALL'
            ? 'All Godowns'
            : godownSummary.find((g) => g.godownId === selectedGodownId)?.godownName || selectedGodownId;
        rows = displayedStock.map((s) => ({
          Godown: gdwLabel,
          Item: s.item.name,
          HSN: s.item.hsnCode || '',
          OpeningQty: s.openingQty,
          InwardQty: s.inwardQty,
          OutwardQty: s.outwardQty,
          ClosingQty: s.closingQty,
          AvgRate: s.closingRatePaise / 100,
          ClosingValue: s.closingValuePaise / 100,
          ...(comparePeriod ? { PriorClosingValue: (prevStockMap.get(s.item.id) ?? 0) / 100 } : {}),
        }));
      } else if (screen === 'report_outstanding' || screen === 'report_ageing') {
        rows = outstandings.map((o) => ({
          Date: o.date,
          Party: o.partyLedgerName,
          BillRef: o.billRef,
          Total: o.totalPaise / 100,
          Pending: o.pendingPaise / 100,
          AgeDays: o.ageDays,
          Bucket: o.bucket,
        }));
      } else if (screen === 'report_gst') {
        rows = gst.hsnSummary.map((h) => ({
          HSN: h.hsn,
          Rate: h.gstRate,
          Qty: h.qty,
          Taxable: h.taxable / 100,
          CGST: h.cgst / 100,
          SGST: h.sgst / 100,
          IGST: h.igst / 100,
          Total: h.total / 100,
        }));
      } else if (
        (screen === 'report_vat' || screen === 'report_excise' || screen === 'report_service_tax') &&
        indirectTaxSummary
      ) {
        const all = [...indirectTaxSummary.salesVouchers, ...indirectTaxSummary.purchaseVouchers];
        rows = all.map((v) => ({
          Date: v.date,
          Type: v.voucherType,
          VoucherNo: v.voucherNo,
          Party: v.partyLedgerName || '',
          Taxable: (v.taxableTotalPaise || 0) / 100,
          TaxAmount: indirectTaxSummary.getTaxFromVoucher(v) / 100,
          InvoiceTotal: v.totalDebitPaise / 100,
        }));
      } else if (screen === 'report_ledger' || screen === 'report_cash_bank') {
        const m = computeLedgerMovements(selectedLedgerId, dataset, fromDate, toDate);
        rows = m.movements.map((x) => ({
          Date: x.date,
          VoucherType: x.voucherType,
          VoucherNo: x.voucherNo,
          Particulars: x.particulars,
          Debit: x.debitPaise / 100,
          Credit: x.creditPaise / 100,
          Balance: x.runningSignedDr / 100,
        }));
      } else if (screen === 'report_cash_flow' || screen === 'report_funds_flow') {
        rows = cashFlow.rows.map((r) => ({
          Date: r.date,
          Type: r.voucherType,
          VoucherNo: r.voucherNo,
          Particulars: r.particulars,
          Inflow: r.inflow / 100,
          Outflow: r.outflow / 100,
        }));
      } else {
        rows = [
          { Metric: 'Sales Total', Amount: pnl.salesTotal / 100 },
          { Metric: 'Purchase Total', Amount: pnl.purchaseTotal / 100 },
          { Metric: 'Gross Profit', Amount: pnl.grossProfit / 100 },
          { Metric: 'Net Profit', Amount: pnl.netProfit / 100 },
          { Metric: 'Total Assets', Amount: bs.totalAssets / 100 },
          { Metric: 'Total Liabilities', Amount: bs.totalLiabilities / 100 },
        ];
      }
      if (kind === 'excel') exportRowsToExcel(rows, title, `${title}_${fromDate}_${toDate}`);
      else exportRowsToCSV(rows, `${title}_${fromDate}_${toDate}`);
    },
    [
      bs.totalAssets,
      bs.totalLiabilities,
      cashFlow.rows,
      comparePeriod,
      dataset,
      displayedStock,
      fromDate,
      godownSummary,
      grpSummary,
      gst.hsnSummary,
      outstandings,
      pnl.grossProfit,
      pnl.netProfit,
      pnl.purchaseTotal,
      pnl.salesTotal,
      prevGrpMap,
      prevStockMap,
      prevTrialMap,
      screen,
      selectedGodownId,
      selectedLedgerId,
      stockRows,
      title,
      toDate,
      trialRows,
    ]
  );

  useEffect(() => {
    if (!isActive) return;
    const onExport = () => handleExport('excel');
    window.addEventListener('sa-export-request', onExport);
    window.addEventListener('ca-export-request', onExport);
    return () => {
      window.removeEventListener('sa-export-request', onExport);
      window.removeEventListener('ca-export-request', onExport);
    };
  }, [handleExport, isActive]);

  const totalStockVal = useMemo(
    () => displayedStock.reduce((s, r) => s + r.closingValuePaise, 0),
    [displayedStock]
  );

  const hubCatalog = useMemo<ReportCatalogItem[]>(
    () => [
      {
        id: 'bs',
        category: 'Financial Statements',
        title: 'Balance Sheet',
        description: 'Assets, liabilities, capital and closing profit statement',
        screen: 'report_balance_sheet',
        metric: fmt(Math.max(bs.totalAssets, bs.totalLiabilities), true),
      },
      {
        id: 'pnl',
        category: 'Financial Statements',
        title: 'Profit & Loss Statement',
        description: 'Trading account, gross margin, and net operating earnings',
        screen: 'report_pnl',
        metric: fmt(pnl.netProfit, true),
      },
      {
        id: 'tb',
        category: 'Financial Statements',
        title: 'Trial Balance',
        description: 'Ledger-wise opening, period turnover, and closing debit/credit',
        screen: 'report_trial_balance',
        metric: `${trialRows.length} ledgers`,
      },
      {
        id: 'grp',
        category: 'Financial Statements',
        title: 'Group Summary',
        description: 'Consolidated balances rolled up across account groups',
        screen: 'report_group_summary',
        metric: `${grpSummary.length} groups`,
      },
      {
        id: 'cf',
        category: 'Financial Statements',
        title: 'Cash Flow Statement',
        description: 'Net cash and bank inflows versus operational outflows',
        screen: 'report_cash_flow',
        metric: fmt(cashFlow.netFlowPaise, true),
      },
      {
        id: 'ff',
        category: 'Financial Statements',
        title: 'Funds Flow Statement',
        description: 'Working capital and fund movement register across periods',
        screen: 'report_funds_flow',
        metric: fmt(ratios.workingCapitalPaise, true),
      },
      {
        id: 'ratio',
        category: 'Financial Statements',
        title: 'Principal Ratio Analysis',
        description: 'Liquidity, leverage, ROE, and inventory turnover ratios',
        screen: 'report_ratio',
        metric: `${ratios.currentRatio.toFixed(2)} : 1`,
      },
      {
        id: 'daybook',
        category: 'Books & Ledgers',
        title: 'Transaction Day Book',
        description: 'Chronological register of posted, optional, and cancelled vouchers',
        screen: 'day_book',
        metric: `${dataset.vouchers.length} vouchers`,
      },
      {
        id: 'ledger',
        category: 'Books & Ledgers',
        title: 'Ledger Account Statement',
        description: 'Running ledger balance and voucher-by-voucher drill-down',
        screen: 'report_ledger',
        metric: `${dataset.ledgers.length} accounts`,
      },
      {
        id: 'cashbook',
        category: 'Books & Ledgers',
        title: 'Cash Book',
        description: 'Daily cash receipts, payments, and closing cash balance',
        screen: 'report_cash_bank',
        opts: { reportTab: 'cash' },
      },
      {
        id: 'bankbook',
        category: 'Books & Ledgers',
        title: 'Bank Book',
        description: 'Bank account ledger movements and cheque transaction history',
        screen: 'report_cash_bank',
        opts: { reportTab: 'bank' },
      },
      {
        id: 'stocksum',
        category: 'Inventory & Valuation',
        title: 'Stock Summary',
        description: 'Item-wise opening, inward, outward quantities and valuation',
        screen: 'report_stock_summary',
        metric: fmt(totalStockVal, true),
      },
      {
        id: 'stockldg',
        category: 'Inventory & Valuation',
        title: 'Stock Ledger',
        description: 'Detailed stock movement valuation and low-stock flags',
        screen: 'report_stock_ledger',
        metric: `${stockRows.length} items`,
      },
      {
        id: 'rec',
        category: 'Receivables & Payables',
        title: 'Outstanding Receivables',
        description: 'Customer invoice ageing and pending bill collections',
        screen: 'report_outstanding',
        opts: { reportTab: 'receivables' },
        metric: fmt(ratios.debtorsTotal, true),
      },
      {
        id: 'pay',
        category: 'Receivables & Payables',
        title: 'Outstanding Payables',
        description: 'Vendor pending bills and due obligations by bucket',
        screen: 'report_outstanding',
        opts: { reportTab: 'payables' },
        metric: fmt(ratios.creditorsTotal, true),
      },
      {
        id: 'age',
        category: 'Receivables & Payables',
        title: 'Ageing Analysis',
        description: '0–30, 31–60, 61–90 and 90+ days overdue bill distribution',
        screen: 'report_ageing',
      },
      {
        id: 'gst',
        category: 'Taxation & Statutory',
        title: 'GST Reports (GSTR-3B / GSTR-1 / HSN)',
        description: 'Output tax liability, input tax credit, and HSN summary',
        screen: 'report_gst',
        metric: fmt(gst.netTotalPayable, true),
      },
      {
        id: 'tds',
        category: 'Taxation & Statutory',
        title: 'TDS / TCS Summary',
        description: 'Section-wise withholding thresholds and deducted amounts',
        screen: 'report_tds',
        metric: `${dataset.tdsSections.length} sections`,
      },
      {
        id: 'vat',
        category: 'Taxation & Statutory',
        title: 'VAT Reports (VAT / CST)',
        description: 'Output VAT, input VAT credit, net payable & transaction register',
        screen: 'report_vat',
        metric: company.vatEnabled ? 'Enabled' : 'Optional',
      },
      {
        id: 'excise',
        category: 'Taxation & Statutory',
        title: 'Excise Duty (Central Excise / CENVAT)',
        description: 'Duty payable, CENVAT credit balances & voucher register',
        screen: 'report_excise',
        metric: company.exciseEnabled ? 'Enabled' : 'Optional',
      },
      {
        id: 'service_tax',
        category: 'Taxation & Statutory',
        title: 'Service Tax (ST / SBC / KKC)',
        description: 'Service tax collected, input credit, net payable & register',
        screen: 'report_service_tax',
        metric: company.serviceTaxEnabled ? 'Enabled' : 'Optional',
      },
      {
        id: 'payreg',
        category: 'Payroll & Budgeting',
        title: 'Payroll Salary Register',
        description: 'Monthly employee attendance, gross earnings, PF/ESI, and net pay',
        screen: 'report_payroll',
        metric: `${dataset.payrollRecords.length} runs`,
      },
      {
        id: 'cost',
        category: 'Payroll & Budgeting',
        title: 'Cost Centre Summary',
        description: 'Department and cost unit debit/credit allocation totals',
        screen: 'report_cost_centre',
        metric: `${dataset.costCentres.length} centres`,
      },
      {
        id: 'budget',
        category: 'Payroll & Budgeting',
        title: 'Budget Variance Report',
        description: 'Budgeted targets vs actual period spend and variance',
        screen: 'report_budget',
        metric: `${dataset.budgets.length} budgets`,
      },
    ],
    [
      bs.totalAssets,
      bs.totalLiabilities,
      cashFlow.netFlowPaise,
      dataset.budgets.length,
      dataset.costCentres.length,
      dataset.ledgers.length,
      dataset.payrollRecords.length,
      dataset.tdsSections.length,
      dataset.vouchers.length,
      fmt,
      grpSummary.length,
      gst.netTotalPayable,
      pnl.netProfit,
      ratios.creditorsTotal,
      ratios.currentRatio,
      ratios.debtorsTotal,
      ratios.workingCapitalPaise,
      stockRows.length,
      totalStockVal,
      trialRows.length,
    ]
  );

  const hubCategories: ReportCatalogItem['category'][] = [
    'Financial Statements',
    'Books & Ledgers',
    'Inventory & Valuation',
    'Receivables & Payables',
    'Taxation & Statutory',
    'Payroll & Budgeting',
  ];

  const categoryIcon = (cat: ReportCatalogItem['category']) => {
    switch (cat) {
      case 'Financial Statements':
        return Scale;
      case 'Books & Ledgers':
        return BookOpen;
      case 'Inventory & Valuation':
        return Boxes;
      case 'Receivables & Payables':
        return Wallet;
      case 'Taxation & Statutory':
        return Receipt;
      case 'Payroll & Budgeting':
        return Users;
    }
  };

  return (
    <div className="h-full flex flex-col bg-[var(--sa-bg)] text-[var(--sa-text)] print-surface">
      {/* Classic Compact Report Action Header */}
      <div className="px-4 py-2.5 bg-[var(--sa-surface)] border-b border-[var(--sa-border)] flex flex-wrap items-center justify-between gap-2.5 shrink-0 no-print">
        <div className="min-w-0 flex flex-wrap items-center gap-3">
          <h1 className="font-display text-[17px] font-bold text-[var(--sa-text)] truncate">
            {title}
          </h1>
          <button
            type="button"
            onClick={onOpenPeriodModal}
            className="sa-btn font-mono tabular-nums"
            title="Change Reporting Period"
          >
            <Calendar className="w-4 h-4 text-[var(--sa-accent-text)]" />
            <span>
              {formatDateDisplay(fromDate)} – {formatDateDisplay(toDate)}
            </span>
          </button>
          {comparePeriod && supportsComparison && (
            <span className="text-[13px] font-mono text-[var(--sa-muted)] whitespace-nowrap">
              vs {formatDateDisplay(prevFromDate)} – {formatDateDisplay(prevToDate)}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {supportsDetailsToggle && (
            <button
              type="button"
              onClick={() => setDetailed((d) => !d)}
              className="sa-btn"
            >
              <Layers className="w-4 h-4" />
              <span>{detailed ? 'Detailed' : 'Condensed'}</span>
            </button>
          )}

          {supportsComparison && (
            <button
              type="button"
              onClick={() => setComparePeriod((v) => !v)}
              className={comparePeriod ? 'sa-btn-primary' : 'sa-btn'}
              title="Compare against prior year period"
            >
              <GitCompareArrows className="w-4 h-4" />
              <span>Compare Period</span>
            </button>
          )}

          {supportsColumns && (
            <div className="relative" ref={colMenuRef}>
              <button
                type="button"
                onClick={() => setShowColMenu((v) => !v)}
                className="sa-btn"
              >
                <Columns3 className="w-4 h-4" />
                <span>Columns</span>
              </button>
              {showColMenu && (
                <div className="absolute right-0 mt-1 w-60 rounded-[3px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] shadow-md p-3 z-30 space-y-2">
                  <div className="text-xs font-bold uppercase tracking-wide text-[var(--sa-muted)] pb-1.5 border-b border-[var(--sa-border)]">
                    Visible Columns
                  </div>
                  {(screen === 'report_trial_balance' || screen === 'report_group_summary') && (
                    <>
                      <label className="flex items-center gap-2.5 text-sm py-0.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={cols.group}
                          onChange={(e) => setCols((c) => ({ ...c, group: e.target.checked }))}
                          className="w-4 h-4 accent-[var(--sa-navy)]"
                        />
                        <span>Under Group / Nature</span>
                      </label>
                      <label className="flex items-center gap-2.5 text-sm py-0.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={cols.opening}
                          onChange={(e) => setCols((c) => ({ ...c, opening: e.target.checked }))}
                          className="w-4 h-4 accent-[var(--sa-navy)]"
                        />
                        <span>Opening Balance</span>
                      </label>
                      <label className="flex items-center gap-2.5 text-sm py-0.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={cols.periodTurnover}
                          onChange={(e) => setCols((c) => ({ ...c, periodTurnover: e.target.checked }))}
                          className="w-4 h-4 accent-[var(--sa-navy)]"
                        />
                        <span>Debit &amp; Credit Turnover</span>
                      </label>
                    </>
                  )}
                  {(screen === 'report_stock_summary' || screen === 'report_stock_ledger') && (
                    <>
                      <label className="flex items-center gap-2.5 text-sm py-0.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={cols.hsn}
                          onChange={(e) => setCols((c) => ({ ...c, hsn: e.target.checked }))}
                          className="w-4 h-4 accent-[var(--sa-navy)]"
                        />
                        <span>HSN / SAC Code</span>
                      </label>
                      <label className="flex items-center gap-2.5 text-sm py-0.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={cols.avgRate}
                          onChange={(e) => setCols((c) => ({ ...c, avgRate: e.target.checked }))}
                          className="w-4 h-4 accent-[var(--sa-navy)]"
                        />
                        <span>Average Rate</span>
                      </label>
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          {screen !== 'reports_hub' && (
            <>
              <button type="button" onClick={() => handleExport('excel')} className="sa-btn">
                <FileSpreadsheet className="w-4 h-4" />
                <span>Excel</span>
              </button>
              <button type="button" onClick={() => handleExport('csv')} className="sa-btn">
                <Download className="w-4 h-4" />
                <span>CSV</span>
              </button>
              <button type="button" onClick={triggerPrint} className="sa-btn">
                <Printer className="w-4 h-4" />
                <span>Print</span>
              </button>
            </>
          )}

          {screen !== 'reports_hub' && onNavigateReport && (
            <button
              type="button"
              onClick={() => onNavigateReport('reports_hub')}
              className="sa-btn"
            >
              <BarChart3 className="w-4 h-4" />
              <span>All Reports</span>
            </button>
          )}
        </div>
      </div>

      {/* Print Header */}
      <div className="print-only p-3 border-b-2 border-slate-900 mb-3">
        <div className="text-base font-bold uppercase text-slate-900">{company.name}</div>
        <div className="text-xs font-bold text-teal-800">{title}</div>
        <div className="text-[11px] text-slate-700">
          For Period: {formatDateDisplay(fromDate)} to {formatDateDisplay(toDate)}
          {company.gstin ? ` · GSTIN: ${company.gstin}` : ''}
        </div>
      </div>

      <div className="flex-1 overflow-auto p-4">
        {/* REPORTS HUB DIRECTORY */}
        {screen === 'reports_hub' && (
          <div className="w-full space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-[14px] text-[var(--sa-muted)]">
                Financial statements, statutory returns, inventory valuation, and analytical reports.
              </p>
              <div className="relative w-full sm:w-80">
                <Search className="w-4 h-4 text-[var(--sa-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  data-sa-search="true"
                  className="sa-input w-full pl-8"
                  placeholder="Search reports..."
                  value={hubQuery}
                  onChange={(e) => setHubQuery(e.target.value)}
                />
              </div>
            </div>

            {hubCategories.map((cat) => {
              const items = hubCatalog.filter(
                (i) =>
                  i.category === cat &&
                  (!hubQuery.trim() ||
                    i.title.toLowerCase().includes(hubQuery.toLowerCase()) ||
                    i.description.toLowerCase().includes(hubQuery.toLowerCase()))
              );
              if (items.length === 0) return null;
              const CatIcon = categoryIcon(cat);
              return (
                <section key={cat} className="sa-card overflow-hidden">
                  <div className="sa-section-head">
                    <span className="flex items-center gap-2">
                      <CatIcon className="w-4 h-4 text-[var(--sa-accent-text)]" />
                      <span>{cat}</span>
                    </span>
                    <span className="text-xs font-mono text-[var(--sa-muted)]">{items.length} reports</span>
                  </div>
                  <div className="divide-y divide-[var(--sa-border)]">
                    {items.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => onNavigateReport?.(item.screen, item.opts)}
                        className="w-full px-4 py-2.5 text-left hover:bg-[var(--sa-select-bg)] flex items-center justify-between gap-4 cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-[14.5px] text-[var(--sa-text)]">{item.title}</div>
                          <div className="text-[13px] text-[var(--sa-muted)] truncate">{item.description}</div>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          {item.metric && (
                            <span className="font-mono tabular-nums text-[13.5px] font-bold text-[var(--sa-accent-text)]">
                              {item.metric}
                            </span>
                          )}
                          <ChevronRight className="w-4 h-4 text-[var(--sa-muted)]" />
                        </div>
                      </button>
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
        )}

        {/* BALANCE SHEET */}
        {screen === 'report_balance_sheet' && (
          <div className="w-full sa-card overflow-hidden">
            <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-[var(--sa-border)] text-[14px]">
              {/* Liabilities */}
              <div className="flex flex-col">
                <div className="bg-[var(--sa-surface-alt)] px-4 py-2.5 font-bold border-b-2 border-[var(--sa-border-strong)] grid grid-cols-[1fr_auto] gap-3 items-center">
                  <span>Liabilities &amp; Equity</span>
                  <div className="flex items-center gap-4 text-right">
                    <span className="w-32">Current ({sym})</span>
                    {comparePeriod && <span className="w-32 text-[var(--sa-muted)]">Prior ({sym})</span>}
                    {comparePeriod && <span className="w-20 text-[var(--sa-muted)]">Var</span>}
                  </div>
                </div>
                <div className="flex-1 p-3 space-y-1.5">
                  {[
                    { key: 'capital', label: 'Capital Account', grp: bs.capital, prev: prevBs?.capital },
                    { key: 'loans', label: 'Loans (Liability)', grp: bs.loans, prev: prevBs?.loans },
                    { key: 'cl', label: 'Current Liabilities', grp: bs.currentLiabilities, prev: prevBs?.currentLiabilities },
                    { key: 'branches', label: 'Branch / Divisions', grp: bs.branches, prev: prevBs?.branches },
                  ].map(({ key, label, grp, prev }) => {
                    const isCollapsed = collapsedSections.has(`bs_${key}`);
                    const prevRowsMap = new Map((prev?.rows || []).map((r) => [r.ledger.id, -r.closingSignedDr]));
                    return (
                      <div key={key} className="space-y-0.5">
                        <button
                          type="button"
                          onClick={() => toggleSection(`bs_${key}`)}
                          className="w-full grid grid-cols-[1fr_auto] gap-3 items-center font-semibold text-[var(--sa-text)] py-1.5 border-b border-[var(--sa-border)] hover:bg-[var(--sa-surface-hover)] px-1.5 rounded-[2px] cursor-pointer text-left"
                        >
                          <span className="flex items-center gap-2">
                            {isCollapsed ? <ChevronRight className="w-4 h-4 text-[var(--sa-muted)]" /> : <ChevronDown className="w-4 h-4 text-[var(--sa-muted)]" />}
                            <span>{label}</span>
                          </span>
                          <span className="flex items-center gap-4 text-right font-mono tabular-nums">
                            <span className="w-32">{fmt(grp.total, true)}</span>
                            {comparePeriod && <span className="w-32 text-[var(--sa-muted)]">{fmt(prev?.total ?? 0, true)}</span>}
                            {comparePeriod && <span className="w-20 text-xs text-[var(--sa-muted)]">{formatVariancePct(grp.total, prev?.total ?? 0)}</span>}
                          </span>
                        </button>
                        {detailed &&
                          !isCollapsed &&
                          grp.rows
                            .filter((r) => r.closingSignedDr !== 0 || (comparePeriod && (prevRowsMap.get(r.ledger.id) ?? 0) !== 0))
                            .map((r) => {
                              const currVal = -r.closingSignedDr;
                              const prevVal = prevRowsMap.get(r.ledger.id) ?? 0;
                              return (
                                <div
                                  key={r.ledger.id}
                                  onClick={() => onOpenLedger(r.ledger.id)}
                                  className="grid grid-cols-[1fr_auto] gap-3 items-center pl-7 pr-1.5 py-1 text-[13.5px] cursor-pointer hover:bg-[var(--sa-select-bg)] rounded-[2px]"
                                >
                                  <span className="text-[var(--sa-text-secondary)] truncate">{r.ledger.name}</span>
                                  <span className="flex items-center gap-4 text-right font-mono tabular-nums">
                                    <span className="w-32">{fmt(currVal, true)}</span>
                                    {comparePeriod && <span className="w-32 text-[var(--sa-muted)]">{fmt(prevVal, true)}</span>}
                                    {comparePeriod && <span className="w-20 text-xs text-[var(--sa-muted)]">{formatVariancePct(currVal, prevVal)}</span>}
                                  </span>
                                </div>
                              );
                            })}
                      </div>
                    );
                  })}

                  <div className="grid grid-cols-[1fr_auto] gap-3 items-center font-semibold py-2 px-1.5 border-b border-[var(--sa-border)] text-[var(--sa-accent-text)]">
                    <span>Profit &amp; Loss A/c ({bs.netProfitPaise >= 0 ? 'Net Profit' : 'Net Loss'})</span>
                    <span className="flex items-center gap-4 text-right font-mono tabular-nums">
                      <span className="w-32">{fmt(bs.netProfitPaise, true)}</span>
                      {comparePeriod && <span className="w-32 text-[var(--sa-muted)]">{fmt(prevBs?.netProfitPaise ?? 0, true)}</span>}
                      {comparePeriod && <span className="w-20 text-xs text-[var(--sa-muted)]">{formatVariancePct(bs.netProfitPaise, prevBs?.netProfitPaise ?? 0)}</span>}
                    </span>
                  </div>

                  {bs.openingDiffPaise < 0 && (
                    <div className="grid grid-cols-[1fr_auto] gap-3 items-center font-semibold py-1.5 px-1.5 text-[var(--sa-danger)]">
                      <span>Difference in Opening Balances</span>
                      <span className="font-mono tabular-nums">{fmt(Math.abs(bs.openingDiffPaise), true)}</span>
                    </div>
                  )}
                </div>

                <div className="bg-[var(--sa-surface-alt)] px-4 py-2.5 font-bold text-[15px] border-t-2 border-[var(--sa-border-strong)] grid grid-cols-[1fr_auto] gap-3 items-center">
                  <span>Total Liabilities</span>
                  <span className="flex items-center gap-4 text-right font-mono tabular-nums">
                    <span className="w-32">{fmt(Math.max(bs.totalLiabilities, bs.totalAssets), true)}</span>
                    {comparePeriod && (
                      <span className="w-32 text-[var(--sa-muted)]">
                        {fmt(Math.max(prevBs?.totalLiabilities ?? 0, prevBs?.totalAssets ?? 0), true)}
                      </span>
                    )}
                    {comparePeriod && (
                      <span className="w-20 text-xs">
                        {formatVariancePct(
                          Math.max(bs.totalLiabilities, bs.totalAssets),
                          Math.max(prevBs?.totalLiabilities ?? 0, prevBs?.totalAssets ?? 0)
                        )}
                      </span>
                    )}
                  </span>
                </div>
              </div>

              {/* Assets */}
              <div className="flex flex-col">
                <div className="bg-[var(--sa-surface-alt)] px-4 py-2.5 font-bold border-b-2 border-[var(--sa-border-strong)] grid grid-cols-[1fr_auto] gap-3 items-center">
                  <span>Assets</span>
                  <div className="flex items-center gap-4 text-right">
                    <span className="w-32">Current ({sym})</span>
                    {comparePeriod && <span className="w-32 text-[var(--sa-muted)]">Prior ({sym})</span>}
                    {comparePeriod && <span className="w-20 text-[var(--sa-muted)]">Var</span>}
                  </div>
                </div>
                <div className="flex-1 p-3 space-y-1.5">
                  {[
                    { key: 'fa', label: 'Fixed Assets', grp: bs.fixedAssets, prev: prevBs?.fixedAssets },
                    { key: 'inv', label: 'Investments', grp: bs.investments, prev: prevBs?.investments },
                    { key: 'ca', label: 'Current Assets', grp: bs.currentAssets, prev: prevBs?.currentAssets },
                  ].map(({ key, label, grp, prev }) => {
                    const isCollapsed = collapsedSections.has(`bs_${key}`);
                    const prevRowsMap = new Map((prev?.rows || []).map((r) => [r.ledger.id, r.closingSignedDr]));
                    return (
                      <div key={key} className="space-y-0.5">
                        <button
                          type="button"
                          onClick={() => toggleSection(`bs_${key}`)}
                          className="w-full grid grid-cols-[1fr_auto] gap-3 items-center font-semibold text-[var(--sa-text)] py-1.5 border-b border-[var(--sa-border)] hover:bg-[var(--sa-surface-hover)] px-1.5 rounded-[2px] cursor-pointer text-left"
                        >
                          <span className="flex items-center gap-2">
                            {isCollapsed ? <ChevronRight className="w-4 h-4 text-[var(--sa-muted)]" /> : <ChevronDown className="w-4 h-4 text-[var(--sa-muted)]" />}
                            <span>{label}</span>
                          </span>
                          <span className="flex items-center gap-4 text-right font-mono tabular-nums">
                            <span className="w-32">{fmt(grp.total, true)}</span>
                            {comparePeriod && <span className="w-32 text-[var(--sa-muted)]">{fmt(prev?.total ?? 0, true)}</span>}
                            {comparePeriod && <span className="w-20 text-xs text-[var(--sa-muted)]">{formatVariancePct(grp.total, prev?.total ?? 0)}</span>}
                          </span>
                        </button>
                        {detailed &&
                          !isCollapsed &&
                          grp.rows
                            .filter((r) => r.closingSignedDr !== 0 || (comparePeriod && (prevRowsMap.get(r.ledger.id) ?? 0) !== 0))
                            .map((r) => {
                              const currVal = r.closingSignedDr;
                              const prevVal = prevRowsMap.get(r.ledger.id) ?? 0;
                              return (
                                <div
                                  key={r.ledger.id}
                                  onClick={() => onOpenLedger(r.ledger.id)}
                                  className="grid grid-cols-[1fr_auto] gap-3 items-center pl-7 pr-1.5 py-1 text-[13.5px] cursor-pointer hover:bg-[var(--sa-select-bg)] rounded-[2px]"
                                >
                                  <span className="text-[var(--sa-text-secondary)] truncate">{r.ledger.name}</span>
                                  <span className="flex items-center gap-4 text-right font-mono tabular-nums">
                                    <span className="w-32">{fmt(currVal, true)}</span>
                                    {comparePeriod && <span className="w-32 text-[var(--sa-muted)]">{fmt(prevVal, true)}</span>}
                                    {comparePeriod && <span className="w-20 text-xs text-[var(--sa-muted)]">{formatVariancePct(currVal, prevVal)}</span>}
                                  </span>
                                </div>
                              );
                            })}
                      </div>
                    );
                  })}

                  <div className="grid grid-cols-[1fr_auto] gap-3 items-center font-semibold py-2 px-1.5 border-b border-[var(--sa-border)] text-[var(--sa-accent-text)]">
                    <span>Closing Stock (Inventory)</span>
                    <span className="flex items-center gap-4 text-right font-mono tabular-nums">
                      <span className="w-32">{fmt(bs.closingStockPaise, true)}</span>
                      {comparePeriod && <span className="w-32 text-[var(--sa-muted)]">{fmt(prevBs?.closingStockPaise ?? 0, true)}</span>}
                      {comparePeriod && <span className="w-20 text-xs text-[var(--sa-muted)]">{formatVariancePct(bs.closingStockPaise, prevBs?.closingStockPaise ?? 0)}</span>}
                    </span>
                  </div>

                  {bs.openingDiffPaise > 0 && (
                    <div className="grid grid-cols-[1fr_auto] gap-3 items-center font-semibold py-1.5 px-1.5 text-[var(--sa-danger)]">
                      <span>Difference in Opening Balances</span>
                      <span className="font-mono tabular-nums">{fmt(bs.openingDiffPaise, true)}</span>
                    </div>
                  )}
                </div>

                <div className="bg-[var(--sa-surface-alt)] px-4 py-2.5 font-bold text-[15px] border-t-2 border-[var(--sa-border-strong)] grid grid-cols-[1fr_auto] gap-3 items-center">
                  <span>Total Assets</span>
                  <span className="flex items-center gap-4 text-right font-mono tabular-nums">
                    <span className="w-32">{fmt(Math.max(bs.totalLiabilities, bs.totalAssets), true)}</span>
                    {comparePeriod && (
                      <span className="w-32 text-[var(--sa-muted)]">
                        {fmt(Math.max(prevBs?.totalLiabilities ?? 0, prevBs?.totalAssets ?? 0), true)}
                      </span>
                    )}
                    {comparePeriod && (
                      <span className="w-20 text-xs">
                        {formatVariancePct(
                          Math.max(bs.totalLiabilities, bs.totalAssets),
                          Math.max(prevBs?.totalLiabilities ?? 0, prevBs?.totalAssets ?? 0)
                        )}
                      </span>
                    )}
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* PROFIT & LOSS STATEMENT */}
        {screen === 'report_pnl' && (
          <div className="w-full sa-card overflow-hidden">
            <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-[var(--sa-border)] text-[14px]">
              {/* Debit Side */}
              <div className="flex flex-col">
                <div className="bg-[var(--sa-surface-alt)] px-4 py-2.5 font-bold border-b-2 border-[var(--sa-border-strong)] grid grid-cols-[1fr_auto] gap-3 items-center">
                  <span>Expenses &amp; Opening Stock (Dr)</span>
                  <div className="flex items-center gap-4 text-right">
                    <span className="w-32">Current ({sym})</span>
                    {comparePeriod && <span className="w-32 text-[var(--sa-muted)]">Prior ({sym})</span>}
                    {comparePeriod && <span className="w-20 text-[var(--sa-muted)]">Var</span>}
                  </div>
                </div>
                <div className="flex-1 p-3 space-y-1.5">
                  <div className="grid grid-cols-[1fr_auto] gap-3 items-center font-semibold py-1.5 px-1.5 border-b border-[var(--sa-border)]">
                    <span>Opening Stock</span>
                    <span className="flex items-center gap-4 text-right font-mono tabular-nums">
                      <span className="w-32">{fmt(pnl.openingStockPaise, true)}</span>
                      {comparePeriod && <span className="w-32 text-[var(--sa-muted)]">{fmt(prevPnl?.openingStockPaise ?? 0, true)}</span>}
                      {comparePeriod && <span className="w-20 text-xs text-[var(--sa-muted)]">{formatVariancePct(pnl.openingStockPaise, prevPnl?.openingStockPaise ?? 0)}</span>}
                    </span>
                  </div>

                  {[
                    { key: 'pur', label: 'Purchase Accounts', rows: pnl.purchases, total: pnl.purchaseTotal, prevRows: prevPnl?.purchases, prevTotal: prevPnl?.purchaseTotal ?? 0 },
                    { key: 'dexp', label: 'Direct Expenses', rows: pnl.directExpenses, total: pnl.directExpTotal, prevRows: prevPnl?.directExpenses, prevTotal: prevPnl?.directExpTotal ?? 0 },
                  ].map(({ key, label, rows, total, prevRows, prevTotal }) => {
                    const collapsed = collapsedSections.has(`pnl_${key}`);
                    const prevMap = new Map((prevRows || []).map((r) => [r.ledger.id, r.periodDebit - r.periodCredit]));
                    return (
                      <div key={key} className="space-y-0.5">
                        <button
                          type="button"
                          onClick={() => toggleSection(`pnl_${key}`)}
                          className="w-full grid grid-cols-[1fr_auto] gap-3 items-center font-semibold py-1.5 px-1.5 border-b border-[var(--sa-border)] hover:bg-[var(--sa-surface-hover)] rounded-[2px] cursor-pointer text-left"
                        >
                          <span className="flex items-center gap-2">
                            {collapsed ? <ChevronRight className="w-4 h-4 text-[var(--sa-muted)]" /> : <ChevronDown className="w-4 h-4 text-[var(--sa-muted)]" />}
                            <span>{label}</span>
                          </span>
                          <span className="flex items-center gap-4 text-right font-mono tabular-nums">
                            <span className="w-32">{fmt(total, true)}</span>
                            {comparePeriod && <span className="w-32 text-[var(--sa-muted)]">{fmt(prevTotal, true)}</span>}
                            {comparePeriod && <span className="w-20 text-xs text-[var(--sa-muted)]">{formatVariancePct(total, prevTotal)}</span>}
                          </span>
                        </button>
                        {detailed &&
                          !collapsed &&
                          rows
                            .filter((r) => r.periodDebit !== 0 || r.periodCredit !== 0)
                            .map((r) => {
                              const currVal = r.periodDebit - r.periodCredit;
                              const prevVal = prevMap.get(r.ledger.id) ?? 0;
                              return (
                                <div
                                  key={r.ledger.id}
                                  onClick={() => onOpenLedger(r.ledger.id)}
                                  className="grid grid-cols-[1fr_auto] gap-3 items-center pl-7 pr-1.5 py-1 text-[13.5px] cursor-pointer hover:bg-[var(--sa-select-bg)] rounded-[2px]"
                                >
                                  <span className="text-[var(--sa-text-secondary)] truncate">{r.ledger.name}</span>
                                  <span className="flex items-center gap-4 text-right font-mono tabular-nums">
                                    <span className="w-32">{fmt(currVal, true)}</span>
                                    {comparePeriod && <span className="w-32 text-[var(--sa-muted)]">{fmt(prevVal, true)}</span>}
                                    {comparePeriod && <span className="w-20 text-xs text-[var(--sa-muted)]">{formatVariancePct(currVal, prevVal)}</span>}
                                  </span>
                                </div>
                              );
                            })}
                      </div>
                    );
                  })}

                  <div className="grid grid-cols-[1fr_auto] gap-3 items-center font-semibold py-2 px-2.5 bg-[var(--sa-surface-alt)] border border-[var(--sa-border)] rounded-[2px]">
                    <span>Gross Profit c/o</span>
                    <span className="flex items-center gap-4 text-right font-mono tabular-nums">
                      <span className="w-32">{fmt(Math.max(0, pnl.grossProfit), true)}</span>
                      {comparePeriod && <span className="w-32 text-[var(--sa-muted)]">{fmt(Math.max(0, prevPnl?.grossProfit ?? 0), true)}</span>}
                      {comparePeriod && <span className="w-20 text-xs text-[var(--sa-muted)]">{formatVariancePct(Math.max(0, pnl.grossProfit), Math.max(0, prevPnl?.grossProfit ?? 0))}</span>}
                    </span>
                  </div>

                  {(() => {
                    const collapsed = collapsedSections.has('pnl_iexp');
                    const prevMap = new Map((prevPnl?.indirectExpenses || []).map((r) => [r.ledger.id, r.periodDebit - r.periodCredit]));
                    return (
                      <div className="space-y-0.5 pt-1">
                        <button
                          type="button"
                          onClick={() => toggleSection('pnl_iexp')}
                          className="w-full grid grid-cols-[1fr_auto] gap-3 items-center font-semibold py-1.5 px-1.5 border-b border-[var(--sa-border)] hover:bg-[var(--sa-surface-hover)] rounded-[2px] cursor-pointer text-left"
                        >
                          <span className="flex items-center gap-2">
                            {collapsed ? <ChevronRight className="w-4 h-4 text-[var(--sa-muted)]" /> : <ChevronDown className="w-4 h-4 text-[var(--sa-muted)]" />}
                            <span>Indirect Expenses</span>
                          </span>
                          <span className="flex items-center gap-4 text-right font-mono tabular-nums">
                            <span className="w-32">{fmt(pnl.indirectExpTotal, true)}</span>
                            {comparePeriod && <span className="w-32 text-[var(--sa-muted)]">{fmt(prevPnl?.indirectExpTotal ?? 0, true)}</span>}
                            {comparePeriod && <span className="w-20 text-xs text-[var(--sa-muted)]">{formatVariancePct(pnl.indirectExpTotal, prevPnl?.indirectExpTotal ?? 0)}</span>}
                          </span>
                        </button>
                        {detailed &&
                          !collapsed &&
                          pnl.indirectExpenses
                            .filter((r) => r.periodDebit !== 0 || r.periodCredit !== 0)
                            .map((r) => {
                              const currVal = r.periodDebit - r.periodCredit;
                              const prevVal = prevMap.get(r.ledger.id) ?? 0;
                              return (
                                <div
                                  key={r.ledger.id}
                                  onClick={() => onOpenLedger(r.ledger.id)}
                                  className="grid grid-cols-[1fr_auto] gap-3 items-center pl-7 pr-1.5 py-1 text-[13.5px] cursor-pointer hover:bg-[var(--sa-select-bg)] rounded-[2px]"
                                >
                                  <span className="text-[var(--sa-text-secondary)] truncate">{r.ledger.name}</span>
                                  <span className="flex items-center gap-4 text-right font-mono tabular-nums">
                                    <span className="w-32">{fmt(currVal, true)}</span>
                                    {comparePeriod && <span className="w-32 text-[var(--sa-muted)]">{fmt(prevVal, true)}</span>}
                                    {comparePeriod && <span className="w-20 text-xs text-[var(--sa-muted)]">{formatVariancePct(currVal, prevVal)}</span>}
                                  </span>
                                </div>
                              );
                            })}
                      </div>
                    );
                  })()}

                  {pnl.netProfit >= 0 && (
                    <div className="grid grid-cols-[1fr_auto] gap-3 items-center font-bold text-[15px] py-2 px-3 bg-[var(--sa-accent-soft)] border border-[var(--sa-accent)] text-[var(--sa-accent-text)] rounded-[2px] mt-2">
                      <span>Net Profit</span>
                      <span className="flex items-center gap-4 text-right font-mono tabular-nums">
                        <span className="w-32">{fmt(pnl.netProfit, true)}</span>
                        {comparePeriod && <span className="w-32 text-[var(--sa-muted)]">{fmt(prevPnl?.netProfit ?? 0, true)}</span>}
                        {comparePeriod && <span className="w-20 text-xs">{formatVariancePct(pnl.netProfit, prevPnl?.netProfit ?? 0)}</span>}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Credit Side */}
              <div className="flex flex-col">
                <div className="bg-[var(--sa-surface-alt)] px-4 py-2.5 font-bold border-b-2 border-[var(--sa-border-strong)] grid grid-cols-[1fr_auto] gap-3 items-center">
                  <span>Income &amp; Closing Stock (Cr)</span>
                  <div className="flex items-center gap-4 text-right">
                    <span className="w-32">Current ({sym})</span>
                    {comparePeriod && <span className="w-32 text-[var(--sa-muted)]">Prior ({sym})</span>}
                    {comparePeriod && <span className="w-20 text-[var(--sa-muted)]">Var</span>}
                  </div>
                </div>
                <div className="flex-1 p-3 space-y-1.5">
                  {(() => {
                    const collapsed = collapsedSections.has('pnl_sales');
                    const prevMap = new Map((prevPnl?.sales || []).map((r) => [r.ledger.id, r.periodCredit - r.periodDebit]));
                    return (
                      <div className="space-y-0.5">
                        <button
                          type="button"
                          onClick={() => toggleSection('pnl_sales')}
                          className="w-full grid grid-cols-[1fr_auto] gap-3 items-center font-semibold py-1.5 px-1.5 border-b border-[var(--sa-border)] hover:bg-[var(--sa-surface-hover)] rounded-[2px] cursor-pointer text-left"
                        >
                          <span className="flex items-center gap-2">
                            {collapsed ? <ChevronRight className="w-4 h-4 text-[var(--sa-muted)]" /> : <ChevronDown className="w-4 h-4 text-[var(--sa-muted)]" />}
                            <span>Sales Accounts</span>
                          </span>
                          <span className="flex items-center gap-4 text-right font-mono tabular-nums">
                            <span className="w-32">{fmt(pnl.salesTotal, true)}</span>
                            {comparePeriod && <span className="w-32 text-[var(--sa-muted)]">{fmt(prevPnl?.salesTotal ?? 0, true)}</span>}
                            {comparePeriod && <span className="w-20 text-xs text-[var(--sa-muted)]">{formatVariancePct(pnl.salesTotal, prevPnl?.salesTotal ?? 0)}</span>}
                          </span>
                        </button>
                        {detailed &&
                          !collapsed &&
                          pnl.sales
                            .filter((r) => r.periodDebit !== 0 || r.periodCredit !== 0)
                            .map((r) => {
                              const currVal = r.periodCredit - r.periodDebit;
                              const prevVal = prevMap.get(r.ledger.id) ?? 0;
                              return (
                                <div
                                  key={r.ledger.id}
                                  onClick={() => onOpenLedger(r.ledger.id)}
                                  className="grid grid-cols-[1fr_auto] gap-3 items-center pl-7 pr-1.5 py-1 text-[13.5px] cursor-pointer hover:bg-[var(--sa-select-bg)] rounded-[2px]"
                                >
                                  <span className="text-[var(--sa-text-secondary)] truncate">{r.ledger.name}</span>
                                  <span className="flex items-center gap-4 text-right font-mono tabular-nums">
                                    <span className="w-32">{fmt(currVal, true)}</span>
                                    {comparePeriod && <span className="w-32 text-[var(--sa-muted)]">{fmt(prevVal, true)}</span>}
                                    {comparePeriod && <span className="w-20 text-xs text-[var(--sa-muted)]">{formatVariancePct(currVal, prevVal)}</span>}
                                  </span>
                                </div>
                              );
                            })}
                      </div>
                    );
                  })()}

                  <div className="grid grid-cols-[1fr_auto] gap-3 items-center font-semibold py-1.5 px-1.5 border-b border-[var(--sa-border)]">
                    <span>Direct Incomes</span>
                    <span className="flex items-center gap-4 text-right font-mono tabular-nums">
                      <span className="w-32">{fmt(pnl.directIncTotal, true)}</span>
                      {comparePeriod && <span className="w-32 text-[var(--sa-muted)]">{fmt(prevPnl?.directIncTotal ?? 0, true)}</span>}
                      {comparePeriod && <span className="w-20 text-xs text-[var(--sa-muted)]">{formatVariancePct(pnl.directIncTotal, prevPnl?.directIncTotal ?? 0)}</span>}
                    </span>
                  </div>

                  <div className="grid grid-cols-[1fr_auto] gap-3 items-center font-semibold py-1.5 px-1.5 border-b border-[var(--sa-border)]">
                    <span>Closing Stock</span>
                    <span className="flex items-center gap-4 text-right font-mono tabular-nums">
                      <span className="w-32">{fmt(pnl.closingStockPaise, true)}</span>
                      {comparePeriod && <span className="w-32 text-[var(--sa-muted)]">{fmt(prevPnl?.closingStockPaise ?? 0, true)}</span>}
                      {comparePeriod && <span className="w-20 text-xs text-[var(--sa-muted)]">{formatVariancePct(pnl.closingStockPaise, prevPnl?.closingStockPaise ?? 0)}</span>}
                    </span>
                  </div>

                  {pnl.grossProfit < 0 && (
                    <div className="grid grid-cols-[1fr_auto] gap-3 items-center font-semibold py-2 px-2.5 bg-red-500/10 text-[var(--sa-danger)] rounded-[2px]">
                      <span>Gross Loss c/o</span>
                      <span className="font-mono tabular-nums">{fmt(Math.abs(pnl.grossProfit), true)}</span>
                    </div>
                  )}

                  <div className="grid grid-cols-[1fr_auto] gap-3 items-center font-semibold py-2 px-2.5 bg-[var(--sa-surface-alt)] border border-[var(--sa-border)] rounded-[2px]">
                    <span>Gross Profit b/f</span>
                    <span className="flex items-center gap-4 text-right font-mono tabular-nums">
                      <span className="w-32">{fmt(Math.max(0, pnl.grossProfit), true)}</span>
                      {comparePeriod && <span className="w-32 text-[var(--sa-muted)]">{fmt(Math.max(0, prevPnl?.grossProfit ?? 0), true)}</span>}
                      {comparePeriod && <span className="w-20 text-xs text-[var(--sa-muted)]">{formatVariancePct(Math.max(0, pnl.grossProfit), Math.max(0, prevPnl?.grossProfit ?? 0))}</span>}
                    </span>
                  </div>

                  {(() => {
                    const collapsed = collapsedSections.has('pnl_iinc');
                    const prevMap = new Map((prevPnl?.indirectIncomes || []).map((r) => [r.ledger.id, r.periodCredit - r.periodDebit]));
                    return (
                      <div className="space-y-0.5 pt-1">
                        <button
                          type="button"
                          onClick={() => toggleSection('pnl_iinc')}
                          className="w-full grid grid-cols-[1fr_auto] gap-3 items-center font-semibold py-1.5 px-1.5 border-b border-[var(--sa-border)] hover:bg-[var(--sa-surface-hover)] rounded-[2px] cursor-pointer text-left"
                        >
                          <span className="flex items-center gap-2">
                            {collapsed ? <ChevronRight className="w-4 h-4 text-[var(--sa-muted)]" /> : <ChevronDown className="w-4 h-4 text-[var(--sa-muted)]" />}
                            <span>Indirect Incomes</span>
                          </span>
                          <span className="flex items-center gap-4 text-right font-mono tabular-nums">
                            <span className="w-32">{fmt(pnl.indirectIncTotal, true)}</span>
                            {comparePeriod && <span className="w-32 text-[var(--sa-muted)]">{fmt(prevPnl?.indirectIncTotal ?? 0, true)}</span>}
                            {comparePeriod && <span className="w-20 text-xs text-[var(--sa-muted)]">{formatVariancePct(pnl.indirectIncTotal, prevPnl?.indirectIncTotal ?? 0)}</span>}
                          </span>
                        </button>
                        {detailed &&
                          !collapsed &&
                          pnl.indirectIncomes
                            .filter((r) => r.periodDebit !== 0 || r.periodCredit !== 0)
                            .map((r) => {
                              const currVal = r.periodCredit - r.periodDebit;
                              const prevVal = prevMap.get(r.ledger.id) ?? 0;
                              return (
                                <div
                                  key={r.ledger.id}
                                  onClick={() => onOpenLedger(r.ledger.id)}
                                  className="grid grid-cols-[1fr_auto] gap-3 items-center pl-7 pr-1.5 py-1 text-[13.5px] cursor-pointer hover:bg-[var(--sa-select-bg)] rounded-[2px]"
                                >
                                  <span className="text-[var(--sa-text-secondary)] truncate">{r.ledger.name}</span>
                                  <span className="flex items-center gap-4 text-right font-mono tabular-nums">
                                    <span className="w-32">{fmt(currVal, true)}</span>
                                    {comparePeriod && <span className="w-32 text-[var(--sa-muted)]">{fmt(prevVal, true)}</span>}
                                    {comparePeriod && <span className="w-20 text-xs text-[var(--sa-muted)]">{formatVariancePct(currVal, prevVal)}</span>}
                                  </span>
                                </div>
                              );
                            })}
                      </div>
                    );
                  })()}

                  {pnl.netProfit < 0 && (
                    <div className="grid grid-cols-[1fr_auto] gap-3 items-center font-bold text-[15px] py-2 px-3 bg-red-500/10 text-[var(--sa-danger)] rounded-[2px] mt-2">
                      <span>Net Loss</span>
                      <span className="font-mono tabular-nums">{fmt(Math.abs(pnl.netProfit), true)}</span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TRIAL BALANCE & GROUP SUMMARY */}
        {(screen === 'report_trial_balance' || screen === 'report_group_summary') && (
          <div className="w-full space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 no-print">
              <div className="relative w-full sm:w-80">
                <Search className="w-4 h-4 text-[var(--sa-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  data-sa-search="true"
                  className="sa-input w-full pl-8"
                  placeholder="Filter ledger or group..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              <div className="text-[13px] text-[var(--sa-muted)]">
                Click any header to sort · Click or right-click a ledger to inspect statement
              </div>
            </div>

            <div className="sa-card overflow-x-auto">
              <table className="w-full border-collapse text-[14px]">
                <thead>
                  <tr className="bg-[var(--sa-surface-alt)] border-b-2 border-[var(--sa-border-strong)] text-[var(--sa-text-secondary)]">
                    <SortableTh label="Particulars" sortKey="name" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} />
                    {cols.group && (
                      <SortableTh label="Under Group" sortKey="under" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} />
                    )}
                    {cols.opening && (
                      <SortableTh label="Opening Balance" sortKey="opening" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} align="right" />
                    )}
                    {cols.periodTurnover && (
                      <SortableTh label="Debit Txns" sortKey="debit" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} align="right" />
                    )}
                    {cols.periodTurnover && (
                      <SortableTh label="Credit Txns" sortKey="credit" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} align="right" />
                    )}
                    <SortableTh label="Closing Dr" sortKey="closingDr" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} align="right" />
                    <SortableTh label="Closing Cr" sortKey="closingCr" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} align="right" />
                    {comparePeriod && <th className="px-3 py-2 text-right font-bold">Prior Closing</th>}
                    {comparePeriod && <th className="px-3 py-2 text-right font-bold">Variance</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--sa-border)]">
                  {displayedTrialOrGroup.map((r, idx) => {
                    const id = 'ledger' in r ? r.ledger.id : r.group.id;
                    const label = 'ledger' in r ? r.ledger.name : r.group.name;
                    const under = 'ledger' in r ? r.groupName : r.group.nature;
                    const clDr = r.closingSignedDr > 0 ? r.closingSignedDr : 0;
                    const clCr = r.closingSignedDr < 0 ? -r.closingSignedDr : 0;
                    const prevClosing = 'ledger' in r ? (prevTrialMap.get(r.ledger.id) ?? 0) : (prevGrpMap.get(r.group.id) ?? 0);
                    const isSel = idx === selIdx;
                    return (
                      <tr
                        key={id}
                        onClick={() => {
                          setSelIdx(idx);
                          if ('ledger' in r) onOpenLedger(r.ledger.id);
                        }}
                        onContextMenu={(e) => {
                          if (!('ledger' in r)) return;
                          e.preventDefault();
                          setSelIdx(idx);
                          setContextMenu({
                            x: e.clientX,
                            y: e.clientY,
                            items: [
                              {
                                id: 'stmt',
                                label: `Open "${r.ledger.name}" Statement`,
                                shortcut: 'Enter',
                                onSelect: () => onOpenLedger(r.ledger.id),
                              },
                              {
                                id: 'grp',
                                label: `Filter Group: ${r.groupName}`,
                                onSelect: () => setSearch(r.groupName),
                              },
                            ],
                          });
                        }}
                        className={`${
                          isSel ? 'sa-row-selected' : 'hover:bg-[var(--sa-surface-hover)]'
                        } ${'ledger' in r ? 'cursor-pointer' : ''}`}
                      >
                        <td className="px-3 py-2 font-medium text-[var(--sa-text)]">{label}</td>
                        {cols.group && <td className="px-3 py-2 text-[var(--sa-muted)]">{under}</td>}
                        {cols.opening && (
                          <td className="px-3 py-2 text-right font-mono tabular-nums">
                            {formatDrCr(r.openingSignedDr, { symbol: sym })}
                          </td>
                        )}
                        {cols.periodTurnover && (
                          <td className="px-3 py-2 text-right font-mono tabular-nums">{fmt(r.periodDebit)}</td>
                        )}
                        {cols.periodTurnover && (
                          <td className="px-3 py-2 text-right font-mono tabular-nums">{fmt(r.periodCredit)}</td>
                        )}
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-[var(--sa-accent-text)]">
                          {fmt(clDr)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-[var(--sa-danger)]">
                          {fmt(clCr)}
                        </td>
                        {comparePeriod && (
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-[var(--sa-muted)]">
                            {formatDrCr(prevClosing, { symbol: sym, showZero: true })}
                          </td>
                        )}
                        {comparePeriod && (
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-[var(--sa-muted)]">
                            {formatVariancePct(r.closingSignedDr, prevClosing)}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="bg-[var(--sa-surface-alt)] border-t-2 border-[var(--sa-border-strong)] font-bold font-mono tabular-nums text-[15px]">
                    <td
                      colSpan={1 + (cols.group ? 1 : 0) + (cols.opening ? 1 : 0)}
                      className="px-3 py-2.5 text-right font-sans text-[var(--sa-text)]"
                    >
                      Grand Total
                    </td>
                    {cols.periodTurnover && (
                      <td className="px-3 py-2.5 text-right">
                        {fmt(trialRows.reduce((s, r) => s + r.periodDebit, 0), true)}
                      </td>
                    )}
                    {cols.periodTurnover && (
                      <td className="px-3 py-2.5 text-right">
                        {fmt(trialRows.reduce((s, r) => s + r.periodCredit, 0), true)}
                      </td>
                    )}
                    <td className="px-3 py-2.5 text-right text-[var(--sa-accent-text)]">
                      {fmt(
                        trialRows.filter((r) => r.closingSignedDr > 0).reduce((s, r) => s + r.closingSignedDr, 0),
                        true
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right text-[var(--sa-danger)]">
                      {fmt(
                        trialRows.filter((r) => r.closingSignedDr < 0).reduce((s, r) => s + -r.closingSignedDr, 0),
                        true
                      )}
                    </td>
                    {comparePeriod && <td colSpan={2} className="px-3 py-2.5" />}
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        )}

        {/* LEDGER ACCOUNT / CASH BOOK / BANK BOOK */}
        {(screen === 'report_ledger' || screen === 'report_cash_bank') &&
          (() => {
            const candidates =
              screen === 'report_cash_bank'
                ? dataset.ledgers.filter((l) =>
                    isGroupDescendant(
                      l.underGroupId,
                      cashBankTab === 'bank' ? 'grp_bank' : 'grp_cash',
                      dataset.groups
                    )
                  )
                : dataset.ledgers;
            const activeId = candidates.some((c) => c.id === selectedLedgerId)
              ? selectedLedgerId
              : candidates[0]?.id || '';
            const stmt = computeLedgerMovements(activeId, dataset, fromDate, toDate);
            const activeLdg = dataset.ledgers.find((l) => l.id === activeId);
            const movementsFiltered = stmt.movements.filter((m) => {
              if (!search.trim()) return true;
              const q = search.toLowerCase();
              return (
                m.particulars.toLowerCase().includes(q) ||
                m.voucherNo.toLowerCase().includes(q) ||
                m.voucherType.toLowerCase().includes(q) ||
                (m.narration || '').toLowerCase().includes(q)
              );
            });

            return (
              <div className="w-full space-y-3">
                <div className="sa-card p-3 flex flex-wrap items-center justify-between gap-3 no-print">
                  <div className="flex flex-wrap items-center gap-2.5">
                    {screen === 'report_cash_bank' && (
                      <div className="inline-flex items-center border border-[var(--sa-border-strong)] rounded-[3px] bg-[var(--sa-surface-alt)] p-0.5">
                        <button
                          type="button"
                          onClick={() => setCashBankTab('cash')}
                          className={`px-3 py-1 rounded-[2px] text-[13.5px] font-semibold cursor-pointer whitespace-nowrap ${
                            cashBankTab === 'cash'
                              ? 'bg-[var(--sa-navy)] text-white'
                              : 'text-[var(--sa-muted)] hover:text-[var(--sa-text)]'
                          }`}
                        >
                          Cash Book
                        </button>
                        <button
                          type="button"
                          onClick={() => setCashBankTab('bank')}
                          className={`px-3 py-1 rounded-[2px] text-[13.5px] font-semibold cursor-pointer whitespace-nowrap ${
                            cashBankTab === 'bank'
                              ? 'bg-[var(--sa-navy)] text-white'
                              : 'text-[var(--sa-muted)] hover:text-[var(--sa-text)]'
                          }`}
                        >
                          Bank Book
                        </button>
                      </div>
                    )}
                    <label className="text-[13.5px] font-semibold text-[var(--sa-text-secondary)]">
                      Account:
                    </label>
                    <select
                      className="sa-input w-72 sm:w-80 font-medium"
                      value={activeId}
                      onChange={(e) => setSelectedLedgerId(e.target.value)}
                    >
                      {candidates.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.name} ({l.underGroupName})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {activeLdg?.gstin && (
                      <span className="text-[13px] font-mono text-[var(--sa-accent-text)]">
                        GSTIN: {activeLdg.gstin}
                      </span>
                    )}
                    {screen === 'report_ledger' && activeLdg && (() => {
                      const cf = loadCashflowSettings(company.id);
                      const msg = buildLedgerShareMessage({
                        company,
                        ledgerName: activeLdg.name,
                        fromDate,
                        toDate,
                        openingText: fmt(Math.abs(stmt.openingSignedDr), true) + (stmt.openingSignedDr >= 0 ? ' Dr' : ' Cr'),
                        debitText: fmt(stmt.totalDr, true),
                        creditText: fmt(stmt.totalCr, true),
                        closingText: fmt(Math.abs(stmt.closingSignedDr), true) + (stmt.closingSignedDr >= 0 ? ' Dr' : ' Cr'),
                      });
                      return (
                        <div className="inline-flex items-center gap-1">
                          <a
                            href={buildWhatsAppUrl(activeLdg.mobile, msg, cf.countryCode)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="sa-btn py-1 px-2 text-[12px] text-emerald-700 dark:text-emerald-400"
                            title="Share Statement on WhatsApp"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                            <span>WhatsApp</span>
                          </a>
                          <a
                            href={buildMailtoUrl(activeLdg.email, `Account Statement — ${company.name}`, msg)}
                            className="sa-btn py-1 px-2 text-[12px]"
                            title="Email Statement Summary"
                          >
                            <Mail className="w-3.5 h-3.5" />
                            <span>Email</span>
                          </a>
                          <button
                            type="button"
                            onClick={() => void navigator.clipboard?.writeText(msg)}
                            className="sa-btn py-1 px-2 text-[12px]"
                            title="Copy Statement Summary"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })()}
                    <div className="relative w-52">
                      <Search className="w-3.5 h-3.5 text-[var(--sa-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        data-sa-search="true"
                        className="sa-input w-full pl-8"
                        placeholder="Filter transactions..."
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                      />
                    </div>
                  </div>
                </div>

                <div className="sa-card overflow-x-auto">
                  <table className="w-full border-collapse text-[14px]">
                    <thead>
                      <tr className="bg-[var(--sa-surface-alt)] border-b-2 border-[var(--sa-border-strong)] text-[var(--sa-text-secondary)]">
                        <th className="px-3 py-2 text-left w-32 font-bold">Date</th>
                        <th className="px-3 py-2 text-left font-bold">Particulars</th>
                        <th className="px-3 py-2 text-left w-32 font-bold">Type</th>
                        <th className="px-3 py-2 text-left w-32 font-bold">Voucher No.</th>
                        <th className="px-3 py-2 text-right w-36 font-bold">Debit</th>
                        <th className="px-3 py-2 text-right w-36 font-bold">Credit</th>
                        <th className="px-3 py-2 text-right w-40 font-bold">Running Balance</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--sa-border)]">
                      <tr className="bg-[var(--sa-surface-alt)]/70 font-semibold">
                        <td className="px-3 py-2 font-mono">{formatDateDisplay(fromDate)}</td>
                        <td colSpan={3} className="px-3 py-2">
                          Opening Balance
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          {stmt.openingSignedDr > 0 ? fmt(stmt.openingSignedDr, true) : ''}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          {stmt.openingSignedDr < 0 ? fmt(-stmt.openingSignedDr, true) : ''}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          {formatDrCr(stmt.openingSignedDr, { symbol: sym, showZero: true })}
                        </td>
                      </tr>
                      {movementsFiltered.map((m, i) => (
                        <tr
                          key={`${m.voucherId}_${i}`}
                          onClick={() => setSelIdx(i)}
                          onDoubleClick={() => {
                            const v = dataset.vouchers.find((x) => x.id === m.voucherId);
                            if (v) onOpenVoucher(v);
                          }}
                          onContextMenu={(e) => {
                            const v = dataset.vouchers.find((x) => x.id === m.voucherId);
                            if (!v) return;
                            e.preventDefault();
                            setSelIdx(i);
                            setContextMenu({
                              x: e.clientX,
                              y: e.clientY,
                              items: [
                                {
                                  id: 'open',
                                  label: `Open ${v.voucherType} #${v.voucherNo}`,
                                  shortcut: 'Enter',
                                  onSelect: () => onOpenVoucher(v),
                                },
                              ],
                            });
                          }}
                          className={`cursor-pointer ${
                            i === selIdx ? 'sa-row-selected' : 'hover:bg-[var(--sa-surface-hover)]'
                          }`}
                          title="Double-click or right-click to open voucher"
                        >
                          <td className="px-3 py-2 font-mono tabular-nums">{formatDateDisplay(m.date)}</td>
                          <td className="px-3 py-2">
                            <div className="font-medium text-[var(--sa-text)]">{m.particulars}</div>
                            {detailed && m.narration && (
                              <div className="text-xs text-[var(--sa-muted)] mt-0.5">{m.narration}</div>
                            )}
                          </td>
                          <td className="px-3 py-2 text-[var(--sa-text-secondary)]">{m.voucherType}</td>
                          <td className="px-3 py-2 font-mono">{m.voucherNo}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-[var(--sa-accent-text)]">
                            {fmt(m.debitPaise)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-[var(--sa-danger)]">
                            {fmt(m.creditPaise)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold">
                            {formatDrCr(m.runningSignedDr, { symbol: sym, showZero: true })}
                          </td>
                        </tr>
                      ))}
                      {movementsFiltered.length === 0 && (
                        <tr>
                          <td colSpan={7} className="px-4 py-10 text-center text-[var(--sa-muted)]">
                            No transactions match the current filter during this period.
                          </td>
                        </tr>
                      )}
                    </tbody>
                    <tfoot>
                      <tr className="bg-[var(--sa-surface-alt)] border-t-2 border-[var(--sa-border-strong)] font-bold font-mono tabular-nums text-[15px]">
                        <td colSpan={4} className="px-3 py-2.5 text-right font-sans">
                          Current Total / Closing Balance
                        </td>
                        <td className="px-3 py-2.5 text-right text-[var(--sa-accent-text)]">
                          {fmt(stmt.totalDr, true)}
                        </td>
                        <td className="px-3 py-2.5 text-right text-[var(--sa-danger)]">
                          {fmt(stmt.totalCr, true)}
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          {formatDrCr(stmt.closingSignedDr, { symbol: sym, showZero: true })}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            );
          })()}

        {/* STOCK SUMMARY / STOCK LEDGER */}
        {(screen === 'report_stock_summary' || screen === 'report_stock_ledger') && (
          <div className="w-full space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 no-print">
              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                <div className="relative w-full sm:w-72">
                  <Search className="w-4 h-4 text-[var(--sa-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    data-sa-search="true"
                    className="sa-input w-full pl-8"
                    placeholder="Filter item name or HSN..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </div>
                <select
                  aria-label="Filter by Godown"
                  value={selectedGodownId}
                  onChange={(e) => setSelectedGodownId(e.target.value)}
                  className="sa-input font-semibold cursor-pointer"
                >
                  <option value="ALL">All Godowns</option>
                  {godownSummary.map((g) => (
                    <option key={g.godownId} value={g.godownId}>
                      {g.godownName} ({g.itemCount} items · {Number(g.totalQty.toFixed(2))} qty)
                    </option>
                  ))}
                </select>
              </div>
              <div className="text-[13px] text-[var(--sa-muted)]">
                {selectedGodownId !== 'ALL' && (
                  <span className="font-semibold text-[var(--sa-accent-text)] mr-2">
                    {godownSummary.find((g) => g.godownId === selectedGodownId)?.godownName}
                  </span>
                )}
                {displayedStock.length} stock item{displayedStock.length === 1 ? '' : 's'}
              </div>
            </div>

            {godownSummary.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 no-print">
                <button
                  type="button"
                  onClick={() => setSelectedGodownId('ALL')}
                  className={`text-left px-3 py-2 rounded-[3px] border transition-colors cursor-pointer ${
                    selectedGodownId === 'ALL'
                      ? 'border-[var(--sa-accent)] bg-[var(--sa-accent-soft)]'
                      : 'border-[var(--sa-border)] bg-[var(--sa-surface)] hover:bg-[var(--sa-surface-hover)]'
                  }`}
                >
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--sa-muted)]">
                    All Godowns
                  </div>
                  <div className="text-[14px] font-mono font-bold text-[var(--sa-text)] mt-0.5 tabular-nums">
                    {fmt(
                      godownSummary.reduce((s, g) => s + g.totalValuePaise, 0),
                      true
                    )}
                  </div>
                  <div className="text-[11.5px] text-[var(--sa-muted)]">
                    {Number(godownSummary.reduce((s, g) => s + g.totalQty, 0).toFixed(2))} total qty
                  </div>
                </button>
                {godownSummary.map((g) => (
                  <button
                    key={g.godownId}
                    type="button"
                    onClick={() => setSelectedGodownId(g.godownId)}
                    className={`text-left px-3 py-2 rounded-[3px] border transition-colors cursor-pointer ${
                      selectedGodownId === g.godownId
                        ? 'border-[var(--sa-accent)] bg-[var(--sa-accent-soft)]'
                        : 'border-[var(--sa-border)] bg-[var(--sa-surface)] hover:bg-[var(--sa-surface-hover)]'
                    }`}
                  >
                    <div className="text-[11.5px] font-bold text-[var(--sa-text)] truncate">
                      {g.godownName}
                    </div>
                    <div className="text-[14px] font-mono font-bold text-[var(--sa-accent-text)] mt-0.5 tabular-nums">
                      {fmt(g.totalValuePaise, true)}
                    </div>
                    <div className="text-[11.5px] text-[var(--sa-muted)]">
                      {g.itemCount} item{g.itemCount === 1 ? '' : 's'} · {Number(g.totalQty.toFixed(2))} qty
                    </div>
                  </button>
                ))}
              </div>
            )}

            <div className="sa-card overflow-x-auto">
              <table className="w-full border-collapse text-[14px]">
                <thead>
                  <tr className="bg-[var(--sa-surface-alt)] border-b-2 border-[var(--sa-border-strong)] text-[var(--sa-text-secondary)]">
                    <SortableTh label="Stock Item" sortKey="name" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} />
                    {cols.hsn && (
                      <SortableTh label="HSN / SAC" sortKey="hsn" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} />
                    )}
                    <SortableTh label="Opening" sortKey="opening" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} align="right" />
                    <SortableTh label="Inward" sortKey="inward" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} align="right" />
                    <SortableTh label="Outward" sortKey="outward" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} align="right" />
                    <SortableTh label="Closing Qty" sortKey="closingQty" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} align="right" />
                    {cols.avgRate && (
                      <SortableTh label="Avg Rate" sortKey="avgRate" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} align="right" />
                    )}
                    <SortableTh label="Closing Value" sortKey="closingValue" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} align="right" />
                    {comparePeriod && <th className="px-3 py-2 text-right font-bold">Prior Value</th>}
                    {comparePeriod && <th className="px-3 py-2 text-right font-bold">Var</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--sa-border)]">
                  {displayedStock.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="p-10 text-center text-[var(--sa-muted)]">
                        No stock items match your filter.
                      </td>
                    </tr>
                  ) : (
                    displayedStock.map((s) => {
                      const prevVal = prevStockMap.get(s.item.id) ?? 0;
                      return (
                        <tr
                          key={s.item.id}
                          className={
                            s.isNegative
                              ? 'bg-red-500/10'
                              : s.isLowStock
                              ? 'bg-amber-500/10'
                              : 'hover:bg-[var(--sa-surface-hover)]'
                          }
                        >
                          <td className="px-3 py-2 font-medium text-[var(--sa-text)]">
                            <div>
                              <span>{s.item.name}</span>
                              {s.isNegative && (
                                <span className="ml-2 text-xs font-semibold text-[var(--sa-danger)]">
                                  Negative
                                </span>
                              )}
                              {!s.isNegative && s.isLowStock && (
                                <span className="ml-2 text-xs font-semibold text-[var(--sa-warning)]">
                                  Low stock
                                </span>
                              )}
                            </div>
                            {selectedGodownId === 'ALL' && godownSummary.length > 0 && (() => {
                              const splits = godownSummary
                                .map((g) => {
                                  const match = g.items.find((it) => it.item.id === s.item.id);
                                  return match && match.closingQty !== 0
                                    ? `${g.godownName}: ${Number(match.closingQty.toFixed(2))}`
                                    : null;
                                })
                                .filter(Boolean);
                              return splits.length > 0 ? (
                                <div className="text-[11px] font-normal text-[var(--sa-muted)] mt-0.5">
                                  {splits.join(' · ')}
                                </div>
                              ) : null;
                            })()}
                          </td>
                          {cols.hsn && (
                            <td className="px-3 py-2 font-mono text-[var(--sa-muted)]">
                              {s.item.hsnCode || '—'}
                            </td>
                          )}
                          <td className="px-3 py-2 text-right font-mono tabular-nums">
                            {s.openingQty} {s.item.unitSymbol}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-[var(--sa-accent-text)]">
                            {s.inwardQty}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-[var(--sa-danger)]">
                            {s.outwardQty}
                          </td>
                          <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums">
                            {s.closingQty} {s.item.unitSymbol}
                          </td>
                          {cols.avgRate && (
                            <td className="px-3 py-2 text-right font-mono tabular-nums">
                              {fmt(s.closingRatePaise, true)}
                            </td>
                          )}
                          <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums">
                            {fmt(s.closingValuePaise, true)}
                          </td>
                          {comparePeriod && (
                            <td className="px-3 py-2 text-right font-mono tabular-nums text-[var(--sa-muted)]">
                              {fmt(prevVal, true)}
                            </td>
                          )}
                          {comparePeriod && (
                            <td className="px-3 py-2 text-right font-mono tabular-nums text-[var(--sa-muted)]">
                              {formatVariancePct(s.closingValuePaise, prevVal)}
                            </td>
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>
                <tfoot>
                  <tr className="bg-[var(--sa-surface-alt)] border-t-2 border-[var(--sa-border-strong)] font-bold font-mono tabular-nums text-[15px]">
                    <td
                      colSpan={5 + (cols.hsn ? 1 : 0) + (cols.avgRate ? 1 : 0)}
                      className="px-3 py-2.5 text-right font-sans"
                    >
                      Total Closing Stock Value
                    </td>
                    <td className="px-3 py-2.5 text-right">{fmt(totalStockVal, true)}</td>
                    {comparePeriod && (
                      <td className="px-3 py-2.5 text-right text-[var(--sa-muted)]">
                        {fmt(
                          (prevStockRows || []).reduce((s, r) => s + r.closingValuePaise, 0),
                          true
                        )}
                      </td>
                    )}
                    {comparePeriod && <td />}
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        )}

        {/* OUTSTANDING RECEIVABLES / PAYABLES / AGEING */}
        {(screen === 'report_outstanding' || screen === 'report_ageing') && (
          <div className="w-full space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2.5 no-print">
              <div className="inline-flex items-center border border-[var(--sa-border-strong)] rounded-[3px] bg-[var(--sa-surface-alt)] p-0.5">
                <button
                  type="button"
                  onClick={() => setOsTab('receivables')}
                  className={`px-3.5 py-1.5 rounded-[2px] text-[13.5px] font-semibold cursor-pointer whitespace-nowrap ${
                    osTab === 'receivables'
                      ? 'bg-[var(--sa-navy)] text-white'
                      : 'text-[var(--sa-muted)] hover:text-[var(--sa-text)]'
                  }`}
                >
                  Receivables (Debtors)
                </button>
                <button
                  type="button"
                  onClick={() => setOsTab('payables')}
                  className={`px-3.5 py-1.5 rounded-[2px] text-[13.5px] font-semibold cursor-pointer whitespace-nowrap ${
                    osTab === 'payables'
                      ? 'bg-[var(--sa-navy)] text-white'
                      : 'text-[var(--sa-muted)] hover:text-[var(--sa-text)]'
                  }`}
                >
                  Payables (Creditors)
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onNavigateReport?.('party_cashflow')}
                  className="sa-btn-primary text-[12.5px]"
                >
                  Reminders &amp; Interest
                </button>
                <div className="relative w-full sm:w-64">
                  <Search className="w-4 h-4 text-[var(--sa-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    data-sa-search="true"
                    className="sa-input w-full pl-8"
                    placeholder="Filter party or bill ref..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-[14px] font-mono tabular-nums">
              {(['0-30', '31-60', '61-90', '90+'] as const).map((b) => (
                <div key={b} className="sa-card px-3.5 py-2.5 flex items-center justify-between gap-2">
                  <span className="font-sans font-semibold text-[var(--sa-text-secondary)]">
                    {b} Days
                  </span>
                  <span className="text-[var(--sa-accent-text)] font-bold">
                    {fmt(
                      outstandings.filter((o) => o.bucket === b).reduce((s, o) => s + o.pendingPaise, 0),
                      true
                    )}
                  </span>
                </div>
              ))}
            </div>

            <div className="sa-card overflow-x-auto">
              <table className="w-full border-collapse text-[14px]">
                <thead>
                  <tr className="bg-[var(--sa-surface-alt)] border-b-2 border-[var(--sa-border-strong)] text-[var(--sa-text-secondary)]">
                    <SortableTh label="Date" sortKey="date" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} />
                    <SortableTh label="Bill Ref" sortKey="billRef" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} />
                    <SortableTh label="Party Name" sortKey="party" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} />
                    <SortableTh label="Bill Amount" sortKey="total" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} align="right" />
                    <SortableTh label="Pending Amount" sortKey="pending" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} align="right" />
                    <SortableTh label="Age (Days)" sortKey="ageDays" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} align="right" />
                    <SortableTh label="Bucket" sortKey="bucket" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} align="center" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--sa-border)]">
                  {displayedOutstandings.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-10 text-center text-[var(--sa-muted)]">
                        No pending {osTab} as of {formatDateDisplay(toDate)}.
                      </td>
                    </tr>
                  ) : (
                    displayedOutstandings.map((o, i) => (
                      <tr
                        key={`${o.partyLedgerId}_${i}`}
                        onClick={() => setSelIdx(i)}
                        onDoubleClick={() => onOpenLedger(o.partyLedgerId)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          setSelIdx(i);
                          setContextMenu({
                            x: e.clientX,
                            y: e.clientY,
                            items: [
                              {
                                id: 'open',
                                label: `Open "${o.partyLedgerName}" Ledger`,
                                onSelect: () => onOpenLedger(o.partyLedgerId),
                              },
                            ],
                          });
                        }}
                        className={`cursor-pointer ${
                          i === selIdx ? 'sa-row-selected' : 'hover:bg-[var(--sa-surface-hover)]'
                        }`}
                      >
                        <td className="px-3 py-2 font-mono">
                          {o.date === '2020-01-01' ? 'Opening' : formatDateDisplay(o.date)}
                        </td>
                        <td className="px-3 py-2 font-mono">{o.billRef}</td>
                        <td className="px-3 py-2 font-medium text-[var(--sa-text)]">{o.partyLedgerName}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          {fmt(o.totalPaise, true)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums">
                          {fmt(o.pendingPaise, true)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">{o.ageDays}</td>
                        <td className="px-3 py-2 text-center font-mono text-[var(--sa-muted)]">{o.bucket}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* GST REPORTS */}
        {screen === 'report_gst' && (
          <div className="w-full space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 no-print">
              <div className="inline-flex flex-wrap items-center border border-[var(--sa-border-strong)] rounded-[3px] bg-[var(--sa-surface-alt)] p-0.5">
                {(
                  [
                    ['gstr3b', 'GSTR-3B Summary'],
                    ['gstr1', 'GSTR-1 Sales Register'],
                    ['hsn', 'HSN Summary'],
                    ['itc', 'Input Tax Credit (ITC)'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setGstTab(id)}
                    className={`px-3.5 py-1.5 rounded-[2px] text-[13.5px] font-semibold cursor-pointer whitespace-nowrap ${
                      gstTab === id
                        ? 'bg-[var(--sa-navy)] text-white'
                        : 'text-[var(--sa-muted)] hover:text-[var(--sa-text)]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onNavigateReport?.('report_gstr2b')}
                  className="sa-btn text-[12.5px]"
                >
                  GSTR-2A/2B Recon
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateReport?.('einvoice_eway')}
                  className="sa-btn-primary text-[12.5px]"
                >
                  E-Invoice / E-Way / UPI QR
                </button>
              </div>
            </div>

            {gstTab === 'gstr3b' && (
              <div className="w-full sa-card overflow-x-auto">
                <table className="w-full border-collapse text-[14px]">
                  <thead>
                    <tr className="bg-[var(--sa-surface-alt)] border-b-2 border-[var(--sa-border-strong)] text-[var(--sa-text-secondary)]">
                      <th className="px-3 py-2.5 text-left font-bold">Nature of Supplies</th>
                      <th className="px-3 py-2.5 text-right font-bold">Taxable Value</th>
                      <th className="px-3 py-2.5 text-right font-bold">CGST</th>
                      <th className="px-3 py-2.5 text-right font-bold">SGST</th>
                      <th className="px-3 py-2.5 text-right font-bold">IGST</th>
                      <th className="px-3 py-2.5 text-right font-bold">Total Tax</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--sa-border)] font-mono tabular-nums">
                    <tr>
                      <td className="px-3 py-2.5 font-sans font-medium text-[var(--sa-text)]">
                        3.1 Outward Taxable Supplies (Output)
                      </td>
                      <td className="px-3 py-2.5 text-right">{fmt(gst.outputTaxable, true)}</td>
                      <td className="px-3 py-2.5 text-right">{fmt(gst.outputCgst, true)}</td>
                      <td className="px-3 py-2.5 text-right">{fmt(gst.outputSgst, true)}</td>
                      <td className="px-3 py-2.5 text-right">{fmt(gst.outputIgst, true)}</td>
                      <td className="px-3 py-2.5 text-right font-semibold">{fmt(gst.outputTotalTax, true)}</td>
                    </tr>
                    <tr>
                      <td className="px-3 py-2.5 font-sans font-medium text-[var(--sa-text)]">
                        4. Eligible Input Tax Credit (ITC)
                      </td>
                      <td className="px-3 py-2.5 text-right">{fmt(gst.inputTaxable, true)}</td>
                      <td className="px-3 py-2.5 text-right">{fmt(gst.inputCgst, true)}</td>
                      <td className="px-3 py-2.5 text-right">{fmt(gst.inputSgst, true)}</td>
                      <td className="px-3 py-2.5 text-right">{fmt(gst.inputIgst, true)}</td>
                      <td className="px-3 py-2.5 text-right font-semibold text-[var(--sa-accent-text)]">
                        {fmt(gst.inputTotalItc, true)}
                      </td>
                    </tr>
                    <tr className="bg-[var(--sa-surface-alt)] font-bold border-t-2 border-[var(--sa-border-strong)] text-[15px]">
                      <td className="px-3 py-2.5 font-sans">Net GST Liability / (Excess ITC)</td>
                      <td className="px-3 py-2.5 text-right">—</td>
                      <td className="px-3 py-2.5 text-right">{fmt(gst.netPayableCgst, true)}</td>
                      <td className="px-3 py-2.5 text-right">{fmt(gst.netPayableSgst, true)}</td>
                      <td className="px-3 py-2.5 text-right">{fmt(gst.netPayableIgst, true)}</td>
                      <td className="px-3 py-2.5 text-right text-[var(--sa-danger)]">
                        {fmt(gst.netTotalPayable, true)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}

            {gstTab === 'gstr1' && (
              <div className="space-y-2.5">
                <div className="text-[13.5px] font-semibold text-[var(--sa-text-secondary)]">
                  B2B Invoices: {gst.b2bCount} · B2C Invoices: {gst.b2cCount}
                </div>
                <div className="sa-card overflow-x-auto">
                  <table className="w-full border-collapse text-[14px]">
                    <thead>
                      <tr className="bg-[var(--sa-surface-alt)] border-b-2 border-[var(--sa-border-strong)] text-[var(--sa-text-secondary)]">
                        <SortableTh label="Date" sortKey="date" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} />
                        <SortableTh label="Invoice No." sortKey="voucherNo" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} />
                        <SortableTh label="Party" sortKey="party" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} />
                        <SortableTh label="GSTIN" sortKey="gstin" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} />
                        <SortableTh label="Type" sortKey="type" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} align="center" />
                        <SortableTh label="Taxable" sortKey="taxable" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} align="right" />
                        <SortableTh label="CGST + SGST" sortKey="cgstSgst" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} align="right" />
                        <SortableTh label="IGST" sortKey="igst" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} align="right" />
                        <SortableTh label="Invoice Val" sortKey="total" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} align="right" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--sa-border)]">
                      {sortedGstr1.map((v, idx) => (
                        <tr
                          key={v.id}
                          onClick={() => setSelIdx(idx)}
                          onDoubleClick={() => onOpenVoucher(v)}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            setSelIdx(idx);
                            setContextMenu({
                              x: e.clientX,
                              y: e.clientY,
                              items: [
                                {
                                  id: 'open',
                                  label: `Open Invoice #${v.voucherNo}`,
                                  onSelect: () => onOpenVoucher(v),
                                },
                                ...(v.partyLedgerId
                                  ? [
                                      {
                                        id: 'ldg',
                                        label: `Open Party Ledger`,
                                        onSelect: () => onOpenLedger(v.partyLedgerId!),
                                      },
                                    ]
                                  : []),
                              ],
                            });
                          }}
                          className={`cursor-pointer ${
                            idx === selIdx ? 'sa-row-selected' : 'hover:bg-[var(--sa-surface-hover)]'
                          }`}
                        >
                          <td className="px-3 py-2 font-mono">{formatDateDisplay(v.date)}</td>
                          <td className="px-3 py-2 font-mono">{v.voucherNo}</td>
                          <td className="px-3 py-2 font-medium">{v.partyLedgerName || '—'}</td>
                          <td className="px-3 py-2 font-mono text-[var(--sa-muted)]">
                            {v.partyGstin || 'Unregistered'}
                          </td>
                          <td className="px-3 py-2 text-center">{v.partyGstin ? 'B2B' : 'B2C'}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">
                            {fmt(v.taxableTotalPaise || 0, true)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">
                            {fmt((v.cgstTotalPaise || 0) + (v.sgstTotalPaise || 0), true)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">
                            {fmt(v.igstTotalPaise || 0, true)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums">
                            {fmt(v.totalDebitPaise, true)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {gstTab === 'hsn' && (
              <div className="sa-card overflow-x-auto">
                <table className="w-full border-collapse text-[14px]">
                  <thead>
                    <tr className="bg-[var(--sa-surface-alt)] border-b-2 border-[var(--sa-border-strong)] text-[var(--sa-text-secondary)]">
                      <SortableTh label="HSN / SAC" sortKey="hsn" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} />
                      <SortableTh label="GST %" sortKey="rate" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} align="right" />
                      <SortableTh label="Total Qty" sortKey="qty" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} align="right" />
                      <SortableTh label="Taxable Value" sortKey="taxable" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} align="right" />
                      <SortableTh label="CGST" sortKey="cgst" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} align="right" />
                      <SortableTh label="SGST" sortKey="sgst" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} align="right" />
                      <SortableTh label="IGST" sortKey="igst" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} align="right" />
                      <SortableTh label="Total Value" sortKey="total" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} align="right" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--sa-border)]">
                    {sortedHsn.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="p-10 text-center text-[var(--sa-muted)]">
                          No HSN-coded sales lines in this period.
                        </td>
                      </tr>
                    ) : (
                      sortedHsn.map((h) => (
                        <tr key={`${h.hsn}_${h.gstRate}`} className="hover:bg-[var(--sa-surface-hover)]">
                          <td className="px-3 py-2 font-mono font-semibold">{h.hsn}</td>
                          <td className="px-3 py-2 text-right font-mono">{h.gstRate}%</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">{h.qty}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">
                            {fmt(h.taxable, true)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">
                            {fmt(h.cgst, true)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">
                            {fmt(h.sgst, true)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">
                            {fmt(h.igst, true)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums">
                            {fmt(h.total, true)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}

            {gstTab === 'itc' && (
              <div className="sa-card overflow-x-auto">
                <table className="w-full border-collapse text-[14px]">
                  <thead>
                    <tr className="bg-[var(--sa-surface-alt)] border-b-2 border-[var(--sa-border-strong)] text-[var(--sa-text-secondary)]">
                      <SortableTh label="Date" sortKey="date" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} />
                      <SortableTh label="Voucher No." sortKey="voucherNo" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} />
                      <SortableTh label="Supplier" sortKey="party" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} />
                      <th className="px-3 py-2 text-left font-bold">GSTIN</th>
                      <SortableTh label="Taxable" sortKey="taxable" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} align="right" />
                      <SortableTh label="ITC CGST" sortKey="cgst" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} align="right" />
                      <SortableTh label="ITC SGST" sortKey="sgst" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} align="right" />
                      <SortableTh label="ITC IGST" sortKey="igst" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} align="right" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--sa-border)]">
                    {sortedItc.map((v, idx) => (
                      <tr
                        key={v.id}
                        onClick={() => setSelIdx(idx)}
                        onDoubleClick={() => onOpenVoucher(v)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          setSelIdx(idx);
                          setContextMenu({
                            x: e.clientX,
                            y: e.clientY,
                            items: [
                              {
                                id: 'open',
                                label: `Open Purchase #${v.voucherNo}`,
                                onSelect: () => onOpenVoucher(v),
                              },
                              ...(v.partyLedgerId
                                ? [
                                    {
                                      id: 'ldg',
                                      label: 'Open Supplier Ledger',
                                      onSelect: () => onOpenLedger(v.partyLedgerId!),
                                    },
                                  ]
                                : []),
                            ],
                          });
                        }}
                        className={`cursor-pointer ${
                          idx === selIdx ? 'sa-row-selected' : 'hover:bg-[var(--sa-surface-hover)]'
                        }`}
                      >
                        <td className="px-3 py-2 font-mono">{formatDateDisplay(v.date)}</td>
                        <td className="px-3 py-2 font-mono">{v.voucherNo}</td>
                        <td className="px-3 py-2 font-medium">{v.partyLedgerName || '—'}</td>
                        <td className="px-3 py-2 font-mono text-[var(--sa-muted)]">
                          {v.partyGstin || '—'}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          {fmt(v.taxableTotalPaise || 0, true)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          {fmt(v.cgstTotalPaise || 0, true)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          {fmt(v.sgstTotalPaise || 0, true)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          {fmt(v.igstTotalPaise || 0, true)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* RATIO ANALYSIS */}
        {screen === 'report_ratio' && (
          <div className="w-full sa-card overflow-hidden">
            <div className="sa-section-head">
              <span className="flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-[var(--sa-accent-text)]" />
                <span>Principal Financial Ratios</span>
              </span>
            </div>
            <table className="w-full text-[14px] border-collapse">
              <thead>
                <tr className="border-b-2 border-[var(--sa-border-strong)] bg-[var(--sa-surface-alt)] text-[var(--sa-text-secondary)]">
                  <th className="px-4 py-2 text-left font-bold">Ratio / Indicator</th>
                  <th className="px-4 py-2 text-right font-bold">Current Period</th>
                  {comparePeriod && <th className="px-4 py-2 text-right font-bold">Prior Period</th>}
                  {comparePeriod && <th className="px-4 py-2 text-right font-bold">Change</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--sa-border)] font-mono tabular-nums">
                {[
                  {
                    label: 'Working Capital',
                    curr: ratios.workingCapitalPaise,
                    prev: prevRatios?.workingCapitalPaise ?? 0,
                    text: fmt(ratios.workingCapitalPaise, true),
                    prevText: fmt(prevRatios?.workingCapitalPaise ?? 0, true),
                  },
                  {
                    label: 'Cash & Bank Balances',
                    curr: ratios.cashBankTotal,
                    prev: prevRatios?.cashBankTotal ?? 0,
                    text: fmt(ratios.cashBankTotal, true),
                    prevText: fmt(prevRatios?.cashBankTotal ?? 0, true),
                  },
                  {
                    label: 'Sundry Debtors (Receivables)',
                    curr: ratios.debtorsTotal,
                    prev: prevRatios?.debtorsTotal ?? 0,
                    text: fmt(ratios.debtorsTotal, true),
                    prevText: fmt(prevRatios?.debtorsTotal ?? 0, true),
                  },
                  {
                    label: 'Sundry Creditors (Payables)',
                    curr: ratios.creditorsTotal,
                    prev: prevRatios?.creditorsTotal ?? 0,
                    text: fmt(ratios.creditorsTotal, true),
                    prevText: fmt(prevRatios?.creditorsTotal ?? 0, true),
                  },
                  {
                    label: 'Current Ratio',
                    curr: ratios.currentRatio,
                    prev: prevRatios?.currentRatio ?? 0,
                    text: `${ratios.currentRatio.toFixed(2)} : 1`,
                    prevText: `${(prevRatios?.currentRatio ?? 0).toFixed(2)} : 1`,
                  },
                  {
                    label: 'Quick Ratio',
                    curr: ratios.quickRatio,
                    prev: prevRatios?.quickRatio ?? 0,
                    text: `${ratios.quickRatio.toFixed(2)} : 1`,
                    prevText: `${(prevRatios?.quickRatio ?? 0).toFixed(2)} : 1`,
                  },
                  {
                    label: 'Debt / Equity Ratio',
                    curr: ratios.debtEquityRatio,
                    prev: prevRatios?.debtEquityRatio ?? 0,
                    text: `${ratios.debtEquityRatio.toFixed(2)} : 1`,
                    prevText: `${(prevRatios?.debtEquityRatio ?? 0).toFixed(2)} : 1`,
                  },
                  {
                    label: 'Gross Profit Margin',
                    curr: ratios.grossProfitMargin,
                    prev: prevRatios?.grossProfitMargin ?? 0,
                    text: `${ratios.grossProfitMargin.toFixed(2)}%`,
                    prevText: `${(prevRatios?.grossProfitMargin ?? 0).toFixed(2)}%`,
                  },
                  {
                    label: 'Net Profit Margin',
                    curr: ratios.netProfitMargin,
                    prev: prevRatios?.netProfitMargin ?? 0,
                    text: `${ratios.netProfitMargin.toFixed(2)}%`,
                    prevText: `${(prevRatios?.netProfitMargin ?? 0).toFixed(2)}%`,
                  },
                  {
                    label: 'Return on Equity (ROE)',
                    curr: ratios.returnOnEquity,
                    prev: prevRatios?.returnOnEquity ?? 0,
                    text: `${ratios.returnOnEquity.toFixed(2)}%`,
                    prevText: `${(prevRatios?.returnOnEquity ?? 0).toFixed(2)}%`,
                  },
                  {
                    label: 'Inventory Turnover Ratio',
                    curr: ratios.inventoryTurnover,
                    prev: prevRatios?.inventoryTurnover ?? 0,
                    text: `${ratios.inventoryTurnover.toFixed(2)} x`,
                    prevText: `${(prevRatios?.inventoryTurnover ?? 0).toFixed(2)} x`,
                  },
                ].map((row) => (
                  <tr key={row.label} className="hover:bg-[var(--sa-surface-hover)]">
                    <td className="px-4 py-2.5 font-sans font-medium text-[var(--sa-text)]">
                      {row.label}
                    </td>
                    <td className="px-4 py-2.5 text-right font-semibold">{row.text}</td>
                    {comparePeriod && (
                      <td className="px-4 py-2.5 text-right text-[var(--sa-muted)]">{row.prevText}</td>
                    )}
                    {comparePeriod && (
                      <td className="px-4 py-2.5 text-right text-[var(--sa-muted)]">
                        {formatVariancePct(row.curr, row.prev)}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* CASH FLOW / FUNDS FLOW */}
        {(screen === 'report_cash_flow' || screen === 'report_funds_flow') && (
          <div className="w-full space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-[14px] font-mono tabular-nums">
              <div className="sa-card px-4 py-3 flex items-center justify-between">
                <span className="font-sans text-[var(--sa-muted)] font-semibold">Total Inflow</span>
                <span className="text-[17px] font-bold text-[var(--sa-accent-text)]">
                  {fmt(cashFlow.inflowPaise, true)}
                </span>
              </div>
              <div className="sa-card px-4 py-3 flex items-center justify-between">
                <span className="font-sans text-[var(--sa-muted)] font-semibold">Total Outflow</span>
                <span className="text-[17px] font-bold text-[var(--sa-danger)]">
                  {fmt(cashFlow.outflowPaise, true)}
                </span>
              </div>
              <div className="sa-card px-4 py-3 flex items-center justify-between">
                <span className="font-sans text-[var(--sa-muted)] font-semibold">
                  Net {screen === 'report_funds_flow' ? 'Fund' : 'Cash'} Flow
                </span>
                <span className="text-[17px] font-bold text-[var(--sa-text)]">
                  {fmt(cashFlow.netFlowPaise, true)}
                </span>
              </div>
            </div>
            <div className="sa-card overflow-x-auto">
              <table className="w-full border-collapse text-[14px]">
                <thead>
                  <tr className="bg-[var(--sa-surface-alt)] border-b-2 border-[var(--sa-border-strong)] text-[var(--sa-text-secondary)]">
                    <SortableTh label="Date" sortKey="date" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} />
                    <SortableTh label="Voucher Type" sortKey="type" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} />
                    <SortableTh label="Voucher No." sortKey="voucherNo" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} />
                    <SortableTh label="Particulars" sortKey="particulars" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} />
                    <SortableTh label="Inflow (Dr)" sortKey="inflow" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} align="right" />
                    <SortableTh label="Outflow (Cr)" sortKey="outflow" activeSortKey={sortState.key} sortDir={sortState.dir} onSort={toggleSort} align="right" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--sa-border)]">
                  {sortedCashFlow.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-10 text-center text-[var(--sa-muted)]">
                        No cash or bank movement recorded in this period.
                      </td>
                    </tr>
                  ) : (
                    sortedCashFlow.map((r, i) => (
                      <tr key={i} className="hover:bg-[var(--sa-surface-hover)]">
                        <td className="px-3 py-2 font-mono">{formatDateDisplay(r.date)}</td>
                        <td className="px-3 py-2">{r.voucherType}</td>
                        <td className="px-3 py-2 font-mono">{r.voucherNo}</td>
                        <td className="px-3 py-2 font-medium">{r.particulars}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-[var(--sa-accent-text)]">
                          {fmt(r.inflow)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-[var(--sa-danger)]">
                          {fmt(r.outflow)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TDS / TCS REPORT */}
        {screen === 'report_tds' && (
          <div className="w-full space-y-3">
            <div className="flex items-center gap-2 text-[14px] font-bold text-[var(--sa-text-secondary)]">
              <Landmark className="w-4 h-4 text-[var(--sa-accent-text)]" />
              <span>Configured TDS / TCS Sections &amp; Computed Deductions</span>
            </div>
            <div className="sa-card overflow-x-auto">
              <table className="w-full border-collapse text-[14px]">
                <thead>
                  <tr className="bg-[var(--sa-surface-alt)] border-b-2 border-[var(--sa-border-strong)] text-[var(--sa-text-secondary)]">
                    <th className="px-3 py-2 text-left font-bold">Code</th>
                    <th className="px-3 py-2 text-left font-bold">Section Name</th>
                    <th className="px-3 py-2 text-center font-bold">Nature</th>
                    <th className="px-3 py-2 text-right font-bold">Rate %</th>
                    <th className="px-3 py-2 text-right font-bold">Threshold</th>
                    <th className="px-3 py-2 text-right font-bold">Total Deducted</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--sa-border)]">
                  {dataset.tdsSections.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-10 text-center text-[var(--sa-muted)]">
                        No TDS / TCS sections configured yet.
                      </td>
                    </tr>
                  ) : (
                    dataset.tdsSections.map((t) => {
                      const deducted = dataset.vouchers
                        .filter((v) => !v.isCancelled && v.date >= fromDate && v.date <= toDate)
                        .flatMap((v) => v.entries)
                        .filter((e) => e.tdsSectionId === t.id)
                        .reduce((s, e) => s + (e.tdsAmountPaise || 0), 0);
                      return (
                        <tr key={t.id} className="hover:bg-[var(--sa-surface-hover)]">
                          <td className="px-3 py-2 font-mono font-semibold">{t.code}</td>
                          <td className="px-3 py-2">{t.name}</td>
                          <td className="px-3 py-2 text-center">{t.nature}</td>
                          <td className="px-3 py-2 text-right font-mono">{t.ratePercent}%</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">
                            {fmt(t.thresholdPaise, true)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums">
                            {fmt(deducted, true)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* VAT / EXCISE DUTY / SERVICE TAX REPORTS (Auto-calculated just like GST) */}
        {indirectTaxMeta && indirectTaxSummary && (
          <div className="w-full space-y-3.5">
            {/* Unified Summary Strip */}
            <div className="sa-card overflow-hidden">
              <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[var(--sa-border)]">
                <div className="p-3.5">
                  <div className="text-[12.5px] font-semibold text-[var(--sa-muted)]">
                    Output {indirectTaxMeta.label} (Sales)
                  </div>
                  <div className="font-mono text-[18px] font-bold tabular-nums text-[var(--sa-text)] mt-1">
                    {fmt(indirectTaxSummary.outputTax, true)}
                  </div>
                  <div className="text-[12px] font-mono text-[var(--sa-muted)] mt-0.5">
                    Taxable: {fmt(indirectTaxSummary.outputTaxable, true)}
                  </div>
                </div>
                <div className="p-3.5">
                  <div className="text-[12.5px] font-semibold text-[var(--sa-muted)]">
                    Input Credit (Purchases)
                  </div>
                  <div className="font-mono text-[18px] font-bold tabular-nums text-[var(--sa-accent-text)] mt-1">
                    {fmt(indirectTaxSummary.inputCredit, true)}
                  </div>
                  <div className="text-[12px] font-mono text-[var(--sa-muted)] mt-0.5">
                    Taxable: {fmt(indirectTaxSummary.inputTaxable, true)}
                  </div>
                </div>
                <div className="p-3.5">
                  <div className="text-[12.5px] font-semibold text-[var(--sa-muted)]">
                    {indirectTaxSummary.netPayable >= 0 ? `Net ${indirectTaxMeta.label} Payable` : 'Excess Input Credit'}
                  </div>
                  <div
                    className={`font-mono text-[18px] font-bold tabular-nums mt-1 ${
                      indirectTaxSummary.netPayable > 0
                        ? 'text-[var(--sa-warning)]'
                        : 'text-[var(--sa-success)]'
                    }`}
                  >
                    {fmt(Math.abs(indirectTaxSummary.netPayable), true)}
                  </div>
                  <div className="text-[12px] font-mono text-[var(--sa-muted)] mt-0.5">
                    {indirectTaxSummary.salesVouchers.length} sales · {indirectTaxSummary.purchaseVouchers.length} purchases
                  </div>
                </div>
              </div>
            </div>

            {indirectTaxSummary.salesVouchers.length === 0 &&
            indirectTaxSummary.purchaseVouchers.length === 0 &&
            indirectTaxSummary.manualEntries.length === 0 ? (
              <div className="sa-card p-8 text-center space-y-3">
                <div className="text-[15px] font-bold text-[var(--sa-text)]">
                  No {indirectTaxMeta.label} transactions in this period
                </div>
                <p className="text-[13.5px] text-[var(--sa-muted)]">
                  Open any <strong>Purchase</strong> or <strong>Sales</strong> voucher and select{' '}
                  <strong>{indirectTaxMeta.label}</strong> in the <strong>Tax / Supply Type</strong> dropdown — tax is calculated and posted automatically just like GST.
                </p>
                {onNavigateReport && (
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        onNavigateReport('voucher_entry', { voucherType: 'Purchase', voucher: null, forceNewTab: true })
                      }
                      className="sa-btn-primary"
                    >
                      New Purchase Voucher
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onNavigateReport('voucher_entry', { voucherType: 'Sales', voucher: null, forceNewTab: true })
                      }
                      className="sa-btn"
                    >
                      New Sales Voucher
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <>
                <div className="sa-card overflow-x-auto">
                  <div className="sa-section-head">
                    <span>Output {indirectTaxMeta.label} — Sales &amp; Credit Notes</span>
                    <span className="font-mono text-[12.5px] font-normal text-[var(--sa-muted)]">
                      {indirectTaxSummary.salesVouchers.length} voucher(s)
                    </span>
                  </div>
                  <table className="w-full border-collapse text-[14px]">
                    <thead>
                      <tr className="bg-[var(--sa-surface-alt)] border-b-2 border-[var(--sa-border-strong)] text-[var(--sa-text-secondary)]">
                        <th className="px-3 py-2 text-left font-bold">Date</th>
                        <th className="px-3 py-2 text-left font-bold">Type</th>
                        <th className="px-3 py-2 text-left font-bold">Voucher No</th>
                        <th className="px-3 py-2 text-left font-bold">Party</th>
                        <th className="px-3 py-2 text-right font-bold">Taxable Value</th>
                        <th className="px-3 py-2 text-right font-bold">{indirectTaxMeta.label}</th>
                        <th className="px-3 py-2 text-right font-bold">Invoice Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--sa-border)]">
                      {indirectTaxSummary.salesVouchers.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="p-6 text-center text-[var(--sa-muted)]">
                            No {indirectTaxMeta.label} sales vouchers in this period.
                          </td>
                        </tr>
                      ) : (
                        indirectTaxSummary.salesVouchers.map((v) => (
                          <tr
                            key={v.id}
                            onClick={() => onOpenVoucher(v)}
                            className="hover:bg-[var(--sa-select-bg)] cursor-pointer"
                          >
                            <td className="px-3 py-2 font-mono whitespace-nowrap">
                              {formatDateDisplay(v.date, company.dateFormat)}
                            </td>
                            <td className="px-3 py-2">{v.voucherType}</td>
                            <td className="px-3 py-2 font-mono font-semibold">{v.voucherNo}</td>
                            <td className="px-3 py-2">{v.partyLedgerName || '—'}</td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums">
                              {fmt(v.taxableTotalPaise || 0, true)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums">
                              {fmt(indirectTaxSummary.getTaxFromVoucher(v), true)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono font-bold tabular-nums">
                              {fmt(v.totalDebitPaise, true)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                <div className="sa-card overflow-x-auto">
                  <div className="sa-section-head">
                    <span>Input {indirectTaxMeta.label} Credit — Purchases &amp; Debit Notes</span>
                    <span className="font-mono text-[12.5px] font-normal text-[var(--sa-muted)]">
                      {indirectTaxSummary.purchaseVouchers.length} voucher(s)
                    </span>
                  </div>
                  <table className="w-full border-collapse text-[14px]">
                    <thead>
                      <tr className="bg-[var(--sa-surface-alt)] border-b-2 border-[var(--sa-border-strong)] text-[var(--sa-text-secondary)]">
                        <th className="px-3 py-2 text-left font-bold">Date</th>
                        <th className="px-3 py-2 text-left font-bold">Type</th>
                        <th className="px-3 py-2 text-left font-bold">Voucher No</th>
                        <th className="px-3 py-2 text-left font-bold">Supplier</th>
                        <th className="px-3 py-2 text-right font-bold">Taxable Value</th>
                        <th className="px-3 py-2 text-right font-bold">Input {indirectTaxMeta.label}</th>
                        <th className="px-3 py-2 text-right font-bold">Bill Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--sa-border)]">
                      {indirectTaxSummary.purchaseVouchers.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="p-6 text-center text-[var(--sa-muted)]">
                            No {indirectTaxMeta.label} purchase vouchers in this period.
                          </td>
                        </tr>
                      ) : (
                        indirectTaxSummary.purchaseVouchers.map((v) => (
                          <tr
                            key={v.id}
                            onClick={() => onOpenVoucher(v)}
                            className="hover:bg-[var(--sa-select-bg)] cursor-pointer"
                          >
                            <td className="px-3 py-2 font-mono whitespace-nowrap">
                              {formatDateDisplay(v.date, company.dateFormat)}
                            </td>
                            <td className="px-3 py-2">{v.voucherType}</td>
                            <td className="px-3 py-2 font-mono font-semibold">{v.voucherNo}</td>
                            <td className="px-3 py-2">{v.partyLedgerName || '—'}</td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums">
                              {fmt(v.taxableTotalPaise || 0, true)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums text-[var(--sa-accent-text)]">
                              {fmt(indirectTaxSummary.getTaxFromVoucher(v), true)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono font-bold tabular-nums">
                              {fmt(v.totalDebitPaise, true)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                {indirectTaxSummary.manualEntries.length > 0 && (
                  <div className="sa-card overflow-x-auto">
                    <div className="sa-section-head">
                      <span>Adjustments / Payments ({indirectTaxMeta.label})</span>
                    </div>
                    <table className="w-full border-collapse text-[14px]">
                      <thead>
                        <tr className="bg-[var(--sa-surface-alt)] border-b-2 border-[var(--sa-border-strong)] text-[var(--sa-text-secondary)]">
                          <th className="px-3 py-2 text-left font-bold">Date</th>
                          <th className="px-3 py-2 text-left font-bold">Voucher Type</th>
                          <th className="px-3 py-2 text-left font-bold">Voucher No</th>
                          <th className="px-3 py-2 text-left font-bold">Narration</th>
                          <th className="px-3 py-2 text-right font-bold">Debit (Dr)</th>
                          <th className="px-3 py-2 text-right font-bold">Credit (Cr)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--sa-border)]">
                        {indirectTaxSummary.manualEntries.map((row, idx) => (
                          <tr
                            key={`${row.voucher.id}_${idx}`}
                            onClick={() => onOpenVoucher(row.voucher)}
                            className="hover:bg-[var(--sa-select-bg)] cursor-pointer"
                          >
                            <td className="px-3 py-2 font-mono whitespace-nowrap">
                              {formatDateDisplay(row.voucher.date, company.dateFormat)}
                            </td>
                            <td className="px-3 py-2">{row.voucher.voucherType}</td>
                            <td className="px-3 py-2 font-mono font-semibold">{row.voucher.voucherNo}</td>
                            <td className="px-3 py-2">{row.voucher.narration || '—'}</td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums text-[var(--sa-accent-text)]">
                              {row.drPaise > 0 ? fmt(row.drPaise) : '—'}
                            </td>
                            <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums">
                              {row.crPaise > 0 ? fmt(row.crPaise) : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* PAYROLL REPORT */}
        {screen === 'report_payroll' && (
          <div className="w-full sa-card overflow-x-auto">
            <table className="w-full border-collapse text-[14px]">
              <thead>
                <tr className="bg-[var(--sa-surface-alt)] border-b-2 border-[var(--sa-border-strong)] text-[var(--sa-text-secondary)]">
                  <th className="px-3 py-2 text-left font-bold">Month</th>
                  <th className="px-3 py-2 text-left font-bold">Employee</th>
                  <th className="px-3 py-2 text-right font-bold">Present</th>
                  <th className="px-3 py-2 text-right font-bold">Gross</th>
                  <th className="px-3 py-2 text-right font-bold">PF</th>
                  <th className="px-3 py-2 text-right font-bold">ESI</th>
                  <th className="px-3 py-2 text-right font-bold">PT + TDS</th>
                  <th className="px-3 py-2 text-right font-bold">Net Pay</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--sa-border)]">
                {dataset.payrollRecords.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="p-10 text-center text-[var(--sa-muted)]">
                      No payroll records posted yet. Open Payroll from the navigation tree to run salaries.
                    </td>
                  </tr>
                ) : (
                  dataset.payrollRecords.map((p) => (
                    <tr key={p.id} className="hover:bg-[var(--sa-surface-hover)]">
                      <td className="px-3 py-2 font-mono">{p.month}</td>
                      <td className="px-3 py-2 font-medium">{p.employeeName}</td>
                      <td className="px-3 py-2 text-right font-mono">
                        {p.daysPresent}/{p.totalDays}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">
                        {fmt(p.grossPaise, true)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">
                        {fmt(p.pfPaise, true)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">
                        {fmt(p.esiPaise, true)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">
                        {fmt(p.ptPaise + p.tdsPaise, true)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums text-[var(--sa-accent-text)]">
                        {fmt(p.netPayPaise, true)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* COST CENTRE SUMMARY */}
        {screen === 'report_cost_centre' && (
          <div className="w-full sa-card overflow-x-auto">
            <table className="w-full border-collapse text-[14px]">
              <thead>
                <tr className="bg-[var(--sa-surface-alt)] border-b-2 border-[var(--sa-border-strong)] text-[var(--sa-text-secondary)]">
                  <th className="px-3 py-2 text-left font-bold">Cost Centre</th>
                  <th className="px-3 py-2 text-left font-bold">Category</th>
                  <th className="px-3 py-2 text-right font-bold">Total Debit</th>
                  <th className="px-3 py-2 text-right font-bold">Total Credit</th>
                  <th className="px-3 py-2 text-right font-bold">Net Allocation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--sa-border)]">
                {dataset.costCentres.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="p-10 text-center text-[var(--sa-muted)]">
                      No cost centres created yet. Add under Masters &rarr; Cost Centres.
                    </td>
                  </tr>
                ) : (
                  dataset.costCentres.map((cc) => {
                    const lines = dataset.vouchers
                      .filter((v) => !v.isCancelled && v.date >= fromDate && v.date <= toDate)
                      .flatMap((v) => v.entries)
                      .filter((e) => e.costCentreId === cc.id);
                    const dr = lines.filter((e) => e.drCr === 'Dr').reduce((s, e) => s + e.amountPaise, 0);
                    const cr = lines.filter((e) => e.drCr === 'Cr').reduce((s, e) => s + e.amountPaise, 0);
                    return (
                      <tr key={cc.id} className="hover:bg-[var(--sa-surface-hover)]">
                        <td className="px-3 py-2 font-medium">{cc.name}</td>
                        <td className="px-3 py-2 text-[var(--sa-muted)]">{cc.categoryName || 'Primary'}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">{fmt(dr, true)}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">{fmt(cr, true)}</td>
                        <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums">
                          {formatDrCr(dr - cr, { symbol: sym, showZero: true })}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* BUDGET VARIANCE REPORT */}
        {screen === 'report_budget' && (
          <div className="w-full sa-card overflow-x-auto">
            <table className="w-full border-collapse text-[14px]">
              <thead>
                <tr className="bg-[var(--sa-surface-alt)] border-b-2 border-[var(--sa-border-strong)] text-[var(--sa-text-secondary)]">
                  <th className="px-3 py-2 text-left font-bold">Budget Name</th>
                  <th className="px-3 py-2 text-left font-bold">Ledger</th>
                  <th className="px-3 py-2 text-left font-bold">Period</th>
                  <th className="px-3 py-2 text-right font-bold">Budget Amount</th>
                  <th className="px-3 py-2 text-right font-bold">Actual</th>
                  <th className="px-3 py-2 text-right font-bold">Variance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--sa-border)]">
                {dataset.budgets.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-10 text-center text-[var(--sa-muted)]">
                      No budgets configured yet. Add under Masters &rarr; Budgets.
                    </td>
                  </tr>
                ) : (
                  dataset.budgets.map((b) => {
                    const ledgerBal = trialRows.find((r) => r.ledger.id === b.ledgerId);
                    const actual = ledgerBal ? Math.abs(ledgerBal.periodDebit - ledgerBal.periodCredit) : 0;
                    const variance = b.budgetAmountPaise - actual;
                    return (
                      <tr key={b.id} className="hover:bg-[var(--sa-surface-hover)]">
                        <td className="px-3 py-2 font-medium">{b.name}</td>
                        <td className="px-3 py-2">{b.ledgerName}</td>
                        <td className="px-3 py-2 font-mono text-[var(--sa-muted)]">
                          {formatDateDisplay(b.periodStart)} to {formatDateDisplay(b.periodEnd)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          {fmt(b.budgetAmountPaise, true)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">{fmt(actual, true)}</td>
                        <td
                          className={`px-3 py-2 text-right font-mono font-semibold tabular-nums ${
                            variance < 0 ? 'text-[var(--sa-danger)]' : 'text-[var(--sa-accent-text)]'
                          }`}
                        >
                          {fmt(variance, true)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {contextMenu && (
        <DesktopContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={contextMenu.items}
          onClose={() => setContextMenu(null)}
        />
      )}
    </div>
  );
}
