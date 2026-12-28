import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Layers,
  List,
  Minus,
  Plus,
  Search,
  SlidersHorizontal,
  Warehouse,
} from 'lucide-react';
import type { Company, CompanyDataset, StockItem, Voucher } from '../types/accounting';
import type { GodownSummaryEntry, StockSummaryRow } from '../utils/accountingEngine';
import { formatDateDisplay } from '../utils/money';

interface TallyStockSummaryProps {
  company: Company;
  dataset: CompanyDataset;
  fromDate: string;
  toDate: string;
  stockRows: StockSummaryRow[];
  prevStockRows?: StockSummaryRow[] | null;
  comparePeriod?: boolean;
  godownSummary: GodownSummaryEntry[];
  selectedGodownId: string;
  onSelectGodown: (id: string) => void;
  search: string;
  onSearchChange: (val: string) => void;
  initialStockItemId?: string;
  isActive?: boolean;
  onOpenVoucher: (voucher: Voucher) => void;
  fmt: (paise: number, showSymbol?: boolean) => string;
}

interface StockColsConfig {
  opening: boolean;
  inwards: boolean;
  outwards: boolean;
  closing: boolean;
  rates: boolean;
  values: boolean;
  hsn: boolean;
  godownBreakup: boolean;
  grossProfit: boolean;
  showZeroBalance: boolean;
}

interface GroupBucket {
  id: string;
  name: string;
  parentName?: string;
  items: StockSummaryRow[];
  openingQty: number;
  openingValuePaise: number;
  inwardQty: number;
  inwardValuePaise: number;
  outwardQty: number;
  outwardValuePaise: number;
  closingQty: number;
  closingValuePaise: number;
  costOfOutwardsPaise: number;
  grossProfitPaise: number;
  commonUnit: string | null;
  hasNegative: boolean;
  hasLowStock: boolean;
}

interface StockMovementTx {
  key: string;
  voucher: Voucher;
  date: string;
  voucherType: string;
  voucherNo: string;
  partyName: string;
  godownName: string;
  batchNo?: string;
  direction: 'in' | 'out';
  qty: number;
  ratePaise: number;
  valuePaise: number;
  runningQty: number;
  runningAvgRatePaise: number;
  runningValuePaise: number;
}

interface MonthlyBucket {
  ym: string; // YYYY-MM
  label: string;
  from: string;
  to: string;
  openingQty: number;
  openingValuePaise: number;
  inwardQty: number;
  inwardValuePaise: number;
  outwardQty: number;
  outwardValuePaise: number;
  closingQty: number;
  closingRatePaise: number;
  closingValuePaise: number;
  txCount: number;
}

type ViewMode = 'summary' | 'item_monthly' | 'item_vouchers';
type GroupingMode = 'group' | 'item';

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function formatQty(qty: number, unit?: string): string {
  const clean = Math.abs(qty) < 1e-9 ? 0 : qty;
  const numStr = Number.isInteger(clean)
    ? clean.toLocaleString('en-IN')
    : clean.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 3 });
  return unit ? `${numStr} ${unit}` : numStr;
}

function getOpeningRate(s: StockSummaryRow): number {
  if (s.openingQty > 0) return Math.round(s.openingValuePaise / s.openingQty);
  return s.item.openingRatePaise || s.item.purchaseRatePaise || 0;
}

function getInwardRate(s: StockSummaryRow): number {
  return s.inwardQty > 0 ? Math.round(s.inwardValuePaise / s.inwardQty) : 0;
}

function getOutwardRate(s: StockSummaryRow): number {
  return s.outwardQty > 0 ? Math.round(s.outwardValuePaise / s.outwardQty) : 0;
}

function getCostOfOutwards(s: StockSummaryRow): number {
  if (s.outwardQty <= 0) return 0;
  return Math.round(s.outwardQty * s.closingRatePaise);
}

function formatVariancePct(curr: number, prev: number): string {
  if (prev === 0) return curr === 0 ? '0.0%' : '—';
  const pct = ((curr - prev) / Math.abs(prev)) * 100;
  return `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
}

function buildMonthList(fromDate: string, toDate: string): Array<{ ym: string; label: string; from: string; to: string }> {
  const [fy, fm] = fromDate.split('-').map(Number);
  const [ty, tm] = toDate.split('-').map(Number);
  if (!fy || !fm || !ty || !tm) return [];
  const list: Array<{ ym: string; label: string; from: string; to: string }> = [];
  let y = fy;
  let m = fm;
  let guard = 0;
  while ((y < ty || (y === ty && m <= tm)) && guard < 120) {
    const ym = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}`;
    const lastDay = new Date(y, m, 0).getDate();
    const start = ym === fromDate.slice(0, 7) ? fromDate : `${ym}-01`;
    const end = ym === toDate.slice(0, 7) ? toDate : `${ym}-${String(lastDay).padStart(2, '0')}`;
    list.push({ ym, label: `${MONTH_NAMES[m - 1]} ${y}`, from: start, to: end });
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
    guard += 1;
  }
  return list;
}

function resolveGroupMeta(item: StockItem, dataset: CompanyDataset): { id: string; name: string; parentName?: string } {
  if (item.stockGroupId) {
    const grp = dataset.stockGroups.find((g) => g.id === item.stockGroupId);
    if (grp) return { id: grp.id, name: grp.name, parentName: grp.parentGroupName };
  }
  if (item.stockGroupName && item.stockGroupName.trim()) {
    const grp = dataset.stockGroups.find(
      (g) => g.name.toLowerCase() === item.stockGroupName!.trim().toLowerCase()
    );
    if (grp) return { id: grp.id, name: grp.name, parentName: grp.parentGroupName };
    return { id: `grp_name_${item.stockGroupName.trim().toLowerCase()}`, name: item.stockGroupName.trim() };
  }
  return { id: '__primary__', name: 'Primary' };
}

function computeItemTransactions(
  dataset: CompanyDataset,
  item: StockItem,
  fromDate: string,
  toDate: string,
  godownId: string
): {
  openingQty: number;
  openingRatePaise: number;
  openingValuePaise: number;
  txs: StockMovementTx[];
} {
  const defaultGodownId = dataset.godowns[0]?.id || 'gdw_main';
  const defaultGodownName = dataset.godowns[0]?.name || 'Main Location';
  const godownNameMap = new Map(dataset.godowns.map((g) => [g.id, g.name]));
  const filterByGodown = Boolean(godownId && godownId !== 'ALL');
  const itemGdw = item.godownId || defaultGodownId;

  let openQty = !filterByGodown || itemGdw === godownId ? item.openingQty || 0 : 0;
  let openVal =
    !filterByGodown || itemGdw === godownId
      ? item.openingValuePaise ||
        Math.round((item.openingQty || 0) * (item.openingRatePaise || item.purchaseRatePaise || 0))
      : 0;

  const periodEvents: Array<{
    key: string;
    voucher: Voucher;
    direction: 'in' | 'out';
    qty: number;
    ratePaise: number;
    valuePaise: number;
    godownName: string;
    batchNo?: string;
  }> = [];

  for (const v of dataset.vouchers) {
    if (v.isCancelled || v.isOptional || v.date > toDate) continue;
    if (
      v.voucherType === 'Sales Order' ||
      v.voucherType === 'Purchase Order' ||
      v.voucherType === 'Memorandum'
    ) {
      continue;
    }
    const lines = v.inventoryLines || [];
    for (let idx = 0; idx < lines.length; idx += 1) {
      const line = lines[idx];
      if (line.stockItemId !== item.id) continue;
      const lineGdw = line.godownId || itemGdw;
      if (filterByGodown && lineGdw !== godownId) continue;
      const val = line.taxablePaise || Math.round(line.quantity * line.ratePaise);
      if (v.date < fromDate) {
        if (line.direction === 'in') {
          openQty += line.quantity;
          openVal += val;
        } else {
          openQty -= line.quantity;
          openVal -= val;
        }
      } else {
        periodEvents.push({
          key: `${v.id}_${idx}`,
          voucher: v,
          direction: line.direction,
          qty: line.quantity,
          ratePaise: line.ratePaise || (line.quantity > 0 ? Math.round(val / line.quantity) : 0),
          valuePaise: val,
          godownName: line.godownName || godownNameMap.get(lineGdw) || defaultGodownName,
          batchNo: line.batchNo,
        });
      }
    }
  }

  periodEvents.sort((a, b) => {
    const dc = a.voucher.date.localeCompare(b.voucher.date);
    if (dc !== 0) return dc;
    return a.voucher.voucherNo.localeCompare(b.voucher.voucherNo);
  });

  let availQty = openQty;
  let availVal = openVal;
  let runningQty = openQty;
  const openRate =
    openQty > 0 ? Math.round(openVal / openQty) : item.openingRatePaise || item.purchaseRatePaise || 0;

  const txs: StockMovementTx[] = periodEvents.map((ev) => {
    if (ev.direction === 'in') {
      availQty += ev.qty;
      availVal += ev.valuePaise;
      runningQty += ev.qty;
    } else {
      runningQty -= ev.qty;
    }
    const avgRate =
      availQty > 0 ? Math.round(availVal / availQty) : openRate;
    const runningValuePaise = runningQty > 0 ? Math.round(runningQty * avgRate) : 0;
    return {
      key: ev.key,
      voucher: ev.voucher,
      date: ev.voucher.date,
      voucherType: ev.voucher.voucherType,
      voucherNo: ev.voucher.voucherNo,
      partyName: ev.voucher.partyLedgerName || ev.voucher.narration || ev.voucher.voucherType,
      godownName: ev.godownName,
      batchNo: ev.batchNo,
      direction: ev.direction,
      qty: ev.qty,
      ratePaise: ev.ratePaise,
      valuePaise: ev.valuePaise,
      runningQty,
      runningAvgRatePaise: avgRate,
      runningValuePaise,
    };
  });

  return {
    openingQty: openQty,
    openingRatePaise: openRate,
    openingValuePaise: openVal,
    txs,
  };
}

export function TallyStockSummary({
  company,
  dataset,
  fromDate,
  toDate,
  stockRows,
  prevStockRows,
  comparePeriod = false,
  godownSummary,
  selectedGodownId,
  onSelectGodown,
  search,
  onSearchChange,
  initialStockItemId,
  isActive = true,
  onOpenVoucher,
  fmt,
}: TallyStockSummaryProps) {
  const [viewMode, setViewMode] = useState<ViewMode>('summary');
  const [groupingMode, setGroupingMode] = useState<GroupingMode>('group');
  const [detailed, setDetailed] = useState(true);
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const [focusedGroupId, setFocusedGroupId] = useState<string | null>(null);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [selectedMonth, setSelectedMonth] = useState<{ ym: string; label: string; from: string; to: string } | null>(
    null
  );
  const [showConfig, setShowConfig] = useState(false);
  const [cursorIndex, setCursorIndex] = useState<number>(0);
  const [sortKey, setSortKey] = useState<'name' | 'opening' | 'inward' | 'outward' | 'closing'>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  const [cols, setCols] = useState<StockColsConfig>({
    opening: true,
    inwards: true,
    outwards: true,
    closing: true,
    rates: true,
    values: true,
    hsn: false,
    godownBreakup: true,
    grossProfit: false,
    showZeroBalance: true,
  });

  const configRef = useRef<HTMLDivElement>(null);

  // Respect initialStockItemId passed from Dashboard / Command Palette / Inspector
  useEffect(() => {
    if (initialStockItemId && dataset.stockItems.some((i) => i.id === initialStockItemId)) {
      setSelectedItemId(initialStockItemId);
      setSelectedMonth(null);
      setViewMode('item_monthly');
    }
  }, [initialStockItemId, dataset.stockItems]);

  // Close F12 Configure popover on outside click
  useEffect(() => {
    if (!showConfig) return;
    const onDown = (e: MouseEvent) => {
      if (configRef.current && !configRef.current.contains(e.target as Node)) {
        setShowConfig(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [showConfig]);

  const prevStockMap = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of prevStockRows || []) m.set(r.item.id, r.closingValuePaise);
    return m;
  }, [prevStockRows]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = stockRows.filter((s) => {
      if (
        !cols.showZeroBalance &&
        Math.abs(s.openingQty) < 1e-9 &&
        Math.abs(s.inwardQty) < 1e-9 &&
        Math.abs(s.outwardQty) < 1e-9 &&
        Math.abs(s.closingQty) < 1e-9
      ) {
        return false;
      }
      if (selectedGodownId !== 'ALL') {
        const active =
          Math.abs(s.openingQty) > 1e-9 ||
          Math.abs(s.inwardQty) > 1e-9 ||
          Math.abs(s.outwardQty) > 1e-9 ||
          Math.abs(s.closingQty) > 1e-9;
        if (!active) return false;
      }
      if (focusedGroupId) {
        const meta = resolveGroupMeta(s.item, dataset);
        if (meta.id !== focusedGroupId) return false;
      }
      if (!q) return true;
      const meta = resolveGroupMeta(s.item, dataset);
      return (
        s.item.name.toLowerCase().includes(q) ||
        (s.item.hsnCode || '').toLowerCase().includes(q) ||
        (s.item.sku || '').toLowerCase().includes(q) ||
        meta.name.toLowerCase().includes(q)
      );
    });

    const mult = sortDir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      if (sortKey === 'name') return a.item.name.localeCompare(b.item.name) * mult;
      if (sortKey === 'opening') return (a.openingValuePaise - b.openingValuePaise) * mult;
      if (sortKey === 'inward') return (a.inwardValuePaise - b.inwardValuePaise) * mult;
      if (sortKey === 'outward') return (a.outwardValuePaise - b.outwardValuePaise) * mult;
      return (a.closingValuePaise - b.closingValuePaise) * mult;
    });
  }, [stockRows, cols.showZeroBalance, selectedGodownId, focusedGroupId, search, dataset, sortKey, sortDir]);

  const groupBuckets = useMemo<GroupBucket[]>(() => {
    const map = new Map<string, GroupBucket>();
    for (const s of filteredRows) {
      const meta = resolveGroupMeta(s.item, dataset);
      let bucket = map.get(meta.id);
      if (!bucket) {
        bucket = {
          id: meta.id,
          name: meta.name,
          parentName: meta.parentName,
          items: [],
          openingQty: 0,
          openingValuePaise: 0,
          inwardQty: 0,
          inwardValuePaise: 0,
          outwardQty: 0,
          outwardValuePaise: 0,
          closingQty: 0,
          closingValuePaise: 0,
          costOfOutwardsPaise: 0,
          grossProfitPaise: 0,
          commonUnit: s.item.unitSymbol || '',
          hasNegative: false,
          hasLowStock: false,
        };
        map.set(meta.id, bucket);
      }
      bucket.items.push(s);
      bucket.openingQty += s.openingQty;
      bucket.openingValuePaise += s.openingValuePaise;
      bucket.inwardQty += s.inwardQty;
      bucket.inwardValuePaise += s.inwardValuePaise;
      bucket.outwardQty += s.outwardQty;
      bucket.outwardValuePaise += s.outwardValuePaise;
      bucket.closingQty += s.closingQty;
      bucket.closingValuePaise += s.closingValuePaise;
      const cost = getCostOfOutwards(s);
      bucket.costOfOutwardsPaise += cost;
      bucket.grossProfitPaise += s.outwardValuePaise - cost;
      if (bucket.commonUnit !== null && (s.item.unitSymbol || '') !== bucket.commonUnit) {
        bucket.commonUnit = null;
      }
      if (s.isNegative) bucket.hasNegative = true;
      if (s.isLowStock) bucket.hasLowStock = true;
    }

    const mult = sortDir === 'asc' ? 1 : -1;
    return Array.from(map.values()).sort((a, b) => {
      if (sortKey === 'name') return a.name.localeCompare(b.name) * mult;
      if (sortKey === 'opening') return (a.openingValuePaise - b.openingValuePaise) * mult;
      if (sortKey === 'inward') return (a.inwardValuePaise - b.inwardValuePaise) * mult;
      if (sortKey === 'outward') return (a.outwardValuePaise - b.outwardValuePaise) * mult;
      return (a.closingValuePaise - b.closingValuePaise) * mult;
    });
  }, [filteredRows, dataset, sortKey, sortDir]);

  // Pre-build godown split lookup per item for fast Detailed rendering
  const godownSplitsByItem = useMemo(() => {
    const map = new Map<string, Array<{ godownId: string; godownName: string; row: StockSummaryRow }>>();
    for (const g of godownSummary) {
      for (const it of g.items) {
        let list = map.get(it.item.id);
        if (!list) {
          list = [];
          map.set(it.item.id, list);
        }
        list.push({ godownId: g.godownId, godownName: g.godownName, row: it });
      }
    }
    return map;
  }, [godownSummary]);

  const grandTotals = useMemo(() => {
    let openingQty = 0;
    let openingValuePaise = 0;
    let inwardQty = 0;
    let inwardValuePaise = 0;
    let outwardQty = 0;
    let outwardValuePaise = 0;
    let closingQty = 0;
    let closingValuePaise = 0;
    let costOfOutwardsPaise = 0;
    let grossProfitPaise = 0;
    let priorClosingValuePaise = 0;
    let commonUnit: string | null = filteredRows[0]?.item.unitSymbol ?? null;

    for (const s of filteredRows) {
      openingQty += s.openingQty;
      openingValuePaise += s.openingValuePaise;
      inwardQty += s.inwardQty;
      inwardValuePaise += s.inwardValuePaise;
      outwardQty += s.outwardQty;
      outwardValuePaise += s.outwardValuePaise;
      closingQty += s.closingQty;
      closingValuePaise += s.closingValuePaise;
      const cost = getCostOfOutwards(s);
      costOfOutwardsPaise += cost;
      grossProfitPaise += s.outwardValuePaise - cost;
      priorClosingValuePaise += prevStockMap.get(s.item.id) ?? 0;
      if (commonUnit !== null && (s.item.unitSymbol || '') !== commonUnit) {
        commonUnit = null;
      }
    }
    return {
      openingQty,
      openingValuePaise,
      inwardQty,
      inwardValuePaise,
      outwardQty,
      outwardValuePaise,
      closingQty,
      closingValuePaise,
      costOfOutwardsPaise,
      grossProfitPaise,
      priorClosingValuePaise,
      commonUnit,
    };
  }, [filteredRows, prevStockMap]);

  // Flat navigable row list for keyboard navigation in summary view
  const flatSummaryNav = useMemo<
    Array<{ kind: 'group'; group: GroupBucket } | { kind: 'item'; item: StockSummaryRow }>
  >(() => {
    if (groupingMode === 'item' || focusedGroupId) {
      return filteredRows.map((item) => ({ kind: 'item', item }));
    }
    const rows: Array<{ kind: 'group'; group: GroupBucket } | { kind: 'item'; item: StockSummaryRow }> = [];
    for (const g of groupBuckets) {
      rows.push({ kind: 'group', group: g });
      const isExpanded = detailed || expandedGroups.has(g.id);
      if (isExpanded) {
        for (const it of g.items) {
          rows.push({ kind: 'item', item: it });
        }
      }
    }
    return rows;
  }, [groupingMode, focusedGroupId, filteredRows, groupBuckets, detailed, expandedGroups]);

  const selectedItem = useMemo(
    () => (selectedItemId ? dataset.stockItems.find((i) => i.id === selectedItemId) || null : null),
    [selectedItemId, dataset.stockItems]
  );

  // Full-period transaction ledger for the selected Stock Item
  const itemLedger = useMemo(() => {
    if (!selectedItem) return null;
    return computeItemTransactions(dataset, selectedItem, fromDate, toDate, selectedGodownId);
  }, [selectedItem, dataset, fromDate, toDate, selectedGodownId]);

  // Monthly breakdown for selected Stock Item
  const monthlySummary = useMemo<MonthlyBucket[]>(() => {
    if (!selectedItem || !itemLedger) return [];
    const months = buildMonthList(fromDate, toDate);
    let carryQty = itemLedger.openingQty;
    let carryVal = itemLedger.openingValuePaise;
    let availQty = itemLedger.openingQty;
    let availVal = itemLedger.openingValuePaise;
    const baseRate = itemLedger.openingRatePaise;

    return months.map((m) => {
      const mTxs = itemLedger.txs.filter((t) => t.date >= m.from && t.date <= m.to);
      let inQty = 0;
      let inVal = 0;
      let outQty = 0;
      let outVal = 0;
      for (const tx of mTxs) {
        if (tx.direction === 'in') {
          inQty += tx.qty;
          inVal += tx.valuePaise;
          availQty += tx.qty;
          availVal += tx.valuePaise;
        } else {
          outQty += tx.qty;
          outVal += tx.valuePaise;
        }
      }
      const openQty = carryQty;
      const openVal = carryVal;
      const closeQty = openQty + inQty - outQty;
      const avgRate = availQty > 0 ? Math.round(availVal / availQty) : baseRate;
      const closeVal = closeQty > 0 ? Math.round(closeQty * avgRate) : 0;
      carryQty = closeQty;
      carryVal = closeVal;
      return {
        ym: m.ym,
        label: m.label,
        from: m.from,
        to: m.to,
        openingQty: openQty,
        openingValuePaise: openVal,
        inwardQty: inQty,
        inwardValuePaise: inVal,
        outwardQty: outQty,
        outwardValuePaise: outVal,
        closingQty: closeQty,
        closingRatePaise: avgRate,
        closingValuePaise: closeVal,
        txCount: mTxs.length,
      };
    });
  }, [selectedItem, itemLedger, fromDate, toDate]);

  // Voucher rows for Item Voucher Register (filtered by selectedMonth if chosen)
  const voucherRegister = useMemo(() => {
    if (!selectedItem || !itemLedger) return null;
    if (!selectedMonth) {
      return {
        openingQty: itemLedger.openingQty,
        openingRatePaise: itemLedger.openingRatePaise,
        openingValuePaise: itemLedger.openingValuePaise,
        txs: itemLedger.txs,
      };
    }
    return computeItemTransactions(dataset, selectedItem, selectedMonth.from, selectedMonth.to, selectedGodownId);
  }, [selectedItem, itemLedger, selectedMonth, dataset, selectedGodownId]);

  // Clamp cursor when list size changes
  useEffect(() => {
    const len =
      viewMode === 'summary'
        ? flatSummaryNav.length
        : viewMode === 'item_monthly'
        ? monthlySummary.length
        : voucherRegister?.txs.length || 0;
    if (cursorIndex >= len) setCursorIndex(Math.max(0, len - 1));
  }, [viewMode, flatSummaryNav.length, monthlySummary.length, voucherRegister?.txs.length, cursorIndex]);

  const toggleGroupExpand = (groupId: string) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  };

  const toggleCondensedDetailed = () => {
    setDetailed((prev) => {
      const next = !prev;
      if (!next) setExpandedGroups(new Set());
      return next;
    });
  };

  const openItemMonthly = (itemId: string) => {
    setSelectedItemId(itemId);
    setSelectedMonth(null);
    setViewMode('item_monthly');
    setCursorIndex(0);
  };

  const openMonthVouchers = (month: { ym: string; label: string; from: string; to: string } | null) => {
    setSelectedMonth(month);
    setViewMode('item_vouchers');
    setCursorIndex(0);
  };

  const stepBackView = () => {
    if (viewMode === 'item_vouchers') {
      setViewMode('item_monthly');
      setSelectedMonth(null);
      setCursorIndex(0);
      return true;
    }
    if (viewMode === 'item_monthly') {
      setViewMode('summary');
      setSelectedItemId(null);
      setSelectedMonth(null);
      setCursorIndex(0);
      return true;
    }
    if (focusedGroupId) {
      setFocusedGroupId(null);
      setCursorIndex(0);
      return true;
    }
    return false;
  };

  // Classic TallyPrime keyboard navigation
  useEffect(() => {
    if (!isActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inField =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA');

      if (e.key === 'F12') {
        e.preventDefault();
        setShowConfig((v) => !v);
        return;
      }
      if (e.altKey && (e.key === 'F5' || e.key === 'F1')) {
        e.preventDefault();
        toggleCondensedDetailed();
        return;
      }
      if (e.key === 'Escape') {
        if (showConfig) {
          e.preventDefault();
          e.stopPropagation();
          setShowConfig(false);
          return;
        }
        if (viewMode !== 'summary' || focusedGroupId) {
          e.preventDefault();
          e.stopPropagation();
          stepBackView();
          return;
        }
        return;
      }
      if (inField || showConfig) return;

      const listLen =
        viewMode === 'summary'
          ? flatSummaryNav.length
          : viewMode === 'item_monthly'
          ? monthlySummary.length
          : voucherRegister?.txs.length || 0;

      if (e.key === 'ArrowDown' && listLen > 0) {
        e.preventDefault();
        setCursorIndex((i) => Math.min(listLen - 1, i + 1));
      } else if (e.key === 'ArrowUp' && listLen > 0) {
        e.preventDefault();
        setCursorIndex((i) => Math.max(0, i - 1));
      } else if (e.key === 'Enter' && listLen > 0) {
        e.preventDefault();
        if (viewMode === 'summary') {
          const entry = flatSummaryNav[cursorIndex];
          if (!entry) return;
          if (entry.kind === 'group') {
            if (detailed) {
              setFocusedGroupId(entry.group.id);
              setCursorIndex(0);
            } else {
              toggleGroupExpand(entry.group.id);
            }
          } else {
            openItemMonthly(entry.item.item.id);
          }
        } else if (viewMode === 'item_monthly') {
          const m = monthlySummary[cursorIndex];
          if (m) openMonthVouchers({ ym: m.ym, label: m.label, from: m.from, to: m.to });
        } else if (viewMode === 'item_vouchers' && voucherRegister) {
          const tx = voucherRegister.txs[cursorIndex];
          if (tx) onOpenVoucher(tx.voucher);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [
    isActive,
    showConfig,
    viewMode,
    focusedGroupId,
    flatSummaryNav,
    monthlySummary,
    voucherRegister,
    cursorIndex,
    detailed,
    onOpenVoucher,
  ]);

  const handleSort = (key: typeof sortKey) => {
    if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(key);
      setSortDir(key === 'name' ? 'asc' : 'desc');
    }
  };

  // Column span calculations for two-tier TallyPrime header
  const subColCount = 1 + (cols.rates ? 1 : 0) + (cols.values ? 1 : 0);
  const gpColCount = cols.grossProfit ? 3 : 0;
  const compareColCount = comparePeriod ? 2 : 0;
  const totalSummaryCols =
    1 +
    (cols.hsn ? 1 : 0) +
    (cols.opening ? subColCount : 0) +
    (cols.inwards ? subColCount : 0) +
    (cols.outwards ? subColCount : 0) +
    (cols.closing ? subColCount : 0) +
    gpColCount +
    compareColCount;

  const activeGodownName =
    selectedGodownId === 'ALL'
      ? 'All Godowns'
      : godownSummary.find((g) => g.godownId === selectedGodownId)?.godownName || selectedGodownId;

  const focusedGroupName = focusedGroupId
    ? groupBuckets.find((g) => g.id === focusedGroupId)?.name || 'Group'
    : null;

  const renderSectionSubCells = (
    qty: number,
    ratePaise: number,
    valuePaise: number,
    unit: string | null,
    opts?: {
      bold?: boolean;
      tone?: 'normal' | 'in' | 'out' | 'closing' | 'muted';
      hideZeroQty?: boolean;
      selected?: boolean;
    }
  ) => {
    const sel = Boolean(opts?.selected);
    const toneCls = sel
      ? opts?.tone === 'in'
        ? 'text-[#99f6e4]'
        : opts?.tone === 'out'
        ? 'text-[#fecaca]'
        : opts?.tone === 'muted'
        ? 'text-white/75'
        : 'text-white'
      : opts?.tone === 'in'
      ? 'text-[#095e54] dark:text-[#5eead4]'
      : opts?.tone === 'out'
      ? 'text-[#9b2226] dark:text-[#f87171]'
      : opts?.tone === 'muted'
      ? 'text-[var(--sa-muted)]'
      : 'text-[var(--sa-text)]';
    const weight = opts?.bold ? 'font-bold' : 'font-normal';
    const zeroQty = Math.abs(qty) < 1e-9;

    return (
      <>
        <td
          className={`px-2 py-1.5 text-right font-mono tabular-nums whitespace-nowrap border-l ${
            sel ? 'border-white/20' : 'border-[var(--sa-border)]'
          } ${weight} ${
            zeroQty && opts?.hideZeroQty ? (sel ? 'text-white/40' : 'text-[var(--sa-muted)]/60') : toneCls
          }`}
        >
          {unit === null
            ? '—'
            : zeroQty && opts?.hideZeroQty
            ? ''
            : formatQty(qty, unit || undefined)}
        </td>
        {cols.rates && (
          <td
            className={`px-2 py-1.5 text-right font-mono tabular-nums whitespace-nowrap ${weight} ${
              sel ? 'text-white/85' : 'text-[var(--sa-muted)]'
            }`}
          >
            {zeroQty || unit === null || ratePaise === 0 ? '' : fmt(ratePaise, false)}
          </td>
        )}
        {cols.values && (
          <td
            className={`px-2 py-1.5 text-right font-mono tabular-nums whitespace-nowrap ${weight} ${
              Math.abs(valuePaise) < 1 && opts?.hideZeroQty
                ? sel
                  ? 'text-white/40'
                  : 'text-[var(--sa-muted)]/60'
                : toneCls
            }`}
          >
            {Math.abs(valuePaise) < 1 && opts?.hideZeroQty ? '' : fmt(valuePaise, false)}
          </td>
        )}
      </>
    );
  };

  return (
    <div className="w-full space-y-2.5">
      {/* Classic ERP Header Strip + Breadcrumb */}
      <div className="border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] overflow-hidden">
        <div className="bg-[#152c4e] dark:bg-[#0f1f36] text-white px-3.5 py-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {(viewMode !== 'summary' || focusedGroupId) && (
              <button
                type="button"
                onClick={stepBackView}
                className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold border border-white/25 bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                title="Go Back (Esc)"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back</span>
              </button>
            )}
            <div className="flex items-center flex-wrap gap-1.5 text-[13px] font-semibold tracking-wide min-w-0">
              <button
                type="button"
                onClick={() => {
                  setViewMode('summary');
                  setSelectedItemId(null);
                  setSelectedMonth(null);
                  setFocusedGroupId(null);
                }}
                className="hover:underline text-white cursor-pointer uppercase"
              >
                Stock Summary
              </button>
              {focusedGroupName && (
                <>
                  <ChevronRight className="w-3.5 h-3.5 text-white/50 shrink-0" />
                  <span className="text-[#5eead4] truncate">{focusedGroupName}</span>
                </>
              )}
              {selectedItem && (
                <>
                  <ChevronRight className="w-3.5 h-3.5 text-white/50 shrink-0" />
                  <button
                    type="button"
                    onClick={() => {
                      setViewMode('item_monthly');
                      setSelectedMonth(null);
                    }}
                    className={`truncate cursor-pointer ${
                      viewMode === 'item_monthly' ? 'text-[#5eead4]' : 'text-white hover:underline'
                    }`}
                  >
                    {selectedItem.name}
                  </button>
                </>
              )}
              {viewMode === 'item_vouchers' && (
                <>
                  <ChevronRight className="w-3.5 h-3.5 text-white/50 shrink-0" />
                  <span className="text-[#5eead4]">
                    {selectedMonth ? selectedMonth.label : 'All Vouchers'}
                  </span>
                </>
              )}
            </div>
          </div>
          <div className="flex items-center gap-3 text-[11.5px] font-mono text-white/85 whitespace-nowrap">
            <span>{company.name}</span>
            <span className="text-white/40">|</span>
            <span>
              {formatDateDisplay(selectedMonth?.from || fromDate)} to{' '}
              {formatDateDisplay(selectedMonth?.to || toDate)}
            </span>
            <span className="text-white/40">|</span>
            <span className="text-[#5eead4]">{activeGodownName}</span>
          </div>
        </div>

        {/* Classic TallyPrime Control / Function Bar */}
        <div className="px-3 py-2 bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border)] flex flex-wrap items-center justify-between gap-2 no-print">
          <div className="flex flex-wrap items-center gap-2">
            {viewMode === 'summary' && (
              <div className="relative w-56 sm:w-64">
                <Search className="w-3.5 h-3.5 text-[var(--sa-muted)] absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  data-sa-search="true"
                  className="sa-input w-full pl-7 py-1 text-[12.5px]"
                  placeholder="Filter group, item or HSN..."
                  value={search}
                  onChange={(e) => onSearchChange(e.target.value)}
                />
              </div>
            )}

            <div className="flex items-center gap-1.5">
              <Warehouse className="w-3.5 h-3.5 text-[var(--sa-muted)] shrink-0" />
              <select
                aria-label="Filter by Godown"
                value={selectedGodownId}
                onChange={(e) => onSelectGodown(e.target.value)}
                className="sa-input py-1 text-[12.5px] font-medium cursor-pointer"
              >
                <option value="ALL">All Godowns</option>
                {godownSummary.map((g) => (
                  <option key={g.godownId} value={g.godownId}>
                    {g.godownName} ({g.itemCount} items)
                  </option>
                ))}
              </select>
            </div>

            {viewMode === 'summary' && !focusedGroupId && (
              <div className="inline-flex border border-[var(--sa-border-strong)] bg-[var(--sa-surface)]">
                <button
                  type="button"
                  onClick={() => {
                    setGroupingMode('group');
                    setCursorIndex(0);
                  }}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-[12px] font-semibold cursor-pointer ${
                    groupingMode === 'group'
                      ? 'bg-[#152c4e] dark:bg-[#0d7468] text-white'
                      : 'text-[var(--sa-text-secondary)] hover:bg-[var(--sa-surface-hover)]'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>Group-wise</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setGroupingMode('item');
                    setCursorIndex(0);
                  }}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-[12px] font-semibold border-l border-[var(--sa-border-strong)] cursor-pointer ${
                    groupingMode === 'item'
                      ? 'bg-[#152c4e] dark:bg-[#0d7468] text-white'
                      : 'text-[var(--sa-text-secondary)] hover:bg-[var(--sa-surface-hover)]'
                  }`}
                >
                  <List className="w-3.5 h-3.5" />
                  <span>Item-wise</span>
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {viewMode === 'summary' && groupingMode === 'group' && !focusedGroupId && (
              <button
                type="button"
                onClick={toggleCondensedDetailed}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[12px] font-semibold border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] hover:bg-[var(--sa-surface-hover)] text-[var(--sa-text)] cursor-pointer"
                title="Toggle Condensed / Detailed view (Alt+F5)"
              >
                <span className="font-mono text-[10.5px] text-[#095e54] dark:text-[#5eead4]">Alt+F5</span>
                <span>{detailed ? 'Condensed' : 'Detailed'}</span>
              </button>
            )}

            {viewMode === 'item_monthly' && (
              <button
                type="button"
                onClick={() => openMonthVouchers(null)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[12px] font-semibold border border-[#152c4e] dark:border-[#0d7468] bg-[#152c4e] dark:bg-[#0d7468] text-white cursor-pointer"
              >
                <span>View All Vouchers ({itemLedger?.txs.length || 0})</span>
              </button>
            )}

            <div className="relative" ref={configRef}>
              <button
                type="button"
                onClick={() => setShowConfig((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[12px] font-semibold border cursor-pointer ${
                  showConfig
                    ? 'border-[#152c4e] bg-[#152c4e] text-white dark:border-[#0d7468] dark:bg-[#0d7468]'
                    : 'border-[var(--sa-border-strong)] bg-[var(--sa-surface)] hover:bg-[var(--sa-surface-hover)] text-[var(--sa-text)]'
                }`}
                title="Configure Stock Summary columns (F12)"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span className="font-mono text-[10.5px] opacity-80">F12</span>
                <span>Configure</span>
              </button>
              {showConfig && (
                <div className="absolute right-0 mt-1 w-64 border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] shadow-lg z-40">
                  <div className="bg-[#152c4e] dark:bg-[#0f1f36] text-white px-3 py-1.5 text-[11.5px] font-semibold uppercase tracking-wider">
                    Stock Summary Configuration
                  </div>
                  <div className="p-2.5 space-y-1.5 text-[12.5px]">
                    {(
                      [
                        ['opening', 'Opening Balance'],
                        ['inwards', 'Goods Inwards'],
                        ['outwards', 'Goods Outwards'],
                        ['closing', 'Closing Balance'],
                        ['rates', 'Show Rate'],
                        ['values', 'Show Value'],
                        ['hsn', 'Show HSN / SAC Code'],
                        ['godownBreakup', 'Godown Breakup (Detailed)'],
                        ['grossProfit', 'Consumption & Gross Profit'],
                        ['showZeroBalance', 'Show Zero Balance Items'],
                      ] as Array<[keyof StockColsConfig, string]>
                    ).map(([key, label]) => (
                      <label
                        key={key}
                        className="flex items-center justify-between gap-2 px-1 py-0.5 hover:bg-[var(--sa-surface-hover)] cursor-pointer select-none"
                      >
                        <span className="text-[var(--sa-text)]">{label}</span>
                        <input
                          type="checkbox"
                          checked={cols[key]}
                          onChange={(e) => setCols((c) => ({ ...c, [key]: e.target.checked }))}
                          className="w-3.5 h-3.5 accent-[#0d7468]"
                        />
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Hairline Ruled Godown Summary Strip */}
        {godownSummary.length > 0 && viewMode === 'summary' && (
          <div className="flex flex-wrap border-b border-[var(--sa-border)] bg-[var(--sa-surface)] no-print divide-x divide-[var(--sa-border)]">
            <button
              type="button"
              onClick={() => onSelectGodown('ALL')}
              className={`px-3.5 py-2 text-left transition-colors cursor-pointer min-w-[130px] ${
                selectedGodownId === 'ALL'
                  ? 'bg-[#152c4e] dark:bg-[#0d7468] text-white border-b-2 border-b-[#5eead4]'
                  : 'hover:bg-[var(--sa-surface-hover)]'
              }`}
            >
              <div
                className={`text-[10.5px] font-bold uppercase tracking-wider ${
                  selectedGodownId === 'ALL' ? 'text-white/80' : 'text-[var(--sa-muted)]'
                }`}
              >
                All Godowns
              </div>
              <div
                className={`text-[13px] font-mono font-bold tabular-nums ${
                  selectedGodownId === 'ALL' ? 'text-white' : 'text-[var(--sa-text)]'
                }`}
              >
                {fmt(
                  godownSummary.reduce((s, g) => s + g.totalValuePaise, 0),
                  true
                )}
              </div>
            </button>
            {godownSummary.map((g) => {
              const isGodownActive = selectedGodownId === g.godownId;
              return (
                <button
                  key={g.godownId}
                  type="button"
                  onClick={() => onSelectGodown(g.godownId)}
                  className={`px-3.5 py-2 text-left transition-colors cursor-pointer min-w-[130px] ${
                    isGodownActive
                      ? 'bg-[#152c4e] dark:bg-[#0d7468] text-white border-b-2 border-b-[#5eead4]'
                      : 'hover:bg-[var(--sa-surface-hover)]'
                  }`}
                >
                  <div
                    className={`text-[10.5px] font-bold uppercase tracking-wider truncate max-w-[150px] ${
                      isGodownActive ? 'text-white/80' : 'text-[var(--sa-muted)]'
                    }`}
                  >
                    {g.godownName}
                  </div>
                  <div
                    className={`text-[13px] font-mono font-bold tabular-nums ${
                      isGodownActive ? 'text-[#5eead4]' : 'text-[#095e54] dark:text-[#5eead4]'
                    }`}
                  >
                    {fmt(g.totalValuePaise, true)}
                    <span
                      className={`ml-1.5 text-[10.5px] font-normal ${
                        isGodownActive ? 'text-white/75' : 'text-[var(--sa-muted)]'
                      }`}
                    >
                      ({g.itemCount})
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* ===== VIEW 1: STOCK SUMMARY (GROUP-WISE / ITEM-WISE) ===== */}
        {viewMode === 'summary' && (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[12.5px]">
              <thead>
                <tr className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] text-[var(--sa-text)]">
                  <th
                    rowSpan={2}
                    onClick={() => handleSort('name')}
                    className="px-3 py-2 text-left font-bold uppercase tracking-wider text-[11px] min-w-[230px] cursor-pointer hover:bg-[var(--sa-surface-hover)] select-none align-middle"
                  >
                    <div className="flex items-center justify-between">
                      <span>Particulars</span>
                      <span className="text-[10px] font-mono text-[var(--sa-muted)]">
                        {sortKey === 'name' ? (sortDir === 'asc' ? '▲' : '▼') : ''}
                      </span>
                    </div>
                  </th>
                  {cols.hsn && (
                    <th
                      rowSpan={2}
                      className="px-2 py-2 text-left font-bold uppercase tracking-wider text-[11px] border-l border-[var(--sa-border)] align-middle whitespace-nowrap"
                    >
                      HSN/SAC
                    </th>
                  )}
                  {cols.opening && (
                    <th
                      colSpan={subColCount}
                      onClick={() => handleSort('opening')}
                      className="px-2 py-1.5 text-center font-bold uppercase tracking-wider text-[11px] border-l border-[var(--sa-border-strong)] cursor-pointer hover:bg-[var(--sa-surface-hover)] select-none"
                    >
                      Opening Balance {sortKey === 'opening' ? (sortDir === 'asc' ? '▲' : '▼') : ''}
                    </th>
                  )}
                  {cols.inwards && (
                    <th
                      colSpan={subColCount}
                      onClick={() => handleSort('inward')}
                      className="px-2 py-1.5 text-center font-bold uppercase tracking-wider text-[11px] border-l border-[var(--sa-border-strong)] text-[#095e54] dark:text-[#5eead4] cursor-pointer hover:bg-[var(--sa-surface-hover)] select-none"
                    >
                      Inwards {sortKey === 'inward' ? (sortDir === 'asc' ? '▲' : '▼') : ''}
                    </th>
                  )}
                  {cols.outwards && (
                    <th
                      colSpan={subColCount}
                      onClick={() => handleSort('outward')}
                      className="px-2 py-1.5 text-center font-bold uppercase tracking-wider text-[11px] border-l border-[var(--sa-border-strong)] text-[#9b2226] dark:text-[#f87171] cursor-pointer hover:bg-[var(--sa-surface-hover)] select-none"
                    >
                      Outwards {sortKey === 'outward' ? (sortDir === 'asc' ? '▲' : '▼') : ''}
                    </th>
                  )}
                  {cols.closing && (
                    <th
                      colSpan={subColCount}
                      onClick={() => handleSort('closing')}
                      className="px-2 py-1.5 text-center font-bold uppercase tracking-wider text-[11px] border-l border-[var(--sa-border-strong)] cursor-pointer hover:bg-[var(--sa-surface-hover)] select-none"
                    >
                      Closing Balance {sortKey === 'closing' ? (sortDir === 'asc' ? '▲' : '▼') : ''}
                    </th>
                  )}
                  {cols.grossProfit && (
                    <th
                      colSpan={3}
                      className="px-2 py-1.5 text-center font-bold uppercase tracking-wider text-[11px] border-l border-[var(--sa-border-strong)]"
                    >
                      Profitability
                    </th>
                  )}
                  {comparePeriod && (
                    <th
                      colSpan={2}
                      className="px-2 py-1.5 text-center font-bold uppercase tracking-wider text-[11px] border-l border-[var(--sa-border-strong)]"
                    >
                      Prior Period
                    </th>
                  )}
                </tr>
                <tr className="bg-[var(--sa-surface-alt)] border-b-2 border-[var(--sa-border-strong)] text-[var(--sa-text-secondary)] text-[10.5px] uppercase tracking-wider font-semibold">
                  {[cols.opening, cols.inwards, cols.outwards, cols.closing].map((enabled, sIdx) =>
                    enabled ? (
                      <SubHeaderCells
                        key={sIdx}
                        showRate={cols.rates}
                        showValue={cols.values}
                      />
                    ) : null
                  )}
                  {cols.grossProfit && (
                    <>
                      <th className="px-2 py-1 text-right border-l border-[var(--sa-border-strong)] whitespace-nowrap">
                        Cost
                      </th>
                      <th className="px-2 py-1 text-right whitespace-nowrap">GP</th>
                      <th className="px-2 py-1 text-right whitespace-nowrap">GP %</th>
                    </>
                  )}
                  {comparePeriod && (
                    <>
                      <th className="px-2 py-1 text-right border-l border-[var(--sa-border-strong)] whitespace-nowrap">
                        Value
                      </th>
                      <th className="px-2 py-1 text-right whitespace-nowrap">Var %</th>
                    </>
                  )}
                </tr>
              </thead>

              <tbody className="divide-y divide-[var(--sa-border)]">
                {flatSummaryNav.length === 0 ? (
                  <tr>
                    <td colSpan={totalSummaryCols} className="p-10 text-center text-[var(--sa-muted)]">
                      No stock items match the selected filter.
                    </td>
                  </tr>
                ) : (
                  flatSummaryNav.map((entry, idx) => {
                    const isSelected = idx === cursorIndex;
                    if (entry.kind === 'group') {
                      const g = entry.group;
                      const isExpanded = detailed || expandedGroups.has(g.id);
                      const openRate =
                        g.commonUnit !== null && g.openingQty > 0
                          ? Math.round(g.openingValuePaise / g.openingQty)
                          : 0;
                      const inRate =
                        g.commonUnit !== null && g.inwardQty > 0
                          ? Math.round(g.inwardValuePaise / g.inwardQty)
                          : 0;
                      const outRate =
                        g.commonUnit !== null && g.outwardQty > 0
                          ? Math.round(g.outwardValuePaise / g.outwardQty)
                          : 0;
                      const closeRate =
                        g.commonUnit !== null && g.closingQty > 0
                          ? Math.round(g.closingValuePaise / g.closingQty)
                          : 0;
                      const gpPct =
                        g.outwardValuePaise > 0
                          ? ((g.grossProfitPaise / g.outwardValuePaise) * 100).toFixed(1)
                          : '—';
                      const priorGrpVal = g.items.reduce((s, r) => s + (prevStockMap.get(r.item.id) ?? 0), 0);

                      return (
                        <tr
                          key={`grp_${g.id}`}
                          onClick={() => {
                            setCursorIndex(idx);
                            toggleGroupExpand(g.id);
                          }}
                          onDoubleClick={() => {
                            setFocusedGroupId(g.id);
                            setCursorIndex(0);
                          }}
                          className={`cursor-pointer transition-colors ${
                            isSelected
                              ? 'active !bg-[#152c4e] dark:!bg-[#0d7468] text-white'
                              : 'bg-[var(--sa-surface-alt)]/70 hover:bg-[var(--sa-surface-hover)]'
                          }`}
                        >
                          <td className={`px-3 py-1.5 font-bold ${isSelected ? 'text-white' : 'text-[var(--sa-text)]'}`}>
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`inline-flex items-center justify-center w-3.5 h-3.5 border shrink-0 ${
                                  isSelected
                                    ? 'border-white/50 bg-white/15 text-white'
                                    : 'border-[var(--sa-border-strong)] bg-[var(--sa-surface)] text-[var(--sa-text-secondary)]'
                                }`}
                              >
                                {isExpanded ? (
                                  <Minus className="w-2.5 h-2.5" />
                                ) : (
                                  <Plus className="w-2.5 h-2.5" />
                                )}
                              </span>
                              <span className="truncate">{g.name}</span>
                              <span
                                className={`text-[10.5px] font-mono font-normal ${
                                  isSelected ? 'text-white/75' : 'text-[var(--sa-muted)]'
                                }`}
                              >
                                ({g.items.length})
                              </span>
                              {g.hasNegative && (
                                <span
                                  className={`text-[10px] font-mono font-bold ${
                                    isSelected ? 'text-[#fecaca]' : 'text-[#9b2226] dark:text-[#f87171]'
                                  }`}
                                >
                                  [NEG]
                                </span>
                              )}
                            </div>
                          </td>
                          {cols.hsn && (
                            <td
                              className={`px-2 py-1.5 border-l ${
                                isSelected ? 'border-white/20 text-white/75' : 'border-[var(--sa-border)] text-[var(--sa-muted)]'
                              }`}
                            />
                          )}
                          {cols.opening &&
                            renderSectionSubCells(g.openingQty, openRate, g.openingValuePaise, g.commonUnit, {
                              bold: true,
                              hideZeroQty: true,
                              selected: isSelected,
                            })}
                          {cols.inwards &&
                            renderSectionSubCells(g.inwardQty, inRate, g.inwardValuePaise, g.commonUnit, {
                              bold: true,
                              tone: 'in',
                              hideZeroQty: true,
                              selected: isSelected,
                            })}
                          {cols.outwards &&
                            renderSectionSubCells(g.outwardQty, outRate, g.outwardValuePaise, g.commonUnit, {
                              bold: true,
                              tone: 'out',
                              hideZeroQty: true,
                              selected: isSelected,
                            })}
                          {cols.closing &&
                            renderSectionSubCells(g.closingQty, closeRate, g.closingValuePaise, g.commonUnit, {
                              bold: true,
                              tone: 'closing',
                              selected: isSelected,
                            })}
                          {cols.grossProfit && (
                            <>
                              <td
                                className={`px-2 py-1.5 text-right font-mono font-bold tabular-nums border-l ${
                                  isSelected ? 'border-white/20 text-white' : 'border-[var(--sa-border)]'
                                }`}
                              >
                                {fmt(g.costOfOutwardsPaise, false)}
                              </td>
                              <td
                                className={`px-2 py-1.5 text-right font-mono font-bold tabular-nums ${
                                  isSelected
                                    ? g.grossProfitPaise >= 0
                                      ? 'text-[#99f6e4]'
                                      : 'text-[#fecaca]'
                                    : g.grossProfitPaise >= 0
                                    ? 'text-[#095e54] dark:text-[#5eead4]'
                                    : 'text-[#9b2226] dark:text-[#f87171]'
                                }`}
                              >
                                {fmt(g.grossProfitPaise, false)}
                              </td>
                              <td
                                className={`px-2 py-1.5 text-right font-mono font-bold tabular-nums ${
                                  isSelected ? 'text-white/80' : 'text-[var(--sa-muted)]'
                                }`}
                              >
                                {gpPct === '—' ? '—' : `${gpPct}%`}
                              </td>
                            </>
                          )}
                          {comparePeriod && (
                            <>
                              <td
                                className={`px-2 py-1.5 text-right font-mono font-bold tabular-nums border-l ${
                                  isSelected
                                    ? 'border-white/20 text-white/85'
                                    : 'border-[var(--sa-border)] text-[var(--sa-muted)]'
                                }`}
                              >
                                {fmt(priorGrpVal, false)}
                              </td>
                              <td
                                className={`px-2 py-1.5 text-right font-mono font-bold tabular-nums ${
                                  isSelected ? 'text-white/85' : 'text-[var(--sa-muted)]'
                                }`}
                              >
                                {formatVariancePct(g.closingValuePaise, priorGrpVal)}
                              </td>
                            </>
                          )}
                        </tr>
                      );
                    }

                    const s = entry.item;
                    const unit = s.item.unitSymbol || '';
                    const isIndented = groupingMode === 'group' && !focusedGroupId;
                    const cost = getCostOfOutwards(s);
                    const gp = s.outwardValuePaise - cost;
                    const gpPct = s.outwardValuePaise > 0 ? ((gp / s.outwardValuePaise) * 100).toFixed(1) : '—';
                    const prevVal = prevStockMap.get(s.item.id) ?? 0;
                    const splits =
                      cols.godownBreakup && detailed && selectedGodownId === 'ALL'
                        ? (godownSplitsByItem.get(s.item.id) || []).filter((sp) => Math.abs(sp.row.closingQty) > 1e-9)
                        : [];

                    return (
                      <tr
                        key={`item_${s.item.id}`}
                        onClick={() => setCursorIndex(idx)}
                        onDoubleClick={() => openItemMonthly(s.item.id)}
                        className={`cursor-pointer transition-colors ${
                          isSelected
                            ? 'active !bg-[#152c4e] dark:!bg-[#0d7468] text-white'
                            : s.isNegative
                            ? 'bg-red-500/[0.06] hover:bg-red-500/[0.11]'
                            : s.isLowStock
                            ? 'bg-amber-500/[0.06] hover:bg-amber-500/[0.11]'
                            : 'hover:bg-[var(--sa-surface-hover)]'
                        }`}
                      >
                        <td
                          className={`py-1.5 pr-3 ${isIndented ? 'pl-8' : 'pl-3'} ${
                            isSelected ? 'text-white' : 'text-[var(--sa-text)]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openItemMonthly(s.item.id);
                              }}
                              className={`text-left hover:underline cursor-pointer truncate ${
                                isIndented ? 'italic font-medium' : 'font-medium'
                              } ${isSelected ? 'text-white' : ''}`}
                            >
                              {s.item.name}
                            </button>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {s.isNegative && (
                                <span
                                  className={`text-[10px] font-mono font-bold ${
                                    isSelected ? 'text-[#fecaca]' : 'text-[#9b2226] dark:text-[#f87171]'
                                  }`}
                                >
                                  NEG
                                </span>
                              )}
                              {!s.isNegative && s.isLowStock && (
                                <span
                                  className={`text-[10px] font-mono font-bold ${
                                    isSelected ? 'text-[#fde68a]' : 'text-amber-700 dark:text-amber-400'
                                  }`}
                                >
                                  LOW
                                </span>
                              )}
                            </div>
                          </div>
                          {splits.length > 0 && (
                            <div className="mt-0.5 space-y-0.5">
                              {splits.map((sp) => (
                                <div
                                  key={sp.godownId}
                                  className={`text-[11px] font-mono flex items-center justify-between max-w-[340px] pl-3 ${
                                    isSelected ? 'text-white/80' : 'text-[var(--sa-muted)]'
                                  }`}
                                >
                                  <span className="truncate">{sp.godownName}</span>
                                  <span className="tabular-nums ml-2">
                                    {formatQty(sp.row.closingQty, unit)} @{' '}
                                    {fmt(sp.row.closingRatePaise, false)}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </td>
                        {cols.hsn && (
                          <td
                            className={`px-2 py-1.5 font-mono text-[11.5px] border-l whitespace-nowrap ${
                              isSelected
                                ? 'text-white/85 border-white/20'
                                : 'text-[var(--sa-muted)] border-[var(--sa-border)]'
                            }`}
                          >
                            {s.item.hsnCode || '—'}
                          </td>
                        )}
                        {cols.opening &&
                          renderSectionSubCells(s.openingQty, getOpeningRate(s), s.openingValuePaise, unit, {
                            hideZeroQty: true,
                            selected: isSelected,
                          })}
                        {cols.inwards &&
                          renderSectionSubCells(s.inwardQty, getInwardRate(s), s.inwardValuePaise, unit, {
                            tone: 'in',
                            hideZeroQty: true,
                            selected: isSelected,
                          })}
                        {cols.outwards &&
                          renderSectionSubCells(s.outwardQty, getOutwardRate(s), s.outwardValuePaise, unit, {
                            tone: 'out',
                            hideZeroQty: true,
                            selected: isSelected,
                          })}
                        {cols.closing &&
                          renderSectionSubCells(s.closingQty, s.closingRatePaise, s.closingValuePaise, unit, {
                            bold: true,
                            tone: 'closing',
                            selected: isSelected,
                          })}
                        {cols.grossProfit && (
                          <>
                            <td
                              className={`px-2 py-1.5 text-right font-mono tabular-nums border-l ${
                                isSelected
                                  ? 'border-white/20 text-white/85'
                                  : 'border-[var(--sa-border)] text-[var(--sa-muted)]'
                              }`}
                            >
                              {s.outwardQty > 0 ? fmt(cost, false) : ''}
                            </td>
                            <td
                              className={`px-2 py-1.5 text-right font-mono tabular-nums ${
                                isSelected
                                  ? gp >= 0
                                    ? 'text-[#99f6e4]'
                                    : 'text-[#fecaca]'
                                  : gp >= 0
                                  ? 'text-[#095e54] dark:text-[#5eead4]'
                                  : 'text-[#9b2226] dark:text-[#f87171]'
                              }`}
                            >
                              {s.outwardQty > 0 ? fmt(gp, false) : ''}
                            </td>
                            <td
                              className={`px-2 py-1.5 text-right font-mono tabular-nums ${
                                isSelected ? 'text-white/80' : 'text-[var(--sa-muted)]'
                              }`}
                            >
                              {gpPct === '—' ? '' : `${gpPct}%`}
                            </td>
                          </>
                        )}
                        {comparePeriod && (
                          <>
                            <td
                              className={`px-2 py-1.5 text-right font-mono tabular-nums border-l ${
                                isSelected
                                  ? 'border-white/20 text-white/85'
                                  : 'border-[var(--sa-border)] text-[var(--sa-muted)]'
                              }`}
                            >
                              {fmt(prevVal, false)}
                            </td>
                            <td
                              className={`px-2 py-1.5 text-right font-mono tabular-nums ${
                                isSelected ? 'text-white/85' : 'text-[var(--sa-muted)]'
                              }`}
                            >
                              {formatVariancePct(s.closingValuePaise, prevVal)}
                            </td>
                          </>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>

              {/* Classic Double-Rule Accounting Grand Total */}
              <tfoot>
                <tr className="bg-[var(--sa-surface-alt)] border-t-2 border-[var(--sa-border-strong)] font-bold text-[13px]">
                  <td className="px-3 py-2 border-b-[3px] border-double border-[var(--sa-border-strong)] uppercase tracking-wide">
                    Grand Total
                    <span className="ml-2 text-[11px] font-mono font-normal normal-case text-[var(--sa-muted)]">
                      ({filteredRows.length} item{filteredRows.length === 1 ? '' : 's'})
                    </span>
                  </td>
                  {cols.hsn && (
                    <td className="border-l border-[var(--sa-border)] border-b-[3px] border-double border-b-[var(--sa-border-strong)]" />
                  )}
                  {cols.opening &&
                    renderTotalSubCells(
                      grandTotals.openingQty,
                      grandTotals.openingValuePaise,
                      grandTotals.commonUnit,
                      cols.rates,
                      cols.values,
                      'normal',
                      fmt
                    )}
                  {cols.inwards &&
                    renderTotalSubCells(
                      grandTotals.inwardQty,
                      grandTotals.inwardValuePaise,
                      grandTotals.commonUnit,
                      cols.rates,
                      cols.values,
                      'in',
                      fmt
                    )}
                  {cols.outwards &&
                    renderTotalSubCells(
                      grandTotals.outwardQty,
                      grandTotals.outwardValuePaise,
                      grandTotals.commonUnit,
                      cols.rates,
                      cols.values,
                      'out',
                      fmt
                    )}
                  {cols.closing &&
                    renderTotalSubCells(
                      grandTotals.closingQty,
                      grandTotals.closingValuePaise,
                      grandTotals.commonUnit,
                      cols.rates,
                      cols.values,
                      'closing',
                      fmt
                    )}
                  {cols.grossProfit && (
                    <>
                      <td className="px-2 py-2 text-right font-mono tabular-nums border-l border-[var(--sa-border)] border-b-[3px] border-double border-b-[var(--sa-border-strong)]">
                        {fmt(grandTotals.costOfOutwardsPaise, false)}
                      </td>
                      <td
                        className={`px-2 py-2 text-right font-mono tabular-nums border-b-[3px] border-double border-b-[var(--sa-border-strong)] ${
                          grandTotals.grossProfitPaise >= 0
                            ? 'text-[#095e54] dark:text-[#5eead4]'
                            : 'text-[#9b2226] dark:text-[#f87171]'
                        }`}
                      >
                        {fmt(grandTotals.grossProfitPaise, false)}
                      </td>
                      <td className="px-2 py-2 text-right font-mono tabular-nums border-b-[3px] border-double border-b-[var(--sa-border-strong)] text-[var(--sa-muted)]">
                        {grandTotals.outwardValuePaise > 0
                          ? `${((grandTotals.grossProfitPaise / grandTotals.outwardValuePaise) * 100).toFixed(1)}%`
                          : '—'}
                      </td>
                    </>
                  )}
                  {comparePeriod && (
                    <>
                      <td className="px-2 py-2 text-right font-mono tabular-nums border-l border-[var(--sa-border)] border-b-[3px] border-double border-b-[var(--sa-border-strong)] text-[var(--sa-muted)]">
                        {fmt(grandTotals.priorClosingValuePaise, false)}
                      </td>
                      <td className="px-2 py-2 text-right font-mono tabular-nums border-b-[3px] border-double border-b-[var(--sa-border-strong)] text-[var(--sa-muted)]">
                        {formatVariancePct(grandTotals.closingValuePaise, grandTotals.priorClosingValuePaise)}
                      </td>
                    </>
                  )}
                </tr>
              </tfoot>
            </table>
          </div>
        )}

        {/* ===== VIEW 2: STOCK ITEM MONTHLY SUMMARY (TallyPrime Drill-down) ===== */}
        {viewMode === 'item_monthly' && selectedItem && itemLedger && (
          <div className="divide-y divide-[var(--sa-border)]">
            {/* Compact Item Master Info Bar */}
            <div className="px-3.5 py-2.5 bg-[var(--sa-surface-alt)]/50 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-x-4 gap-y-2 text-[12px]">
              <div>
                <div className="text-[10px] uppercase tracking-wider text-[var(--sa-muted)] font-bold">
                  Stock Group
                </div>
                <div className="font-semibold text-[var(--sa-text)] truncate">
                  {resolveGroupMeta(selectedItem, dataset).name}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider text-[var(--sa-muted)] font-bold">
                  HSN / GST Rate
                </div>
                <div className="font-mono font-semibold text-[var(--sa-text)]">
                  {selectedItem.hsnCode || '—'} · {selectedItem.gstRate || 0}%
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider text-[var(--sa-muted)] font-bold">
                  Unit / Valuation
                </div>
                <div className="font-semibold text-[var(--sa-text)]">
                  {selectedItem.unitSymbol} · {selectedItem.valuationMethod || 'Weighted Avg'}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider text-[var(--sa-muted)] font-bold">
                  Std Purchase / Sale
                </div>
                <div className="font-mono font-semibold text-[var(--sa-text)] tabular-nums">
                  {fmt(selectedItem.purchaseRatePaise || 0, false)} /{' '}
                  {fmt(selectedItem.salesRatePaise || 0, false)}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider text-[var(--sa-muted)] font-bold">
                  Reorder Level
                </div>
                <div className="font-mono font-semibold text-[var(--sa-text)] tabular-nums">
                  {selectedItem.reorderLevel ? formatQty(selectedItem.reorderLevel, selectedItem.unitSymbol) : 'Not set'}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider text-[var(--sa-muted)] font-bold">
                  Closing Stock
                </div>
                <div className="font-mono font-bold text-[#095e54] dark:text-[#5eead4] tabular-nums">
                  {(() => {
                    const last = monthlySummary[monthlySummary.length - 1];
                    return last
                      ? `${formatQty(last.closingQty, selectedItem.unitSymbol)} (${fmt(last.closingValuePaise, true)})`
                      : formatQty(itemLedger.openingQty, selectedItem.unitSymbol);
                  })()}
                </div>
              </div>
            </div>

            {/* Monthly Summary Table */}
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-[12.5px]">
                <thead>
                  <tr className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)]">
                    <th rowSpan={2} className="px-3 py-2 text-left font-bold uppercase tracking-wider text-[11px] min-w-[180px]">
                      Month
                    </th>
                    <th colSpan={subColCount} className="px-2 py-1.5 text-center font-bold uppercase tracking-wider text-[11px] border-l border-[var(--sa-border-strong)] text-[#095e54] dark:text-[#5eead4]">
                      Inwards
                    </th>
                    <th colSpan={subColCount} className="px-2 py-1.5 text-center font-bold uppercase tracking-wider text-[11px] border-l border-[var(--sa-border-strong)] text-[#9b2226] dark:text-[#f87171]">
                      Outwards
                    </th>
                    <th colSpan={subColCount} className="px-2 py-1.5 text-center font-bold uppercase tracking-wider text-[11px] border-l border-[var(--sa-border-strong)]">
                      Closing Balance
                    </th>
                  </tr>
                  <tr className="bg-[var(--sa-surface-alt)] border-b-2 border-[var(--sa-border-strong)] text-[10.5px] uppercase tracking-wider font-semibold text-[var(--sa-text-secondary)]">
                    <SubHeaderCells showRate={cols.rates} showValue={cols.values} />
                    <SubHeaderCells showRate={cols.rates} showValue={cols.values} />
                    <SubHeaderCells showRate={cols.rates} showValue={cols.values} />
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--sa-border)]">
                  {/* Opening Balance Top Row */}
                  <tr className="bg-[var(--sa-surface-alt)]/50 italic">
                    <td className="px-3 py-1.5 font-semibold text-[var(--sa-text)]">Opening Balance</td>
                    {renderSectionSubCells(0, 0, 0, selectedItem.unitSymbol, { hideZeroQty: true })}
                    {renderSectionSubCells(0, 0, 0, selectedItem.unitSymbol, { hideZeroQty: true })}
                    {renderSectionSubCells(
                      itemLedger.openingQty,
                      itemLedger.openingRatePaise,
                      itemLedger.openingValuePaise,
                      selectedItem.unitSymbol,
                      { bold: true, tone: 'closing' }
                    )}
                  </tr>

                  {monthlySummary.map((m, idx) => {
                    const isSelected = idx === cursorIndex;
                    const inRate = m.inwardQty > 0 ? Math.round(m.inwardValuePaise / m.inwardQty) : 0;
                    const outRate = m.outwardQty > 0 ? Math.round(m.outwardValuePaise / m.outwardQty) : 0;
                    return (
                      <tr
                        key={m.ym}
                        onClick={() => {
                          setCursorIndex(idx);
                          openMonthVouchers({ ym: m.ym, label: m.label, from: m.from, to: m.to });
                        }}
                        className={`cursor-pointer transition-colors ${
                          isSelected
                            ? 'active !bg-[#152c4e] dark:!bg-[#0d7468] text-white'
                            : 'hover:bg-[var(--sa-surface-hover)]'
                        }`}
                      >
                        <td className={`px-3 py-1.5 font-medium ${isSelected ? 'text-white' : 'text-[var(--sa-text)]'}`}>
                          <div className="flex items-center justify-between gap-2">
                            <span>{m.label}</span>
                            {m.txCount > 0 && (
                              <span
                                className={`text-[10.5px] font-mono ${
                                  isSelected ? 'text-white/80' : 'text-[var(--sa-muted)]'
                                }`}
                              >
                                {m.txCount} vch
                              </span>
                            )}
                          </div>
                        </td>
                        {renderSectionSubCells(m.inwardQty, inRate, m.inwardValuePaise, selectedItem.unitSymbol, {
                          tone: 'in',
                          hideZeroQty: true,
                          selected: isSelected,
                        })}
                        {renderSectionSubCells(m.outwardQty, outRate, m.outwardValuePaise, selectedItem.unitSymbol, {
                          tone: 'out',
                          hideZeroQty: true,
                          selected: isSelected,
                        })}
                        {renderSectionSubCells(
                          m.closingQty,
                          m.closingRatePaise,
                          m.closingValuePaise,
                          selectedItem.unitSymbol,
                          { bold: true, tone: 'closing', selected: isSelected }
                        )}
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  {(() => {
                    const totInQty = monthlySummary.reduce((s, m) => s + m.inwardQty, 0);
                    const totInVal = monthlySummary.reduce((s, m) => s + m.inwardValuePaise, 0);
                    const totOutQty = monthlySummary.reduce((s, m) => s + m.outwardQty, 0);
                    const totOutVal = monthlySummary.reduce((s, m) => s + m.outwardValuePaise, 0);
                    const last = monthlySummary[monthlySummary.length - 1];
                    return (
                      <tr className="bg-[var(--sa-surface-alt)] border-t-2 border-[var(--sa-border-strong)] font-bold text-[13px]">
                        <td className="px-3 py-2 border-b-[3px] border-double border-b-[var(--sa-border-strong)] uppercase">
                          Grand Total
                        </td>
                        {renderTotalSubCells(
                          totInQty,
                          totInVal,
                          selectedItem.unitSymbol,
                          cols.rates,
                          cols.values,
                          'in',
                          fmt
                        )}
                        {renderTotalSubCells(
                          totOutQty,
                          totOutVal,
                          selectedItem.unitSymbol,
                          cols.rates,
                          cols.values,
                          'out',
                          fmt
                        )}
                        {renderTotalSubCells(
                          last ? last.closingQty : itemLedger.openingQty,
                          last ? last.closingValuePaise : itemLedger.openingValuePaise,
                          selectedItem.unitSymbol,
                          cols.rates,
                          cols.values,
                          'closing',
                          fmt
                        )}
                      </tr>
                    );
                  })()}
                </tfoot>
              </table>
            </div>

            {/* Godown-wise Breakup for Selected Item */}
            {godownSummary.length > 0 && (
              <div className="p-3 bg-[var(--sa-surface)]">
                <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--sa-muted)] mb-1.5">
                  Godown-wise Stock Breakup ({selectedItem.name})
                </div>
                <div className="overflow-x-auto border border-[var(--sa-border)]">
                  <table className="w-full border-collapse text-[12px]">
                    <thead>
                      <tr className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] text-[10.5px] uppercase tracking-wider text-[var(--sa-text-secondary)]">
                        <th className="px-3 py-1.5 text-left font-bold">Godown / Location</th>
                        <th className="px-2 py-1.5 text-right font-bold border-l border-[var(--sa-border)]">
                          Opening Qty
                        </th>
                        <th className="px-2 py-1.5 text-right font-bold">Inwards Qty</th>
                        <th className="px-2 py-1.5 text-right font-bold">Outwards Qty</th>
                        <th className="px-2 py-1.5 text-right font-bold">Closing Qty</th>
                        <th className="px-2 py-1.5 text-right font-bold">Avg Rate</th>
                        <th className="px-2 py-1.5 text-right font-bold">Closing Value</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--sa-border)]">
                      {(godownSplitsByItem.get(selectedItem.id) || []).length === 0 ? (
                        <tr>
                          <td colSpan={7} className="px-3 py-4 text-center text-[var(--sa-muted)]">
                            No godown movements recorded for this item.
                          </td>
                        </tr>
                      ) : (
                        (godownSplitsByItem.get(selectedItem.id) || []).map((sp) => (
                          <tr key={sp.godownId} className="hover:bg-[var(--sa-surface-hover)]">
                            <td className="px-3 py-1.5 font-semibold text-[var(--sa-text)]">
                              {sp.godownName}
                            </td>
                            <td className="px-2 py-1.5 text-right font-mono tabular-nums border-l border-[var(--sa-border)]">
                              {formatQty(sp.row.openingQty, selectedItem.unitSymbol)}
                            </td>
                            <td className="px-2 py-1.5 text-right font-mono tabular-nums text-[#095e54] dark:text-[#5eead4]">
                              {formatQty(sp.row.inwardQty, selectedItem.unitSymbol)}
                            </td>
                            <td className="px-2 py-1.5 text-right font-mono tabular-nums text-[#9b2226] dark:text-[#f87171]">
                              {formatQty(sp.row.outwardQty, selectedItem.unitSymbol)}
                            </td>
                            <td className="px-2 py-1.5 text-right font-mono font-bold tabular-nums">
                              {formatQty(sp.row.closingQty, selectedItem.unitSymbol)}
                            </td>
                            <td className="px-2 py-1.5 text-right font-mono tabular-nums text-[var(--sa-muted)]">
                              {fmt(sp.row.closingRatePaise, false)}
                            </td>
                            <td className="px-2 py-1.5 text-right font-mono font-bold tabular-nums">
                              {fmt(sp.row.closingValuePaise, false)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ===== VIEW 3: STOCK ITEM VOUCHER REGISTER (STOCK LEDGER) ===== */}
        {viewMode === 'item_vouchers' && selectedItem && voucherRegister && (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[12.5px]">
              <thead>
                <tr className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)]">
                  <th rowSpan={2} className="px-2.5 py-2 text-left font-bold uppercase tracking-wider text-[11px] whitespace-nowrap">
                    Date
                  </th>
                  <th rowSpan={2} className="px-2.5 py-2 text-left font-bold uppercase tracking-wider text-[11px] min-w-[180px]">
                    Particulars
                  </th>
                  <th rowSpan={2} className="px-2 py-2 text-left font-bold uppercase tracking-wider text-[11px] whitespace-nowrap">
                    Vch Type
                  </th>
                  <th rowSpan={2} className="px-2 py-2 text-left font-bold uppercase tracking-wider text-[11px] whitespace-nowrap">
                    Vch No.
                  </th>
                  <th rowSpan={2} className="px-2 py-2 text-left font-bold uppercase tracking-wider text-[11px] whitespace-nowrap">
                    Godown
                  </th>
                  <th colSpan={subColCount} className="px-2 py-1.5 text-center font-bold uppercase tracking-wider text-[11px] border-l border-[var(--sa-border-strong)] text-[#095e54] dark:text-[#5eead4]">
                    Inwards
                  </th>
                  <th colSpan={subColCount} className="px-2 py-1.5 text-center font-bold uppercase tracking-wider text-[11px] border-l border-[var(--sa-border-strong)] text-[#9b2226] dark:text-[#f87171]">
                    Outwards
                  </th>
                  <th colSpan={subColCount} className="px-2 py-1.5 text-center font-bold uppercase tracking-wider text-[11px] border-l border-[var(--sa-border-strong)]">
                    Closing
                  </th>
                </tr>
                <tr className="bg-[var(--sa-surface-alt)] border-b-2 border-[var(--sa-border-strong)] text-[10.5px] uppercase tracking-wider font-semibold text-[var(--sa-text-secondary)]">
                  <SubHeaderCells showRate={cols.rates} showValue={cols.values} />
                  <SubHeaderCells showRate={cols.rates} showValue={cols.values} />
                  <SubHeaderCells showRate={cols.rates} showValue={cols.values} />
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--sa-border)]">
                <tr className="bg-[var(--sa-surface-alt)]/50 italic">
                  <td className="px-2.5 py-1.5 font-mono text-[var(--sa-muted)]">
                    {formatDateDisplay(selectedMonth?.from || fromDate)}
                  </td>
                  <td colSpan={4} className="px-2.5 py-1.5 font-semibold text-[var(--sa-text)]">
                    Opening Balance
                  </td>
                  {renderSectionSubCells(0, 0, 0, selectedItem.unitSymbol, { hideZeroQty: true })}
                  {renderSectionSubCells(0, 0, 0, selectedItem.unitSymbol, { hideZeroQty: true })}
                  {renderSectionSubCells(
                    voucherRegister.openingQty,
                    voucherRegister.openingRatePaise,
                    voucherRegister.openingValuePaise,
                    selectedItem.unitSymbol,
                    { bold: true, tone: 'closing' }
                  )}
                </tr>

                {voucherRegister.txs.length === 0 ? (
                  <tr>
                    <td colSpan={5 + subColCount * 3} className="p-8 text-center text-[var(--sa-muted)]">
                      No inventory vouchers recorded for this item in the selected period.
                    </td>
                  </tr>
                ) : (
                  voucherRegister.txs.map((tx, idx) => {
                    const isSelected = idx === cursorIndex;
                    return (
                      <tr
                        key={tx.key}
                        onClick={() => setCursorIndex(idx)}
                        onDoubleClick={() => onOpenVoucher(tx.voucher)}
                        className={`cursor-pointer transition-colors ${
                          isSelected
                            ? 'active !bg-[#152c4e] dark:!bg-[#0d7468] text-white'
                            : 'hover:bg-[var(--sa-surface-hover)]'
                        }`}
                      >
                        <td
                          className={`px-2.5 py-1.5 font-mono whitespace-nowrap ${
                            isSelected ? 'text-white/85' : 'text-[var(--sa-muted)]'
                          }`}
                        >
                          {formatDateDisplay(tx.date)}
                        </td>
                        <td className={`px-2.5 py-1.5 font-medium ${isSelected ? 'text-white' : 'text-[var(--sa-text)]'}`}>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenVoucher(tx.voucher);
                            }}
                            className={`text-left hover:underline cursor-pointer ${isSelected ? 'text-white' : ''}`}
                          >
                            {tx.partyName}
                          </button>
                          {tx.batchNo && (
                            <span
                              className={`ml-2 text-[10.5px] font-mono ${
                                isSelected ? 'text-white/75' : 'text-[var(--sa-muted)]'
                              }`}
                            >
                              Batch: {tx.batchNo}
                            </span>
                          )}
                        </td>
                        <td
                          className={`px-2 py-1.5 whitespace-nowrap ${
                            isSelected ? 'text-white/85' : 'text-[var(--sa-text-secondary)]'
                          }`}
                        >
                          {tx.voucherType}
                        </td>
                        <td
                          className={`px-2 py-1.5 font-mono whitespace-nowrap ${
                            isSelected ? 'text-white' : 'text-[var(--sa-text)]'
                          }`}
                        >
                          {tx.voucherNo}
                        </td>
                        <td
                          className={`px-2 py-1.5 whitespace-nowrap ${
                            isSelected ? 'text-white/80' : 'text-[var(--sa-muted)]'
                          }`}
                        >
                          {tx.godownName}
                        </td>
                        {tx.direction === 'in'
                          ? renderSectionSubCells(tx.qty, tx.ratePaise, tx.valuePaise, selectedItem.unitSymbol, {
                              tone: 'in',
                              selected: isSelected,
                            })
                          : renderSectionSubCells(0, 0, 0, selectedItem.unitSymbol, {
                              hideZeroQty: true,
                              selected: isSelected,
                            })}
                        {tx.direction === 'out'
                          ? renderSectionSubCells(tx.qty, tx.ratePaise, tx.valuePaise, selectedItem.unitSymbol, {
                              tone: 'out',
                              selected: isSelected,
                            })
                          : renderSectionSubCells(0, 0, 0, selectedItem.unitSymbol, {
                              hideZeroQty: true,
                              selected: isSelected,
                            })}
                        {renderSectionSubCells(
                          tx.runningQty,
                          tx.runningAvgRatePaise,
                          tx.runningValuePaise,
                          selectedItem.unitSymbol,
                          { bold: true, tone: 'closing', selected: isSelected }
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
              <tfoot>
                {(() => {
                  const totInQty = voucherRegister.txs
                    .filter((t) => t.direction === 'in')
                    .reduce((s, t) => s + t.qty, 0);
                  const totInVal = voucherRegister.txs
                    .filter((t) => t.direction === 'in')
                    .reduce((s, t) => s + t.valuePaise, 0);
                  const totOutQty = voucherRegister.txs
                    .filter((t) => t.direction === 'out')
                    .reduce((s, t) => s + t.qty, 0);
                  const totOutVal = voucherRegister.txs
                    .filter((t) => t.direction === 'out')
                    .reduce((s, t) => s + t.valuePaise, 0);
                  const last = voucherRegister.txs[voucherRegister.txs.length - 1];
                  return (
                    <tr className="bg-[var(--sa-surface-alt)] border-t-2 border-[var(--sa-border-strong)] font-bold text-[13px]">
                      <td
                        colSpan={5}
                        className="px-3 py-2 border-b-[3px] border-double border-b-[var(--sa-border-strong)] uppercase"
                      >
                        Closing Total ({voucherRegister.txs.length} voucher
                        {voucherRegister.txs.length === 1 ? '' : 's'})
                      </td>
                      {renderTotalSubCells(
                        totInQty,
                        totInVal,
                        selectedItem.unitSymbol,
                        cols.rates,
                        cols.values,
                        'in',
                        fmt
                      )}
                      {renderTotalSubCells(
                        totOutQty,
                        totOutVal,
                        selectedItem.unitSymbol,
                        cols.rates,
                        cols.values,
                        'out',
                        fmt
                      )}
                      {renderTotalSubCells(
                        last ? last.runningQty : voucherRegister.openingQty,
                        last ? last.runningValuePaise : voucherRegister.openingValuePaise,
                        selectedItem.unitSymbol,
                        cols.rates,
                        cols.values,
                        'closing',
                        fmt
                      )}
                    </tr>
                  );
                })()}
              </tfoot>
            </table>
          </div>
        )}

        {/* Classic Bottom Key Hint Strip */}
        <div className="px-3 py-1.5 bg-[var(--sa-surface-alt)] border-t border-[var(--sa-border)] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[var(--sa-muted)] no-print">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
            <span>
              <strong className="text-[var(--sa-text)]">↑/↓</strong> Navigate
            </span>
            <span>
              <strong className="text-[var(--sa-text)]">Enter</strong>{' '}
              {viewMode === 'summary'
                ? 'Expand / Item Monthly'
                : viewMode === 'item_monthly'
                ? 'View Vouchers'
                : 'Open Voucher'}
            </span>
            <span>
              <strong className="text-[var(--sa-text)]">Esc</strong> Back
            </span>
            <span>
              <strong className="text-[var(--sa-text)]">Alt+F5</strong> Condensed / Detailed
            </span>
            <span>
              <strong className="text-[var(--sa-text)]">F12</strong> Configure
            </span>
          </div>
          <div>Valuation: Weighted Average Cost</div>
        </div>
      </div>
    </div>
  );
}

function SubHeaderCells({ showRate, showValue }: { showRate: boolean; showValue: boolean }) {
  return (
    <>
      <th className="px-2 py-1 text-right border-l border-[var(--sa-border-strong)] whitespace-nowrap">
        Quantity
      </th>
      {showRate && <th className="px-2 py-1 text-right whitespace-nowrap">Rate</th>}
      {showValue && <th className="px-2 py-1 text-right whitespace-nowrap">Value</th>}
    </>
  );
}

function renderTotalSubCells(
  qty: number,
  valuePaise: number,
  unit: string | null,
  showRate: boolean,
  showValue: boolean,
  tone: 'normal' | 'in' | 'out' | 'closing',
  fmt: (paise: number, showSymbol?: boolean) => string
) {
  const toneCls =
    tone === 'in'
      ? 'text-[#095e54] dark:text-[#5eead4]'
      : tone === 'out'
      ? 'text-[#9b2226] dark:text-[#f87171]'
      : 'text-[var(--sa-text)]';
  return (
    <>
      <td
        className={`px-2 py-2 text-right font-mono tabular-nums whitespace-nowrap border-l border-[var(--sa-border)] border-b-[3px] border-double border-b-[var(--sa-border-strong)] ${toneCls}`}
      >
        {unit === null ? '' : formatQty(qty, unit || undefined)}
      </td>
      {showRate && (
        <td className="px-2 py-2 border-b-[3px] border-double border-b-[var(--sa-border-strong)]" />
      )}
      {showValue && (
        <td
          className={`px-2 py-2 text-right font-mono tabular-nums whitespace-nowrap border-b-[3px] border-double border-b-[var(--sa-border-strong)] ${toneCls}`}
        >
          {fmt(valuePaise, true)}
        </td>
      )}
    </>
  );
}
