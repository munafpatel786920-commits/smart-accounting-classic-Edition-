import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Cpu,
  FileSpreadsheet,
  Landmark,
  PackageX,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { Company, CompanyDataset, Voucher } from '../types/accounting';
import { computeLedgerBalances, computeStockSummary } from '../utils/accountingEngine';
import { isGroupDescendant } from '../utils/constants';
import { exportRowsToExcel } from '../utils/exportUtils';
import {
  addMonthsIsoLocal,
  formatDateDisplay,
  formatMoney,
  todayIso as getTodayIso,
  toMinor,
} from '../utils/money';

interface SerialRecord {
  id: string;
  stockItemId: string;
  stockItemName: string;
  serialNo: string;
  status: 'In Stock' | 'Sold' | 'Warranty Claim' | 'Returned';
  purchaseDate: string;
  warrantyMonths: number;
  partyName: string;
  invoiceRef: string;
  notes: string;
}

interface AssetDepConfig {
  method: 'WDV' | 'SLM';
  ratePct: number;
  salvageRupees: number;
  purchaseDate: string;
}

const SERIAL_KEY = (cid: string) => `sa_serial_imei_${cid}`;
const ASSET_CFG_KEY = (cid: string) => `sa_asset_dep_cfg_${cid}`;

function loadSerials(cid: string): SerialRecord[] {
  try {
    const raw = localStorage.getItem(SERIAL_KEY(cid));
    return raw ? (JSON.parse(raw) as SerialRecord[]) : [];
  } catch {
    return [];
  }
}

function saveSerials(cid: string, list: SerialRecord[]): void {
  try {
    localStorage.setItem(SERIAL_KEY(cid), JSON.stringify(list));
  } catch {
    // ignore storage errors
  }
}

function loadAssetCfgs(cid: string): Record<string, AssetDepConfig> {
  try {
    const raw = localStorage.getItem(ASSET_CFG_KEY(cid));
    return raw ? (JSON.parse(raw) as Record<string, AssetDepConfig>) : {};
  } catch {
    return {};
  }
}

function saveAssetCfgs(cid: string, map: Record<string, AssetDepConfig>): void {
  try {
    localStorage.setItem(ASSET_CFG_KEY(cid), JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

function addMonthsIso(iso: string, months: number): string {
  return addMonthsIsoLocal(iso, months);
}

interface InventoryAssetsScreenProps {
  company: Company;
  dataset: CompanyDataset;
  periodFrom: string;
  periodTo: string;
  onSaveVoucher: (voucher: Voucher) => Promise<void>;
  onNotify: (msg: string) => void;
  onBack: () => void;
}

export function InventoryAssetsScreen({
  company,
  dataset,
  periodFrom,
  periodTo,
  onSaveVoucher,
  onNotify,
  onBack,
}: InventoryAssetsScreenProps) {
  const todayIso = getTodayIso();
  const [tab, setTab] = useState<'alerts' | 'serials' | 'assets'>('alerts');
  const [search, setSearch] = useState('');
  const [expiryHorizonDays, setExpiryHorizonDays] = useState(90);
  const [alertView, setAlertView] = useState<'low_stock' | 'expiry'>('low_stock');

  // Serial / IMEI state
  const [serials, setSerials] = useState<SerialRecord[]>(() => loadSerials(company.id));
  const [serialFilter, setSerialFilter] = useState<'All' | SerialRecord['status']>('All');
  const [showAddSerial, setShowAddSerial] = useState(false);
  const [newSerialItemId, setNewSerialItemId] = useState(dataset.stockItems[0]?.id || '');
  const [newSerialBulk, setNewSerialBulk] = useState('');
  const [newSerialDate, setNewSerialDate] = useState(todayIso);
  const [newSerialWarranty, setNewSerialWarranty] = useState(12);
  const [newSerialStatus, setNewSerialStatus] = useState<SerialRecord['status']>('In Stock');
  const [newSerialParty, setNewSerialParty] = useState('');
  const [newSerialInv, setNewSerialInv] = useState('');

  // Fixed Assets & Depreciation state
  const [assetCfgs, setAssetCfgs] = useState<Record<string, AssetDepConfig>>(() =>
    loadAssetCfgs(company.id)
  );
  const [postingDep, setPostingDep] = useState(false);
  const [depDate, setDepDate] = useState(periodTo || todayIso);

  const expenseLedgers = useMemo(
    () =>
      dataset.ledgers.filter((l) =>
        isGroupDescendant(l.underGroupId, 'grp_indirect_exp', dataset.groups)
      ),
    [dataset]
  );
  const [depExpenseLedgerId, setDepExpenseLedgerId] = useState(() => {
    const match = expenseLedgers.find((l) => l.name.toLowerCase().includes('deprec'));
    return match?.id || expenseLedgers[0]?.id || '';
  });

  const fmt = (p: number) =>
    formatMoney(p, {
      symbol: company.currencySymbol,
      decimals: company.decimalPlaces,
      showZero: true,
    });

  // 1. Low Stock & Expiry Alerts
  const stockSummary = useMemo(
    () => computeStockSummary(dataset, periodFrom || company.fyStart, periodTo || company.fyEnd),
    [dataset, periodFrom, periodTo, company.fyStart, company.fyEnd]
  );

  const lowStockRows = useMemo(() => {
    return stockSummary
      .map((s) => {
        const reorder = Math.max(s.item.reorderLevel || 0, s.item.minStock || 0);
        const shortfall = Math.max(0, reorder - s.closingQty);
        const estCost = Math.round(shortfall * (s.item.purchaseRatePaise || s.closingRatePaise || 0));
        const isCritical = s.closingQty <= 0;
        const isLow = reorder > 0 && s.closingQty <= reorder;
        return { s, reorder, shortfall, estCost, isCritical, isLow };
      })
      .filter((r) => {
        if (search.trim()) {
          const q = search.toLowerCase();
          if (
            !r.s.item.name.toLowerCase().includes(q) &&
            !(r.s.item.sku || '').toLowerCase().includes(q)
          ) {
            return false;
          }
        }
        return r.isLow || r.isCritical;
      })
      .sort((a, b) => Number(b.isCritical) - Number(a.isCritical) || b.shortfall - a.shortfall);
  }, [stockSummary, search]);

  const expiryRows = useMemo(() => {
    const todayMs = new Date(todayIso + 'T00:00:00').getTime();
    const items: Array<{
      key: string;
      itemName: string;
      batchNo: string;
      expiryDate: string;
      qty: number;
      unit: string;
      source: string;
      daysLeft: number;
      status: 'expired' | 'critical' | 'soon' | 'safe';
    }> = [];
    const seen = new Set<string>();

    for (const it of dataset.stockItems) {
      if (!it.expiryDate) continue;
      const ms = new Date(it.expiryDate + 'T00:00:00').getTime();
      const daysLeft = Math.round((ms - todayMs) / 86400000);
      const sum = stockSummary.find((x) => x.item.id === it.id);
      const key = `${it.id}_${it.batchNo || 'default'}_${it.expiryDate}`;
      seen.add(key);
      items.push({
        key,
        itemName: it.name,
        batchNo: it.batchNo || '—',
        expiryDate: it.expiryDate,
        qty: sum ? sum.closingQty : it.openingQty,
        unit: it.unitSymbol,
        source: 'Item Master',
        daysLeft,
        status: daysLeft < 0 ? 'expired' : daysLeft <= 30 ? 'critical' : daysLeft <= expiryHorizonDays ? 'soon' : 'safe',
      });
    }

    for (const v of dataset.vouchers) {
      if (v.isCancelled || v.isOptional) continue;
      for (const l of v.inventoryLines || []) {
        if (!l.expiryDate) continue;
        const key = `${l.stockItemId}_${l.batchNo || 'default'}_${l.expiryDate}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const ms = new Date(l.expiryDate + 'T00:00:00').getTime();
        const daysLeft = Math.round((ms - todayMs) / 86400000);
        items.push({
          key,
          itemName: l.stockItemName,
          batchNo: l.batchNo || '—',
          expiryDate: l.expiryDate,
          qty: l.quantity,
          unit: l.unitSymbol,
          source: `${v.voucherType} #${v.voucherNo}`,
          daysLeft,
          status: daysLeft < 0 ? 'expired' : daysLeft <= 30 ? 'critical' : daysLeft <= expiryHorizonDays ? 'soon' : 'safe',
        });
      }
    }

    return items
      .filter((x) => {
        if (x.daysLeft > expiryHorizonDays) return false;
        if (search.trim()) {
          const q = search.toLowerCase();
          return x.itemName.toLowerCase().includes(q) || x.batchNo.toLowerCase().includes(q);
        }
        return true;
      })
      .sort((a, b) => a.daysLeft - b.daysLeft);
  }, [dataset.stockItems, dataset.vouchers, stockSummary, todayIso, expiryHorizonDays, search]);

  // 2. Fixed Assets & Depreciation calculation
  const assetRows = useMemo(() => {
    const bals = computeLedgerBalances(dataset, '1900-01-01', periodTo || todayIso);
    return bals
      .filter((b) => isGroupDescendant(b.ledger.underGroupId, 'grp_fixed_assets', dataset.groups))
      .map((b) => {
        const grossPaise = Math.max(0, b.closingSignedDr);
        const lower = b.ledger.name.toLowerCase();
        const defaultRate =
          lower.includes('comput') || lower.includes('laptop') || lower.includes('software')
            ? 40
            : lower.includes('furnit') || lower.includes('fixture')
            ? 10
            : lower.includes('build')
            ? 10
            : 15;
        const cfg: AssetDepConfig = assetCfgs[b.ledger.id] || {
          method: 'WDV',
          ratePct: defaultRate,
          salvageRupees: 0,
          purchaseDate: company.booksBegin || company.fyStart,
        };
        const salvagePaise = toMinor(String(cfg.salvageRupees || 0));
        const depreciable = Math.max(0, grossPaise - salvagePaise);
        const annualDepPaise =
          cfg.method === 'SLM'
            ? Math.round((depreciable * cfg.ratePct) / 100)
            : Math.round((grossPaise * cfg.ratePct) / 100);
        const monthlyDepPaise = Math.round(annualDepPaise / 12);
        const closingWdvPaise = Math.max(0, grossPaise - annualDepPaise);
        return {
          ledger: b.ledger,
          grossPaise,
          cfg,
          annualDepPaise,
          monthlyDepPaise,
          closingWdvPaise,
        };
      });
  }, [dataset, periodTo, todayIso, assetCfgs, company.booksBegin, company.fyStart]);

  const totalAnnualDepPaise = assetRows.reduce((s, r) => s + r.annualDepPaise, 0);

  const updateAssetCfg = (ledgerId: string, patch: Partial<AssetDepConfig>, fallback: AssetDepConfig) => {
    const next = {
      ...assetCfgs,
      [ledgerId]: { ...fallback, ...(assetCfgs[ledgerId] || {}), ...patch },
    };
    setAssetCfgs(next);
    saveAssetCfgs(company.id, next);
  };

  const handlePostDepreciationJournal = async () => {
    const expLedger = dataset.ledgers.find((l) => l.id === depExpenseLedgerId);
    const activeAssets = assetRows.filter((r) => r.annualDepPaise > 0);
    if (!expLedger) {
      onNotify('Select a Depreciation Expense ledger (under Indirect Expenses).');
      return;
    }
    if (activeAssets.length === 0) {
      onNotify('No Fixed Assets with positive balance found.');
      return;
    }
    setPostingDep(true);
    try {
      const total = activeAssets.reduce((s, r) => s + r.annualDepPaise, 0);
      const baseDepNo = `DEP-${depDate.slice(0, 7).replace('-', '')}`;
      const existingDepNos = new Set(dataset.vouchers.map((vx) => vx.voucherNo));
      let depNo = baseDepNo;
      let depSuffix = 2;
      while (existingDepNos.has(depNo)) {
        depNo = `${baseDepNo}-${depSuffix++}`;
      }
      const voucher: Voucher = {
        id: `vch_dep_${Date.now()}`,
        companyId: company.id,
        createdBy: '',
        voucherType: 'Journal',
        voucherNo: depNo,
        date: depDate,
        mode: 'accounting',
        entryMode: 'double',
        isOptional: false,
        isCancelled: false,
        totalDebitPaise: total,
        totalCreditPaise: total,
        narration: `Annual depreciation entry posted for ${activeAssets.length} fixed asset(s)`,
        entries: [
          {
            ledgerId: expLedger.id,
            ledgerName: expLedger.name,
            drCr: 'Dr',
            amountPaise: total,
          },
          ...activeAssets.map((r) => ({
            ledgerId: r.ledger.id,
            ledgerName: r.ledger.name,
            drCr: 'Cr' as const,
            amountPaise: r.annualDepPaise,
            narration: `${r.cfg.method} @ ${r.cfg.ratePct}%`,
          })),
        ],
      };
      await onSaveVoucher(voucher);
      onNotify(`Posted Depreciation Journal (${fmt(total)}) on ${depDate}.`);
    } catch (e) {
      onNotify(e instanceof Error ? e.message : 'Failed to post depreciation voucher.');
    } finally {
      setPostingDep(false);
    }
  };

  // Serial Handlers
  const filteredSerials = useMemo(() => {
    return serials.filter((s) => {
      if (serialFilter !== 'All' && s.status !== serialFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          s.serialNo.toLowerCase().includes(q) ||
          s.stockItemName.toLowerCase().includes(q) ||
          s.partyName.toLowerCase().includes(q) ||
          s.invoiceRef.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [serials, serialFilter, search]);

  const handleAddSerials = () => {
    const item = dataset.stockItems.find((i) => i.id === newSerialItemId);
    const lines = newSerialBulk
      .split(/[\n,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!item || lines.length === 0) {
      onNotify('Select a Stock Item and enter at least one Serial / IMEI number.');
      return;
    }
    const added: SerialRecord[] = lines.map((sn, idx) => ({
      id: `ser_${Date.now()}_${idx}`,
      stockItemId: item.id,
      stockItemName: item.name,
      serialNo: sn.toUpperCase(),
      status: newSerialStatus,
      purchaseDate: newSerialDate,
      warrantyMonths: Number(newSerialWarranty) || 0,
      partyName: newSerialParty.trim(),
      invoiceRef: newSerialInv.trim(),
      notes: '',
    }));
    const next = [...added, ...serials];
    setSerials(next);
    saveSerials(company.id, next);
    setNewSerialBulk('');
    setNewSerialParty('');
    setNewSerialInv('');
    setShowAddSerial(false);
    onNotify(`Added ${added.length} serial / IMEI record(s) for ${item.name}.`);
  };

  const handleUpdateSerialStatus = (id: string, status: SerialRecord['status']) => {
    const next = serials.map((s) => (s.id === id ? { ...s, status } : s));
    setSerials(next);
    saveSerials(company.id, next);
  };

  const handleDeleteSerial = (id: string) => {
    const next = serials.filter((s) => s.id !== id);
    setSerials(next);
    saveSerials(company.id, next);
  };

  const handleExportCurrent = () => {
    if (tab === 'alerts' && alertView === 'low_stock') {
      exportRowsToExcel(
        lowStockRows.map((r) => ({
          Item: r.s.item.name,
          SKU: r.s.item.sku || '',
          ClosingQty: r.s.closingQty,
          Unit: r.s.item.unitSymbol,
          ReorderLevel: r.reorder,
          Shortfall: r.shortfall,
          EstReorderCost: Number((r.estCost / 100).toFixed(2)),
        })),
        'Low_Stock',
        `Low_Stock_Alerts_${todayIso}`
      );
    } else if (tab === 'alerts' && alertView === 'expiry') {
      exportRowsToExcel(
        expiryRows.map((r) => ({
          Item: r.itemName,
          Batch: r.batchNo,
          ExpiryDate: r.expiryDate,
          DaysLeft: r.daysLeft,
          Qty: r.qty,
          Unit: r.unit,
          Status: r.status.toUpperCase(),
          Source: r.source,
        })),
        'Expiry_Alerts',
        `Expiry_Alerts_${todayIso}`
      );
    } else if (tab === 'serials') {
      exportRowsToExcel(
        filteredSerials.map((s) => ({
          SerialIMEI: s.serialNo,
          Item: s.stockItemName,
          Status: s.status,
          Date: s.purchaseDate,
          WarrantyExpiry: s.warrantyMonths > 0 ? addMonthsIso(s.purchaseDate, s.warrantyMonths) : '—',
          Party: s.partyName,
          InvoiceRef: s.invoiceRef,
        })),
        'Serial_IMEI',
        `Serial_IMEI_Registry_${todayIso}`
      );
    } else {
      exportRowsToExcel(
        assetRows.map((r) => ({
          AssetLedger: r.ledger.name,
          Method: r.cfg.method,
          RatePct: r.cfg.ratePct,
          GrossBlock: Number((r.grossPaise / 100).toFixed(2)),
          AnnualDepreciation: Number((r.annualDepPaise / 100).toFixed(2)),
          MonthlyDepreciation: Number((r.monthlyDepPaise / 100).toFixed(2)),
          ClosingWDV: Number((r.closingWdvPaise / 100).toFixed(2)),
        })),
        'Depreciation',
        `Fixed_Asset_Depreciation_${depDate}`
      );
    }
    onNotify('Exported report to Excel.');
  };

  return (
    <div className="p-3 sm:p-4 space-y-3 w-full">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--sa-border-strong)]">
        <div className="flex items-center gap-2.5">
          <button type="button" onClick={onBack} className="sa-btn py-1 px-2">
            <ArrowLeft className="w-3.5 h-3.5" />
          </button>
          <div>
            <h1 className="font-display text-[17px] font-bold text-[var(--sa-text)]">
              Inventory Alerts, Serial / IMEI &amp; Fixed Assets
            </h1>
            <p className="text-[12px] text-[var(--sa-muted)]">
              Reorder alerts, batch expiry watch, warranty serial/IMEI tracking &amp; WDV/SLM depreciation schedule
            </p>
          </div>
        </div>
        <div className="inline-flex border border-[var(--sa-border-strong)] rounded-[2px] bg-[var(--sa-surface-alt)] p-0.5">
          <button
            type="button"
            onClick={() => setTab('alerts')}
            className={`px-3 py-1 text-[12.5px] font-semibold rounded-[2px] cursor-pointer whitespace-nowrap ${
              tab === 'alerts' ? 'bg-[var(--sa-navy)] text-white' : 'text-[var(--sa-muted)]'
            }`}
          >
            Stock &amp; Expiry Alerts
          </button>
          <button
            type="button"
            onClick={() => setTab('serials')}
            className={`px-3 py-1 text-[12.5px] font-semibold rounded-[2px] cursor-pointer whitespace-nowrap ${
              tab === 'serials' ? 'bg-[var(--sa-navy)] text-white' : 'text-[var(--sa-muted)]'
            }`}
          >
            Serial / IMEI ({serials.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('assets')}
            className={`px-3 py-1 text-[12.5px] font-semibold rounded-[2px] cursor-pointer whitespace-nowrap ${
              tab === 'assets' ? 'bg-[var(--sa-navy)] text-white' : 'text-[var(--sa-muted)]'
            }`}
          >
            Fixed Assets &amp; Dep.
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <div className="sa-card px-3 py-2">
          <div className="text-[11px] uppercase tracking-wider text-[var(--sa-muted)] font-semibold">
            Low / Out of Stock
          </div>
          <div className="text-[18px] font-mono font-bold text-[var(--sa-danger)] flex items-center gap-1.5">
            <PackageX className="w-4 h-4" /> {lowStockRows.length}
          </div>
        </div>
        <div className="sa-card px-3 py-2">
          <div className="text-[11px] uppercase tracking-wider text-[var(--sa-muted)] font-semibold">
            Expiring (&le; {expiryHorizonDays}d)
          </div>
          <div className="text-[18px] font-mono font-bold text-amber-700 dark:text-amber-400 flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4" /> {expiryRows.length}
          </div>
        </div>
        <div className="sa-card px-3 py-2">
          <div className="text-[11px] uppercase tracking-wider text-[var(--sa-muted)] font-semibold">
            Tracked Serials / IMEI
          </div>
          <div className="text-[18px] font-mono font-bold text-[var(--sa-text)] flex items-center gap-1.5">
            <Cpu className="w-4 h-4" /> {serials.filter((s) => s.status === 'In Stock').length} in stock
          </div>
        </div>
        <div className="sa-card px-3 py-2">
          <div className="text-[11px] uppercase tracking-wider text-[var(--sa-muted)] font-semibold">
            Annual Depreciation
          </div>
          <div className="text-[18px] font-mono font-bold text-[var(--sa-accent-text)] flex items-center gap-1.5">
            <Landmark className="w-4 h-4" /> {fmt(totalAnnualDepPaise)}
          </div>
        </div>
      </div>

      {/* Controls Bar */}
      <div className="sa-card p-2.5 flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--sa-muted)]" />
          <input
            className="sa-input w-full pl-8"
            placeholder={
              tab === 'serials'
                ? 'Search Serial / IMEI, item, party or invoice...'
                : 'Search item, batch or asset...'
            }
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        {tab === 'alerts' && (
          <>
            <select
              className="sa-input"
              value={alertView}
              onChange={(e) => setAlertView(e.target.value as 'low_stock' | 'expiry')}
            >
              <option value="low_stock">Low Stock / Reorder Report</option>
              <option value="expiry">Batch Expiry Alert Report</option>
            </select>
            {alertView === 'expiry' && (
              <select
                className="sa-input"
                value={expiryHorizonDays}
                onChange={(e) => setExpiryHorizonDays(Number(e.target.value))}
              >
                <option value={30}>Next 30 Days</option>
                <option value={60}>Next 60 Days</option>
                <option value={90}>Next 90 Days</option>
                <option value={180}>Next 180 Days</option>
              </select>
            )}
          </>
        )}
        {tab === 'serials' && (
          <>
            <select
              className="sa-input"
              value={serialFilter}
              onChange={(e) => setSerialFilter(e.target.value as 'All' | SerialRecord['status'])}
            >
              <option value="All">All Status</option>
              <option value="In Stock">In Stock</option>
              <option value="Sold">Sold</option>
              <option value="Warranty Claim">Warranty Claim</option>
              <option value="Returned">Returned</option>
            </select>
            <button type="button" onClick={() => setShowAddSerial(true)} className="sa-btn-primary">
              <Plus className="w-3.5 h-3.5" />
              <span>Add Serial / IMEI</span>
            </button>
          </>
        )}
        {tab === 'assets' && (
          <>
            <select
              className="sa-input max-w-[210px]"
              value={depExpenseLedgerId}
              onChange={(e) => setDepExpenseLedgerId(e.target.value)}
              title="Depreciation Expense Ledger"
            >
              {expenseLedgers.map((l) => (
                <option key={l.id} value={l.id}>
                  Dr: {l.name}
                </option>
              ))}
            </select>
            <input
              type="date"
              className="sa-input"
              value={depDate}
              onChange={(e) => setDepDate(e.target.value)}
            />
            <button
              type="button"
              disabled={postingDep}
              onClick={() => void handlePostDepreciationJournal()}
              className="sa-btn-primary"
            >
              {postingDep ? 'Posting...' : 'Post Dep. Journal'}
            </button>
          </>
        )}
        <button type="button" onClick={handleExportCurrent} className="sa-btn">
          <FileSpreadsheet className="w-3.5 h-3.5" />
          <span>Excel</span>
        </button>
      </div>

      {/* TAB 1: ALERTS */}
      {tab === 'alerts' && alertView === 'low_stock' && (
        <div className="sa-card overflow-x-auto">
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] text-[var(--sa-text-secondary)]">
                <th className="px-3 py-2 text-left">Stock Item</th>
                <th className="px-3 py-2 text-right">Closing Qty</th>
                <th className="px-3 py-2 text-right">Reorder Level</th>
                <th className="px-3 py-2 text-right">Shortfall</th>
                <th className="px-3 py-2 text-right">Est. Order Cost</th>
                <th className="px-3 py-2 text-left">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--sa-border)]">
              {lowStockRows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-8 text-center text-[var(--sa-muted)]">
                    All stock items are above reorder level! Set Reorder Level on Stock Item masters to track low stock.
                  </td>
                </tr>
              ) : (
                lowStockRows.map((r) => (
                  <tr key={r.s.item.id} className="hover:bg-[var(--sa-surface-hover)]">
                    <td className="px-3 py-2">
                      <div className="font-medium text-[var(--sa-text)]">{r.s.item.name}</div>
                      {r.s.item.sku && (
                        <div className="text-[11px] font-mono text-[var(--sa-muted)]">
                          SKU: {r.s.item.sku}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold">
                      {r.s.closingQty} {r.s.item.unitSymbol}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                      {r.reorder} {r.s.item.unitSymbol}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold text-[var(--sa-danger)]">
                      {r.shortfall > 0 ? `${r.shortfall} ${r.s.item.unitSymbol}` : '—'}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                      {r.estCost > 0 ? fmt(r.estCost) : '—'}
                    </td>
                    <td className="px-3 py-2">
                      {r.isCritical ? (
                        <span className="text-[11.5px] font-semibold text-[var(--sa-danger)]">
                          Out of Stock
                        </span>
                      ) : (
                        <span className="text-[11.5px] font-semibold text-amber-700 dark:text-amber-400">
                          Reorder Needed
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'alerts' && alertView === 'expiry' && (
        <div className="sa-card overflow-x-auto">
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] text-[var(--sa-text-secondary)]">
                <th className="px-3 py-2 text-left">Stock Item</th>
                <th className="px-3 py-2 text-left">Batch No</th>
                <th className="px-3 py-2 text-left">Expiry Date</th>
                <th className="px-3 py-2 text-right">Days Left</th>
                <th className="px-3 py-2 text-right">Qty</th>
                <th className="px-3 py-2 text-left">Source / Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--sa-border)]">
              {expiryRows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-8 text-center text-[var(--sa-muted)]">
                    No batches expiring within the next {expiryHorizonDays} days.
                  </td>
                </tr>
              ) : (
                expiryRows.map((r) => (
                  <tr key={r.key} className="hover:bg-[var(--sa-surface-hover)]">
                    <td className="px-3 py-2 font-medium">{r.itemName}</td>
                    <td className="px-3 py-2 font-mono">{r.batchNo}</td>
                    <td className="px-3 py-2 font-mono">
                      {formatDateDisplay(r.expiryDate, company.dateFormat)}
                    </td>
                    <td
                      className={`px-3 py-2 text-right font-mono font-semibold ${
                        r.daysLeft < 0
                          ? 'text-[var(--sa-danger)]'
                          : r.daysLeft <= 30
                          ? 'text-amber-700 dark:text-amber-400'
                          : ''
                      }`}
                    >
                      {r.daysLeft < 0 ? `${Math.abs(r.daysLeft)}d expired` : `${r.daysLeft}d`}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                      {r.qty} {r.unit}
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={`text-[11.5px] font-semibold ${
                          r.status === 'expired'
                            ? 'text-[var(--sa-danger)]'
                            : r.status === 'critical'
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-[var(--sa-muted)]'
                        }`}
                      >
                        {r.status === 'expired' ? 'EXPIRED' : r.status === 'critical' ? 'Expiring Soon' : 'Watch'}
                      </span>
                      <div className="text-[11px] text-[var(--sa-muted)]">{r.source}</div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* TAB 2: SERIAL / IMEI */}
      {tab === 'serials' && (
        <div className="sa-card overflow-x-auto">
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] text-[var(--sa-text-secondary)]">
                <th className="px-3 py-2 text-left">Serial / IMEI No</th>
                <th className="px-3 py-2 text-left">Stock Item</th>
                <th className="px-3 py-2 text-left">Date / Warranty</th>
                <th className="px-3 py-2 text-left">Party / Invoice</th>
                <th className="px-3 py-2 text-left">Status</th>
                <th className="px-3 py-2 text-right">Remove</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--sa-border)]">
              {filteredSerials.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-8 text-center text-[var(--sa-muted)]">
                    No serial / IMEI records yet. Click <strong>Add Serial / IMEI</strong> to add single or bulk numbers.
                  </td>
                </tr>
              ) : (
                filteredSerials.map((s) => (
                  <tr key={s.id} className="hover:bg-[var(--sa-surface-hover)]">
                    <td className="px-3 py-2 font-mono font-bold text-[var(--sa-navy)] dark:text-[var(--sa-primary)]">
                      {s.serialNo}
                    </td>
                    <td className="px-3 py-2 font-medium">{s.stockItemName}</td>
                    <td className="px-3 py-2 font-mono text-[12px]">
                      <div>{formatDateDisplay(s.purchaseDate, company.dateFormat)}</div>
                      {s.warrantyMonths > 0 && (
                        <div className="text-[11px] text-[var(--sa-muted)]">
                          Wty till {formatDateDisplay(addMonthsIso(s.purchaseDate, s.warrantyMonths), company.dateFormat)}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2 text-[12px]">
                      <div>{s.partyName || '—'}</div>
                      {s.invoiceRef && <div className="text-[11px] font-mono text-[var(--sa-muted)]">{s.invoiceRef}</div>}
                    </td>
                    <td className="px-3 py-2">
                      <select
                        className="sa-input py-0.5 text-[12px]"
                        value={s.status}
                        onChange={(e) =>
                          handleUpdateSerialStatus(s.id, e.target.value as SerialRecord['status'])
                        }
                      >
                        <option value="In Stock">In Stock</option>
                        <option value="Sold">Sold</option>
                        <option value="Warranty Claim">Warranty Claim</option>
                        <option value="Returned">Returned</option>
                      </select>
                    </td>
                    <td className="px-3 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => handleDeleteSerial(s.id)}
                        className="sa-btn py-1 px-2 text-[var(--sa-danger)]"
                        title="Delete record"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* TAB 3: FIXED ASSETS & DEPRECIATION */}
      {tab === 'assets' && (
        <div className="sa-card overflow-x-auto">
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] text-[var(--sa-text-secondary)]">
                <th className="px-3 py-2 text-left">Fixed Asset Ledger</th>
                <th className="px-3 py-2 text-right">Gross Block / WDV</th>
                <th className="px-3 py-2 text-center">Method</th>
                <th className="px-3 py-2 text-right">Rate %</th>
                <th className="px-3 py-2 text-right">Monthly Dep.</th>
                <th className="px-3 py-2 text-right">Annual Dep.</th>
                <th className="px-3 py-2 text-right">Closing WDV</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--sa-border)]">
              {assetRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-8 text-center text-[var(--sa-muted)]">
                    No ledgers found under <strong>Fixed Assets</strong> group. Create one in Masters to calculate depreciation.
                  </td>
                </tr>
              ) : (
                assetRows.map((r) => (
                  <tr key={r.ledger.id} className="hover:bg-[var(--sa-surface-hover)]">
                    <td className="px-3 py-2 font-medium text-[var(--sa-text)]">{r.ledger.name}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold">
                      {fmt(r.grossPaise)}
                    </td>
                    <td className="px-3 py-2 text-center">
                      <select
                        className="sa-input py-0.5 text-[12px]"
                        value={r.cfg.method}
                        onChange={(e) =>
                          updateAssetCfg(
                            r.ledger.id,
                            { method: e.target.value as 'WDV' | 'SLM' },
                            r.cfg
                          )
                        }
                      >
                        <option value="WDV">WDV</option>
                        <option value="SLM">SLM</option>
                      </select>
                    </td>
                    <td className="px-3 py-2 text-right">
                      <input
                        type="number"
                        min="0"
                        max="100"
                        step="0.5"
                        className="sa-input w-16 font-mono text-right py-0.5 text-[12px]"
                        value={r.cfg.ratePct}
                        onChange={(e) =>
                          updateAssetCfg(
                            r.ledger.id,
                            { ratePct: Math.max(0, Math.min(100, Number(e.target.value) || 0)) },
                            r.cfg
                          )
                        }
                      />
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-[var(--sa-muted)]">
                      {fmt(r.monthlyDepPaise)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold text-amber-700 dark:text-amber-400">
                      {fmt(r.annualDepPaise)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums font-bold">
                      {fmt(r.closingWdvPaise)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Add Serial / IMEI Modal */}
      {showAddSerial && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/55 flex items-center justify-center p-4"
          onClick={() => setShowAddSerial(false)}
        >
          <div
            className="w-full max-w-md bg-[var(--sa-surface)] border border-[var(--sa-border-strong)] rounded-[3px] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-[var(--sa-navy)] text-white px-4 py-2.5 flex items-center justify-between">
              <span className="font-display font-bold text-[14px]">Add Serial / IMEI Numbers</span>
              <button
                type="button"
                onClick={() => setShowAddSerial(false)}
                className="p-0.5 hover:bg-white/15 rounded-[2px] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-2.5">
              <label className="space-y-1 block">
                <span className="sa-form-label">Stock Item *</span>
                <select
                  className="sa-input w-full"
                  value={newSerialItemId}
                  onChange={(e) => setNewSerialItemId(e.target.value)}
                >
                  {dataset.stockItems.map((it) => (
                    <option key={it.id} value={it.id}>
                      {it.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1 block">
                <span className="sa-form-label">Serial / IMEI (one per line or comma separated) *</span>
                <textarea
                  rows={3}
                  className="sa-input w-full font-mono text-[12px]"
                  placeholder="356938035643809&#10;356938035643817"
                  value={newSerialBulk}
                  onChange={(e) => setNewSerialBulk(e.target.value)}
                />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="sa-form-label">Status</span>
                  <select
                    className="sa-input w-full"
                    value={newSerialStatus}
                    onChange={(e) => setNewSerialStatus(e.target.value as SerialRecord['status'])}
                  >
                    <option value="In Stock">In Stock</option>
                    <option value="Sold">Sold</option>
                    <option value="Warranty Claim">Warranty Claim</option>
                    <option value="Returned">Returned</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="sa-form-label">Warranty (Months)</span>
                  <input
                    type="number"
                    min="0"
                    className="sa-input w-full font-mono"
                    value={newSerialWarranty}
                    onChange={(e) => setNewSerialWarranty(Number(e.target.value) || 0)}
                  />
                </label>
                <label className="space-y-1">
                  <span className="sa-form-label">Date</span>
                  <input
                    type="date"
                    className="sa-input w-full"
                    value={newSerialDate}
                    onChange={(e) => setNewSerialDate(e.target.value)}
                  />
                </label>
                <label className="space-y-1">
                  <span className="sa-form-label">Invoice Ref</span>
                  <input
                    className="sa-input w-full font-mono"
                    value={newSerialInv}
                    onChange={(e) => setNewSerialInv(e.target.value)}
                  />
                </label>
              </div>
              <label className="space-y-1 block">
                <span className="sa-form-label">Party / Customer Name</span>
                <input
                  className="sa-input w-full"
                  value={newSerialParty}
                  onChange={(e) => setNewSerialParty(e.target.value)}
                />
              </label>
            </div>
            <div className="px-4 py-2.5 bg-[var(--sa-surface-alt)] border-t border-[var(--sa-border)] flex justify-end gap-2">
              <button type="button" onClick={() => setShowAddSerial(false)} className="sa-btn">
                Cancel
              </button>
              <button type="button" onClick={handleAddSerials} className="sa-btn-primary">
                Save Serials
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
