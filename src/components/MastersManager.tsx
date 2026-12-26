import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Building2,
  ChevronDown,
  ChevronRight,
  Download,
  FileSpreadsheet,
  History,
  Layers,
  Pencil,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import type {
  AccountGroup,
  BomComponent,
  ChequeBookRange,
  Company,
  CompanyDataset,
  DrCr,
  Ledger,
  NatureOfGroup,
  PriceList,
  PriceListSlab,
  StandardRateEntry,
  StockCategory,
  StockGroup,
  StockItem,
  UnitOfMeasure,
  VoucherKind,
} from '../types/accounting';
import { computeGodownSummary } from '../utils/accountingEngine';
import { validateChequeBookRange } from '../utils/chequeLayouts';
import { DEFAULT_GST_RATES, INDIAN_STATES, isGroupDescendant, VOUCHER_TYPES_META } from '../utils/constants';
import { exportRowsToCSV, exportRowsToExcel } from '../utils/exportUtils';
import { matchesCharKey, moveFocusNextOnEnter } from '../utils/keyboard';
import { formatMoney, fromMinor, makeSafeId, toMinor, validateGSTIN, validatePAN } from '../utils/money';
import { sanitizeRateHistory, sortRateHistory } from '../utils/stockPriceHistory';
import { DesktopContextMenu, SortableTh, type ContextMenuItem } from './DesktopControls';
import { MultiLedgerSheet } from './MultiLedgerSheet';
import { SmartConfirmDialog } from './SmartDialogs';

export type MasterTab =
  | 'ledgers'
  | 'groups'
  | 'voucherTypes'
  | 'stockItems'
  | 'stockGroups'
  | 'stockCategories'
  | 'units'
  | 'godowns'
  | 'costCategories'
  | 'costCentres'
  | 'currencies'
  | 'priceLists'
  | 'employees'
  | 'payHeads'
  | 'payrollCategories'
  | 'attendanceTypes'
  | 'tdsSections'
  | 'budgets';

const MASTER_TABS: { id: MasterTab; label: string; group: string }[] = [
  { id: 'groups', label: 'Groups', group: 'Accounting' },
  { id: 'ledgers', label: 'Ledgers', group: 'Accounting' },
  { id: 'voucherTypes', label: 'Voucher Types', group: 'Accounting' },
  { id: 'costCentres', label: 'Cost Centres', group: 'Accounting' },
  { id: 'costCategories', label: 'Cost Categories', group: 'Accounting' },
  { id: 'currencies', label: 'Currencies', group: 'Accounting' },
  { id: 'budgets', label: 'Budgets', group: 'Accounting' },
  { id: 'stockGroups', label: 'Stock Groups', group: 'Inventory' },
  { id: 'stockItems', label: 'Stock Items', group: 'Inventory' },
  { id: 'stockCategories', label: 'Stock Categories', group: 'Inventory' },
  { id: 'units', label: 'Units', group: 'Inventory' },
  { id: 'godowns', label: 'Godowns', group: 'Inventory' },
  { id: 'priceLists', label: 'Price Lists', group: 'Inventory' },
  { id: 'employees', label: 'Employees', group: 'Payroll & Tax' },
  { id: 'tdsSections', label: 'Tax Masters', group: 'Payroll & Tax' },
  { id: 'payHeads', label: 'Pay Heads', group: 'Payroll & Tax' },
  { id: 'payrollCategories', label: 'Payroll Categories', group: 'Payroll & Tax' },
  { id: 'attendanceTypes', label: 'Attendance Types', group: 'Payroll & Tax' },
];

type SortKey = 'name' | 'details' | 'value';

interface MastersManagerProps {
  mode: 'create' | 'alter' | 'chart';
  initialTab?: MasterTab;
  autoOpenCreate?: boolean;
  initialMultiLedgerMode?: 'create' | 'alter';
  isActive?: boolean;
  company: Company;
  dataset: CompanyDataset;
  onSaveMaster: (subCol: string, data: Record<string, unknown>, label: string) => Promise<string>;
  onDeleteMaster: (subCol: string, id: string, label: string) => Promise<void>;
  onOpenCompanies?: () => void;
  onBack: () => void;
  onOpenLedgerReport?: (ledgerId: string) => void;
}

function getRowDetailsText(tab: MasterTab, r: Record<string, unknown>): string {
  if (tab === 'ledgers') {
    const chqCount = Array.isArray(r.chequeBooks) ? r.chequeBooks.length : 0;
    return `${String(r.underGroupName || '')}${r.gstin ? ` · GSTIN ${String(r.gstin)}` : ''}${chqCount > 0 ? ` · ${chqCount} Chq Book${chqCount === 1 ? '' : 's'}` : ''}`;
  }
  if (tab === 'groups') {
    return `Under ${String(r.parentGroupName || 'Primary')} · ${String(r.nature || '')}`;
  }
  if (tab === 'stockItems') {
    const bomTag = r.bomEnabled && Array.isArray(r.bomComponents) && r.bomComponents.length > 0
      ? ` · BOM (${r.bomComponents.length})`
      : '';
    return `${String(r.stockGroupName || 'Primary')} · HSN ${String(r.hsnCode || '—')} · GST ${String(r.gstRate || 0)}%${bomTag}`;
  }
  if (tab === 'voucherTypes') {
    return `${String(r.baseType || '')} · Prefix ${String(r.prefix || '')} · ${String(r.numberingMethod || 'automatic')}`;
  }
  if (tab === 'units') return String(r.formalName || '');
  if (tab === 'employees') return `${String(r.code || '')} · ${String(r.designation || '')} · ${String(r.groupName || '')}`;
  if (tab === 'tdsSections') return `${String(r.code || '')} · ${String(r.nature || 'TDS')}`;
  if (tab === 'budgets') return `${String(r.ledgerName || '')} (${String(r.periodStart || '')} to ${String(r.periodEnd || '')})`;
  if (tab === 'currencies') return String(r.formalName || '');
  if (tab === 'priceLists') {
    const slabCount = Array.isArray(r.slabs) ? r.slabs.length : 0;
    const slabLabel = slabCount > 0 ? ` · ${slabCount} slab${slabCount === 1 ? '' : 's'}` : '';
    return `${String(r.stockItemName || '')}${slabLabel} (w.e.f ${String(r.effectiveFrom || '')})`;
  }
  return String(r.parentGroupName || r.categoryName || r.type || r.address || '');
}

function getRowNumericVal(r: Record<string, unknown>): number {
  return Number(
    r.openingBalancePaise ?? r.salesRatePaise ?? r.basicSalaryPaise ?? r.budgetAmountPaise ?? r.ratePaise ?? r.ratePercent ?? 0
  );
}

export function MastersManager({
  mode,
  initialTab = 'ledgers',
  autoOpenCreate = false,
  initialMultiLedgerMode,
  isActive = true,
  company,
  dataset,
  onSaveMaster,
  onDeleteMaster,
  onOpenCompanies,
  onBack,
  onOpenLedgerReport,
}: MastersManagerProps) {
  const [tab, setTab] = useState<MasterTab>(initialTab);
  const [search, setSearch] = useState('');
  const [filterVal, setFilterVal] = useState('ALL');
  const [sortKey, setSortKey] = useState<SortKey>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [selIdx, setSelIdx] = useState(0);
  const [editing, setEditing] = useState<Record<string, unknown> | null>(
    mode === 'create' && autoOpenCreate && !initialMultiLedgerMode ? {} : null
  );
  const [multiLedgerMode, setMultiLedgerMode] = useState<'create' | 'alter' | null>(
    initialMultiLedgerMode ?? null
  );
  const [deleteTarget, setDeleteTarget] = useState<{ subCol: string; id: string; name: string } | null>(null);
  const [notice, setNotice] = useState('');
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; row: Record<string, unknown> } | null>(null);

  const showChart = mode === 'chart';

  useEffect(() => {
    setTab(initialTab);
    setMultiLedgerMode(initialMultiLedgerMode ?? null);
    setEditing(mode === 'create' && autoOpenCreate && !initialMultiLedgerMode ? {} : null);
    setFilterVal('ALL');
  }, [initialTab, mode, autoOpenCreate, initialMultiLedgerMode]);

  const rawRows = useMemo(
    () => (dataset[tab as keyof CompanyDataset] || []) as unknown as Record<string, unknown>[],
    [dataset, tab]
  );

  const godownSummaryMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof computeGodownSummary>[number]>();
    if (tab !== 'godowns') return map;
    for (const g of computeGodownSummary(dataset, company.fyStart, company.fyEnd)) {
      map.set(g.godownId, g);
    }
    return map;
  }, [tab, dataset, company.fyStart, company.fyEnd]);

  const filterOptions = useMemo(() => {
    if (tab === 'ledgers') {
      return Array.from(new Set(rawRows.map((r) => String(r.underGroupName || '')).filter(Boolean))).sort();
    }
    if (tab === 'groups') return ['Assets', 'Liabilities', 'Income', 'Expenses'];
    if (tab === 'stockItems') {
      return Array.from(new Set(rawRows.map((r) => String(r.stockGroupName || 'Primary')).filter(Boolean))).sort();
    }
    if (tab === 'tdsSections') return ['TDS', 'TCS'];
    return [];
  }, [rawRows, tab]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = rawRows.filter((r) => {
      if (filterVal !== 'ALL') {
        if (tab === 'ledgers' && String(r.underGroupName || '') !== filterVal) return false;
        if (tab === 'groups' && String(r.nature || '') !== filterVal) return false;
        if (tab === 'stockItems' && String(r.stockGroupName || 'Primary') !== filterVal) return false;
        if (tab === 'tdsSections' && String(r.nature || '') !== filterVal) return false;
      }
      if (!q) return true;
      return JSON.stringify(r).toLowerCase().includes(q);
    });

    const getName = (r: Record<string, unknown>) => String(r.name || r.symbol || r.code || r.id || '');
    const mul = sortDir === 'asc' ? 1 : -1;

    return [...filtered].sort((a, b) => {
      if (sortKey === 'value') return (getRowNumericVal(a) - getRowNumericVal(b)) * mul;
      if (sortKey === 'details') return getRowDetailsText(tab, a).localeCompare(getRowDetailsText(tab, b)) * mul;
      return getName(a).localeCompare(getName(b)) * mul;
    });
  }, [filterVal, rawRows, search, sortDir, sortKey, tab]);

  useEffect(() => {
    setSelIdx(0);
  }, [tab, search, filterVal, sortKey, sortDir]);

  useEffect(() => {
    if (selIdx >= rows.length && rows.length > 0) {
      setSelIdx(rows.length - 1);
    }
  }, [rows.length, selIdx]);

  const selectedRow = rows[selIdx] || null;

  const exportMasterRows = (format: 'xlsx' | 'csv') => {
    const label = MASTER_TABS.find((t) => t.id === tab)?.label || tab;
    const data = rows.map((r) => ({ ...r }));
    const fileName = `${company.name}_${label.replace(/[^a-zA-Z0-9]/g, '_')}`;
    if (format === 'xlsx') exportRowsToExcel(data, label, fileName);
    else exportRowsToCSV(data, fileName);
  };

  // Global desktop toolbar actions
  useEffect(() => {
    if (!isActive || showChart || multiLedgerMode !== null) return;
    const onNew = () => {
      if (editing === null) setEditing({});
    };
    const onEdit = () => {
      if (editing === null && selectedRow) setEditing(selectedRow);
    };
    const onDelete = () => {
      if (editing === null && selectedRow && !selectedRow.isReserved) {
        setDeleteTarget({
          subCol: tab,
          id: String(selectedRow.id),
          name: String(selectedRow.name || selectedRow.symbol || selectedRow.code || selectedRow.id),
        });
      }
    };
    const onExport = () => exportMasterRows('xlsx');

    window.addEventListener('sa-new-active', onNew);
    window.addEventListener('sa-edit-active', onEdit);
    window.addEventListener('sa-delete-active', onDelete);
    window.addEventListener('sa-export-request', onExport);
    return () => {
      window.removeEventListener('sa-new-active', onNew);
      window.removeEventListener('sa-edit-active', onEdit);
      window.removeEventListener('sa-delete-active', onDelete);
      window.removeEventListener('sa-export-request', onExport);
    };
  });

  useEffect(() => {
    if (!isActive) return;
    const h = (e: KeyboardEvent) => {
      if (deleteTarget || editing !== null || multiLedgerMode !== null || ctxMenu) return;

      if (e.altKey && !e.ctrlKey && !e.metaKey && matchesCharKey(e, 'm') && (tab === 'ledgers' || showChart)) {
        e.preventDefault();
        e.stopPropagation();
        setMultiLedgerMode('create');
        return;
      }

      if (e.key === 'Escape' && !showChart) {
        if (search) {
          e.preventDefault();
          e.stopPropagation();
          setSearch('');
        } else {
          e.preventDefault();
          e.stopPropagation();
          onBack();
        }
        return;
      }

      if (showChart) return;

      const target = e.target as HTMLElement | null;
      const inSearch = target?.getAttribute('data-sa-search') === 'true';
      const tag = target?.tagName || '';

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        setSelIdx((i) => Math.min(Math.max(0, rows.length - 1), i + 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        setSelIdx((i) => Math.max(0, i - 1));
      } else if (
        e.key === 'Enter' &&
        !e.ctrlKey &&
        !e.altKey &&
        rows[selIdx] &&
        (inSearch || (tag !== 'BUTTON' && tag !== 'SELECT'))
      ) {
        e.preventDefault();
        e.stopPropagation();
        setEditing(rows[selIdx]);
      } else if (e.key === 'Delete' && !inSearch && tag !== 'INPUT' && selectedRow && !selectedRow.isReserved) {
        e.preventDefault();
        e.stopPropagation();
        setDeleteTarget({
          subCol: tab,
          id: String(selectedRow.id),
          name: String(selectedRow.name || selectedRow.symbol || selectedRow.code || selectedRow.id),
        });
      }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [ctxMenu, deleteTarget, editing, isActive, multiLedgerMode, onBack, rows, search, selIdx, selectedRow, showChart, tab]);

  const handleSortCol = (key: string) => {
    const k = key as SortKey;
    if (sortKey === k) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(k);
      setSortDir('asc');
    }
  };

  const handleSave = async (subCol: string, data: Record<string, unknown>, label: string) => {
    await onSaveMaster(subCol, data, label);
    setNotice(`Saved "${label}" successfully.`);
    setEditing(null);
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget) return;
    await onDeleteMaster(deleteTarget.subCol, deleteTarget.id, deleteTarget.name);
    setNotice(`Deleted "${deleteTarget.name}".`);
    setDeleteTarget(null);
  };

  const activeTabLabel = MASTER_TABS.find((t) => t.id === tab)?.label || 'Masters';

  const buildRowContextMenu = (): ContextMenuItem[] => {
    if (!ctxMenu) return [];
    const r = ctxMenu.row;
    const id = String(r.id || '');
    const name = String(r.name || r.symbol || r.code || id);
    const items: ContextMenuItem[] = [
      {
        id: 'edit',
        label: 'Edit Record',
        shortcut: 'Ctrl+E',
        onSelect: () => setEditing(r),
      },
      {
        id: 'new',
        label: `Create New ${activeTabLabel.replace(/s$/, '')}`,
        shortcut: 'Ctrl+N',
        onSelect: () => setEditing({}),
      },
    ];
    if (tab === 'ledgers' && onOpenLedgerReport) {
      items.push({
        id: 'stmt',
        label: 'Open Ledger Statement',
        onSelect: () => onOpenLedgerReport(id),
      });
    }
    items.push({
      id: 'delete',
      label: 'Delete Record',
      shortcut: 'Del',
      danger: true,
      disabled: Boolean(r.isReserved),
      dividerBefore: true,
      onSelect: () => setDeleteTarget({ subCol: tab, id, name }),
    });
    return items;
  };

  return (
    <div className="h-full flex flex-col bg-[var(--sa-bg)] overflow-hidden">
      {/* Header Toolbar */}
      <div className="px-4 py-2.5 border-b border-[var(--sa-border)] bg-[var(--sa-surface)] flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div>
          <h1 className="font-display text-lg font-bold text-[var(--sa-text)]">
            {multiLedgerMode === 'create'
              ? 'Multi-Ledger Creation'
              : multiLedgerMode === 'alter'
              ? 'Multi-Ledger Alteration'
              : showChart
              ? 'Chart of Accounts'
              : `Masters — ${activeTabLabel}`}
          </h1>
          <div className="text-[13px] text-[var(--sa-muted)]">
            {multiLedgerMode
              ? `${dataset.groups.length} account groups · ${dataset.ledgers.length} existing ledgers`
              : showChart
              ? `${dataset.groups.length} account groups · ${dataset.ledgers.length} ledgers`
              : `${rows.length} of ${rawRows.length} record${rawRows.length === 1 ? '' : 's'}`}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {!showChart && editing === null && multiLedgerMode === null && (
            <>
              <button type="button" onClick={() => exportMasterRows('xlsx')} className="sa-btn">
                <FileSpreadsheet className="w-4 h-4" />
                <span>Excel</span>
              </button>
              <button type="button" onClick={() => exportMasterRows('csv')} className="sa-btn">
                <Download className="w-4 h-4" />
                <span>CSV</span>
              </button>
              {tab === 'ledgers' && (
                <>
                  <button
                    type="button"
                    onClick={() => setMultiLedgerMode('alter')}
                    className="sa-btn"
                  >
                    <Pencil className="w-4 h-4" />
                    <span>Multi-Alter</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMultiLedgerMode('create')}
                    className="sa-btn border-[var(--sa-accent)] text-[var(--sa-accent-text)] bg-[var(--sa-accent-soft)]"
                  >
                    <Layers className="w-4 h-4" />
                    <span>Multi-Create (Alt+M)</span>
                  </button>
                </>
              )}
              <button type="button" onClick={() => setEditing({})} className="sa-btn-primary">
                <Plus className="w-4 h-4" />
                <span>New Record</span>
              </button>
            </>
          )}
        </div>
      </div>

      {notice && (
        <div className="px-4 py-2 border-b border-[var(--sa-border)] bg-[var(--sa-accent-soft)] text-[var(--sa-accent-text)] text-sm font-medium flex items-center justify-between shrink-0">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice('')} className="underline cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {multiLedgerMode !== null ? (
        <MultiLedgerSheet
          initialMode={multiLedgerMode}
          company={company}
          groups={dataset.groups}
          ledgers={dataset.ledgers}
          onSaveMaster={onSaveMaster}
          onSavedSummary={(msg) => {
            setNotice(msg);
            setMultiLedgerMode(null);
          }}
          onCancel={() => setMultiLedgerMode(null)}
        />
      ) : showChart ? (
        <ChartOfAccountsView
          company={company}
          groups={dataset.groups}
          ledgers={dataset.ledgers}
          isActive={isActive && editing === null && multiLedgerMode === null && !deleteTarget}
          onBack={onBack}
          onAlterLedger={(l) => {
            setTab('ledgers');
            setEditing(l as unknown as Record<string, unknown>);
          }}
          onMultiCreate={() => setMultiLedgerMode('create')}
          onMultiAlter={() => setMultiLedgerMode('alter')}
          onViewLedger={onOpenLedgerReport}
        />
      ) : (
        <div className="flex-1 flex overflow-hidden">
          {/* Left Master Category Rail */}
          <aside className="w-56 shrink-0 border-r border-[var(--sa-border)] bg-[var(--sa-surface)] overflow-y-auto py-2.5 px-2 hidden md:block">
            {onOpenCompanies && (
              <div className="mb-3 pb-2 border-b border-[var(--sa-border)]">
                <button
                  type="button"
                  onClick={onOpenCompanies}
                  className="w-full text-left px-2.5 py-1.5 rounded-[3px] text-[13.5px] font-semibold text-[var(--sa-text)] hover:bg-[var(--sa-surface-hover)] flex items-center justify-between cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-[var(--sa-navy)] dark:text-[var(--sa-accent-text)]" />
                    <span>Companies</span>
                  </span>
                  <ArrowUpRight className="w-3.5 h-3.5 text-[var(--sa-muted)]" />
                </button>
              </div>
            )}

            {['Accounting', 'Inventory', 'Payroll & Tax'].map((grp) => (
              <div key={grp} className="mb-3.5">
                <div className="px-2.5 pb-1 text-[11.5px] font-bold uppercase tracking-wider text-[var(--sa-muted)]">
                  {grp}
                </div>
                <div className="space-y-0.5">
                  {MASTER_TABS.filter((t) => t.group === grp).map((t) => {
                    const active = t.id === tab;
                    const count = ((dataset[t.id as keyof CompanyDataset] || []) as unknown[]).length;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => {
                          setTab(t.id);
                          setEditing(null);
                          setSearch('');
                          setFilterVal('ALL');
                        }}
                        className={`w-full text-left px-2.5 py-1.5 rounded-[3px] text-[13.5px] flex justify-between items-center cursor-pointer transition-colors ${
                          active
                            ? 'bg-[var(--sa-select-bg)] text-[var(--sa-select-text)] font-bold'
                            : 'text-[var(--sa-text-secondary)] hover:bg-[var(--sa-surface-hover)] hover:text-[var(--sa-text)]'
                        }`}
                      >
                        <span className="truncate pr-2">{t.label}</span>
                        <span className="font-mono text-xs text-[var(--sa-muted)] tabular-nums">{count}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </aside>

          {/* Center Main Workspace */}
          <div className="flex-1 flex flex-col overflow-hidden">
            {/* Compact mobile category selector */}
            <div className="md:hidden px-3 py-2 border-b border-[var(--sa-border)] bg-[var(--sa-surface)]">
              <select
                value={tab}
                onChange={(e) => {
                  setTab(e.target.value as MasterTab);
                  setEditing(null);
                  setSearch('');
                  setFilterVal('ALL');
                }}
                className="sa-input w-full"
              >
                {MASTER_TABS.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>

            {editing !== null ? (
              <div className="flex-1 overflow-y-auto p-4">
                <MasterFormRouter
                  tab={tab}
                  initial={editing}
                  company={company}
                  dataset={dataset}
                  onSave={(data, label) => handleSave(tab, data, label)}
                  onQuickSaveMaster={onSaveMaster}
                  onCancel={() => setEditing(null)}
                />
              </div>
            ) : (
              <>
                {/* Search & Filter Toolbar */}
                <div className="px-4 py-2.5 border-b border-[var(--sa-border)] bg-[var(--sa-surface-alt)] flex flex-wrap items-center gap-2 shrink-0">
                  <div className="relative flex-1 min-w-[220px] max-w-md">
                    <Search className="w-4 h-4 text-[var(--sa-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      data-sa-search="true"
                      className="sa-input w-full pl-8"
                      placeholder={`Filter ${activeTabLabel.toLowerCase()}...`}
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      autoFocus
                    />
                  </div>
                  {filterOptions.length > 0 && (
                    <select
                      value={filterVal}
                      onChange={(e) => setFilterVal(e.target.value)}
                      className="sa-input"
                      aria-label="Filter category"
                    >
                      <option value="ALL">All Categories</option>
                      {filterOptions.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                {/* Split List + Record Preview */}
                <div className="flex-1 flex overflow-hidden">
                  <div className="flex-1 overflow-auto p-3.5">
                    <MasterTable
                      tab={tab}
                      rows={rows}
                      selIdx={selIdx}
                      onSelectIdx={setSelIdx}
                      sortKey={sortKey}
                      sortDir={sortDir}
                      onSort={handleSortCol}
                      company={company}
                      onEdit={(r) => setEditing(r)}
                      onDelete={(id, name) => setDeleteTarget({ subCol: tab, id, name })}
                      onViewLedger={onOpenLedgerReport}
                      onContextMenuRow={(r, idx, x, y) => {
                        setSelIdx(idx);
                        setCtxMenu({ x, y, row: r });
                      }}
                    />
                  </div>

                  {selectedRow && (
                    <div className="hidden xl:flex w-80 shrink-0 border-l border-[var(--sa-border)] bg-[var(--sa-surface)] flex-col overflow-y-auto p-3.5 space-y-3">
                      <div>
                        <div className="text-[11.5px] font-bold uppercase tracking-wider text-[var(--sa-muted)]">
                          Selected Record
                        </div>
                        <div className="font-display text-base font-bold text-[var(--sa-text)] mt-0.5 break-words">
                          {String(selectedRow.name || selectedRow.symbol || selectedRow.code || selectedRow.id)}
                        </div>
                      </div>

                      <div className="rounded-[3px] border border-[var(--sa-border)] bg-[var(--sa-surface-alt)] p-3 space-y-2 text-sm">
                        {Object.entries(selectedRow)
                          .filter(
                            ([k, v]) =>
                              v !== '' &&
                              v !== undefined &&
                              v !== null &&
                              ![
                                'id',
                                'companyId',
                                'createdBy',
                                'createdAt',
                                'updatedAt',
                                'underGroupId',
                                'stockGroupId',
                                'stockCategoryId',
                                'unitId',
                                'godownId',
                                'tdsSectionId',
                              ].includes(k)
                          )
                          .slice(0, 12)
                          .map(([k, v]) => (
                            <div key={k} className="flex justify-between gap-2 text-[13px]">
                              <span className="text-[var(--sa-muted)] capitalize">
                                {k.replace(/Paise$/, '').replace(/([A-Z])/g, ' $1').trim()}
                              </span>
                              <span className="font-mono font-semibold text-right text-[var(--sa-text)] truncate max-w-[150px]">
                                {k.endsWith('Paise')
                                  ? formatMoney(Number(v), {
                                      symbol: company.currencySymbol,
                                      decimals: company.decimalPlaces,
                                      showZero: true,
                                    })
                                  : typeof v === 'boolean'
                                  ? v
                                    ? 'Yes'
                                    : 'No'
                                  : String(v)}
                              </span>
                            </div>
                          ))}
                      </div>

                      {tab === 'godowns' && (() => {
                        const gInfo = godownSummaryMap.get(String(selectedRow.id));
                        return (
                          <div className="rounded-[3px] border border-[var(--sa-border)] bg-[var(--sa-surface-alt)] p-3 space-y-2 text-[13px]">
                            <div className="flex items-center justify-between border-b border-[var(--sa-border)] pb-1.5">
                              <span className="text-[11.5px] font-bold uppercase tracking-wider text-[var(--sa-muted)]">
                                Godown Stock
                              </span>
                              <span className="font-mono font-bold text-[var(--sa-accent-text)]">
                                {formatMoney(gInfo?.totalValuePaise || 0, {
                                  symbol: company.currencySymbol,
                                  decimals: company.decimalPlaces,
                                  showZero: true,
                                })}
                              </span>
                            </div>
                            {!gInfo || gInfo.items.length === 0 ? (
                              <div className="text-[12px] text-[var(--sa-muted)]">
                                No stock recorded in this godown yet.
                              </div>
                            ) : (
                              <div className="space-y-1.5 max-h-60 overflow-y-auto pr-0.5">
                                {gInfo.items.map((row) => (
                                  <div key={row.item.id} className="flex items-center justify-between gap-2 text-[12.5px]">
                                    <span className="truncate text-[var(--sa-text)]" title={row.item.name}>
                                      {row.item.name}
                                    </span>
                                    <span
                                      className={`font-mono font-semibold shrink-0 tabular-nums ${
                                        row.closingQty < 0
                                          ? 'text-[var(--sa-danger)]'
                                          : row.closingQty === 0
                                          ? 'text-[var(--sa-muted)]'
                                          : 'text-[var(--sa-text)]'
                                      }`}
                                    >
                                      {Number(row.closingQty.toFixed(3))} {row.item.unitSymbol}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })()}

                      {tab === 'stockItems' && Boolean(selectedRow.bomEnabled) && (() => {
                        const comps = Array.isArray(selectedRow.bomComponents)
                          ? (selectedRow.bomComponents as BomComponent[])
                          : [];
                        const outQty = Number(selectedRow.bomOutputQty || 1) || 1;
                        return (
                          <div className="rounded-[3px] border border-[var(--sa-border)] bg-[var(--sa-surface-alt)] p-3 space-y-2 text-[13px]">
                            <div className="flex items-center justify-between border-b border-[var(--sa-border)] pb-1.5">
                              <span className="text-[11.5px] font-bold uppercase tracking-wider text-[var(--sa-muted)]">
                                Bill of Materials (BOM)
                              </span>
                              <span className="font-mono text-[11.5px] font-semibold text-[var(--sa-accent-text)]">
                                Per {outQty} {String(selectedRow.unitSymbol || 'unit')}
                              </span>
                            </div>
                            {Boolean(selectedRow.bomName) && (
                              <div className="text-[12px] font-semibold text-[var(--sa-text)]">
                                {String(selectedRow.bomName)}
                              </div>
                            )}
                            {comps.length === 0 ? (
                              <div className="text-[12px] text-[var(--sa-muted)]">No raw materials configured.</div>
                            ) : (
                              <div className="space-y-1 max-h-48 overflow-y-auto pr-0.5">
                                {comps.map((c, idx) => (
                                  <div key={`${c.stockItemId}-${idx}`} className="flex items-center justify-between gap-2 text-[12.5px]">
                                    <span className="truncate text-[var(--sa-text)]">{c.stockItemName}</span>
                                    <span className="font-mono font-semibold shrink-0 tabular-nums text-[var(--sa-text-secondary)]">
                                      {c.qty} {c.unitSymbol}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })()}

                      {tab === 'priceLists' && (() => {
                        const slabs: PriceListSlab[] = Array.isArray(selectedRow.slabs) && selectedRow.slabs.length > 0
                          ? (selectedRow.slabs as PriceListSlab[])
                          : [
                              {
                                fromQty: 0,
                                toQty: null,
                                ratePaise: Number(selectedRow.ratePaise || 0),
                                discountPercent: Number(selectedRow.discountPercent || 0),
                              },
                            ];
                        return (
                          <div className="rounded-[3px] border border-[var(--sa-border)] bg-[var(--sa-surface-alt)] p-3 space-y-2 text-[13px]">
                            <div className="flex items-center justify-between border-b border-[var(--sa-border)] pb-1.5">
                              <span className="text-[11.5px] font-bold uppercase tracking-wider text-[var(--sa-muted)]">
                                Quantity Slabs
                              </span>
                              <span className="text-[11.5px] font-mono text-[var(--sa-muted)]">
                                {slabs.length} tier{slabs.length === 1 ? '' : 's'}
                              </span>
                            </div>
                            <div className="space-y-1.5">
                              {slabs.map((sl, i) => (
                                <div key={i} className="flex items-center justify-between gap-2 text-[12.5px]">
                                  <span className="font-mono text-[var(--sa-text-secondary)]">
                                    {sl.toQty !== null && sl.toQty !== undefined
                                      ? `${sl.fromQty} – <${sl.toQty}`
                                      : `${sl.fromQty}+`}
                                  </span>
                                  <span className="font-mono font-semibold text-[var(--sa-text)] tabular-nums">
                                    {formatMoney(sl.ratePaise, {
                                      symbol: company.currencySymbol,
                                      decimals: company.decimalPlaces,
                                      showZero: true,
                                    })}
                                    {sl.discountPercent > 0 && (
                                      <span className="text-[11.5px] text-[var(--sa-accent-text)] ml-1">
                                        (-{sl.discountPercent}%)
                                      </span>
                                    )}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        );
                      })()}

                      <div className="flex flex-col gap-1.5">
                        <button type="button" onClick={() => setEditing(selectedRow)} className="sa-btn-primary w-full">
                          <Pencil className="w-4 h-4" />
                          <span>Edit Record (Ctrl+E)</span>
                        </button>
                        {tab === 'ledgers' && onOpenLedgerReport && (
                          <button
                            type="button"
                            onClick={() => onOpenLedgerReport(String(selectedRow.id))}
                            className="sa-btn w-full"
                          >
                            <span>Open Ledger Statement</span>
                            <ArrowUpRight className="w-4 h-4" />
                          </button>
                        )}
                        {!selectedRow.isReserved && (
                          <button
                            type="button"
                            onClick={() =>
                              setDeleteTarget({
                                subCol: tab,
                                id: String(selectedRow.id),
                                name: String(
                                  selectedRow.name || selectedRow.symbol || selectedRow.code || selectedRow.id
                                ),
                              })
                            }
                            className="sa-btn text-[var(--sa-danger)] w-full"
                          >
                            <Trash2 className="w-4 h-4" />
                            <span>Delete Record</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {showChart && editing !== null && (
        <div className="fixed inset-0 z-40 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="w-full max-w-5xl max-h-[90vh] overflow-y-auto rounded-[3px] border border-[var(--sa-border-strong)] bg-[var(--sa-bg)] p-4">
            <MasterFormRouter
              tab="ledgers"
              initial={editing}
              company={company}
              dataset={dataset}
              onSave={(data, label) => handleSave('ledgers', data, label)}
              onQuickSaveMaster={onSaveMaster}
              onCancel={() => setEditing(null)}
            />
          </div>
        </div>
      )}

      {ctxMenu && (
        <DesktopContextMenu x={ctxMenu.x} y={ctxMenu.y} items={buildRowContextMenu()} onClose={() => setCtxMenu(null)} />
      )}

      {deleteTarget && (
        <SmartConfirmDialog
          title="Delete Master Record"
          message={`Permanently delete "${deleteTarget.name}" from ${activeTabLabel}?`}
          danger
          confirmLabel="Delete Record"
          onConfirm={handleDeleteConfirm}
          onCancel={() => setDeleteTarget(null)}
        />
      )}
    </div>
  );
}

function ChartOfAccountsView({
  company,
  groups,
  ledgers,
  isActive = true,
  onBack,
  onAlterLedger,
  onMultiCreate,
  onMultiAlter,
  onViewLedger,
}: {
  company: Company;
  groups: AccountGroup[];
  ledgers: Ledger[];
  isActive?: boolean;
  onBack?: () => void;
  onAlterLedger: (l: Ledger) => void;
  onMultiCreate?: () => void;
  onMultiAlter?: () => void;
  onViewLedger?: (ledgerId: string) => void;
}) {
  const [filter, setFilter] = useState('');
  const [natureFilter, setNatureFilter] = useState('ALL');
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [ctx, setCtx] = useState<{ x: number; y: number; ledger: Ledger } | null>(null);

  useEffect(() => {
    if (!isActive) return;
    const h = (e: KeyboardEvent) => {
      if (ctx) return;
      if (e.key === 'Escape') {
        if (filter) {
          e.preventDefault();
          e.stopPropagation();
          setFilter('');
        } else if (onBack) {
          e.preventDefault();
          e.stopPropagation();
          onBack();
        }
      }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [ctx, filter, isActive, onBack]);

  const toggleGroup = (id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const renderGroupTree = (parentId: string, depth: number): React.ReactNode[] => {
    const kids = groups.filter((g) => (g.parentGroupId || '') === parentId);
    const nodes: React.ReactNode[] = [];
    for (const g of kids) {
      if (natureFilter !== 'ALL' && g.nature !== natureFilter && depth === 0) continue;
      const grpLedgers = ledgers.filter(
        (l) =>
          l.underGroupId === g.id &&
          (!filter || l.name.toLowerCase().includes(filter.toLowerCase()) || g.name.toLowerCase().includes(filter.toLowerCase()))
      );
      const showGrp = !filter || g.name.toLowerCase().includes(filter.toLowerCase()) || grpLedgers.length > 0;
      const isCollapsed = collapsed.has(g.id) && !filter;
      if (showGrp) {
        nodes.push(
          <tr
            key={g.id}
            onClick={() => toggleGroup(g.id)}
            className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border)] font-bold text-[var(--sa-text)] cursor-pointer hover:bg-[var(--sa-surface-hover)]"
          >
            <td className="px-3.5 py-2" style={{ paddingLeft: `${14 + depth * 20}px` }}>
              <div className="flex items-center gap-2">
                {isCollapsed ? (
                  <ChevronRight className="w-4 h-4 text-[var(--sa-muted)]" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-[var(--sa-muted)]" />
                )}
                <span>{g.name}</span>
              </div>
            </td>
            <td className="px-3.5 py-2 text-[var(--sa-muted)] font-normal">{g.nature}</td>
            <td className="px-3.5 py-2 text-right font-mono text-xs text-[var(--sa-muted)]">Group</td>
            <td className="px-3.5 py-2" />
          </tr>
        );
      }
      if (!isCollapsed) {
        for (const l of grpLedgers) {
          nodes.push(
            <tr
              key={l.id}
              onDoubleClick={() => onAlterLedger(l)}
              onContextMenu={(e) => {
                e.preventDefault();
                setCtx({ x: e.clientX, y: e.clientY, ledger: l });
              }}
              className="bg-[var(--sa-surface)] border-b border-[var(--sa-border)] hover:bg-[var(--sa-surface-hover)] cursor-pointer"
            >
              <td className="px-3.5 py-2 text-[var(--sa-text)]" style={{ paddingLeft: `${38 + depth * 20}px` }}>
                <span className="font-medium">{l.name}</span>
                {l.alias ? <span className="text-[var(--sa-muted)] ml-1.5 text-[13px]">({l.alias})</span> : null}
              </td>
              <td className="px-3.5 py-2 text-[var(--sa-muted)]">{l.underGroupName}</td>
              <td className="px-3.5 py-2 text-right font-mono tabular-nums text-[var(--sa-text)]">
                {l.openingBalancePaise > 0
                  ? `${formatMoney(l.openingBalancePaise, {
                      symbol: company.currencySymbol,
                      decimals: company.decimalPlaces,
                      showZero: true,
                    })} ${l.openingBalanceType}`
                  : '—'}
              </td>
              <td className="px-3.5 py-2 text-right space-x-1.5">
                <button type="button" onClick={() => onAlterLedger(l)} className="sa-btn min-h-[28px] py-0.5 px-2.5 text-[13px]">
                  Edit
                </button>
                {onViewLedger && (
                  <button
                    type="button"
                    onClick={() => onViewLedger(l.id)}
                    className="sa-btn min-h-[28px] py-0.5 px-2.5 text-[13px]"
                  >
                    Statement
                  </button>
                )}
              </td>
            </tr>
          );
        }
        nodes.push(...renderGroupTree(g.id, depth + 1));
      }
    }
    return nodes;
  };

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <div className="px-4 py-2.5 bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border)] flex flex-wrap items-center gap-2.5 shrink-0">
        <div className="relative w-80">
          <Search className="w-4 h-4 text-[var(--sa-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            data-sa-search="true"
            className="sa-input w-full pl-8"
            placeholder="Search account group or ledger..."
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            autoFocus
          />
        </div>
        <select value={natureFilter} onChange={(e) => setNatureFilter(e.target.value)} className="sa-input">
          <option value="ALL">All Natures</option>
          <option value="Assets">Assets</option>
          <option value="Liabilities">Liabilities</option>
          <option value="Income">Income</option>
          <option value="Expenses">Expenses</option>
        </select>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {onMultiAlter && (
            <button type="button" onClick={onMultiAlter} className="sa-btn">
              <Pencil className="w-3.5 h-3.5" />
              <span>Multi-Alter Ledgers</span>
            </button>
          )}
          {onMultiCreate && (
            <button
              type="button"
              onClick={onMultiCreate}
              className="sa-btn border-[var(--sa-accent)] text-[var(--sa-accent-text)] bg-[var(--sa-accent-soft)]"
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Multi-Create Ledgers (Alt+M)</span>
            </button>
          )}
          <button type="button" onClick={() => setCollapsed(new Set())} className="sa-btn">
            Expand All
          </button>
          <button
            type="button"
            onClick={() => setCollapsed(new Set(groups.map((g) => g.id)))}
            className="sa-btn"
          >
            Collapse All
          </button>
        </div>
      </div>
      <div className="flex-1 overflow-auto p-3.5">
        <div className="sa-card overflow-hidden">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="bg-[var(--sa-surface-alt)] border-b-2 border-[var(--sa-border-strong)] text-left text-[var(--sa-text-secondary)]">
                <th className="px-3.5 py-2.5 font-bold">Account Group / Ledger</th>
                <th className="px-3.5 py-2.5 font-bold w-52">Classification</th>
                <th className="px-3.5 py-2.5 font-bold text-right w-48">Opening Balance</th>
                <th className="px-3.5 py-2.5 font-bold text-right w-44">Actions</th>
              </tr>
            </thead>
            <tbody>{renderGroupTree('', 0)}</tbody>
          </table>
        </div>
      </div>

      {ctx && (
        <DesktopContextMenu
          x={ctx.x}
          y={ctx.y}
          items={[
            { id: 'edit', label: `Edit ${ctx.ledger.name}`, onSelect: () => onAlterLedger(ctx.ledger) },
            ...(onViewLedger
              ? [{ id: 'stmt', label: 'Open Ledger Statement', onSelect: () => onViewLedger(ctx.ledger.id) }]
              : []),
          ]}
          onClose={() => setCtx(null)}
        />
      )}
    </div>
  );
}

function MasterTable({
  tab,
  rows,
  selIdx,
  onSelectIdx,
  sortKey,
  sortDir,
  onSort,
  company,
  onEdit,
  onDelete,
  onViewLedger,
  onContextMenuRow,
}: {
  tab: MasterTab;
  rows: Record<string, unknown>[];
  selIdx: number;
  onSelectIdx: (idx: number) => void;
  sortKey: SortKey;
  sortDir: 'asc' | 'desc';
  onSort: (key: string) => void;
  company: Company;
  onEdit: (r: Record<string, unknown>) => void;
  onDelete: (id: string, name: string) => void;
  onViewLedger?: (ledgerId: string) => void;
  onContextMenuRow: (r: Record<string, unknown>, idx: number, x: number, y: number) => void;
}) {
  const rowRefs = useRef<(HTMLTableRowElement | null)[]>([]);

  useEffect(() => {
    rowRefs.current[selIdx]?.scrollIntoView({ block: 'nearest' });
  }, [selIdx]);

  if (rows.length === 0) {
    return (
      <div className="sa-card p-8 text-center text-sm text-[var(--sa-muted)]">
        No matching records found. Adjust filters or click &ldquo;New Record&rdquo; to add one.
      </div>
    );
  }

  return (
    <div className="sa-card overflow-hidden">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="bg-[var(--sa-surface-alt)] border-b-2 border-[var(--sa-border-strong)] text-left text-[var(--sa-text-secondary)]">
            <SortableTh label="Name" sortKey="name" activeSortKey={sortKey} sortDir={sortDir} onSort={onSort} />
            <SortableTh
              label="Classification / Details"
              sortKey="details"
              activeSortKey={sortKey}
              sortDir={sortDir}
              onSort={onSort}
            />
            <SortableTh
              label="Balance / Rate"
              sortKey="value"
              activeSortKey={sortKey}
              sortDir={sortDir}
              onSort={onSort}
              align="right"
            />
            <th className="px-3 py-2 font-bold text-right w-40">Actions</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--sa-border)]">
          {rows.map((r, idx) => {
            const id = String(r.id || '');
            const name = String(r.name || r.symbol || r.code || id);
            const details = getRowDetailsText(tab, r);
            let valueText = '';

            if (tab === 'ledgers') {
              const ob = Number(r.openingBalancePaise || 0);
              valueText =
                ob > 0
                  ? `${formatMoney(ob, {
                      symbol: company.currencySymbol,
                      decimals: company.decimalPlaces,
                      showZero: true,
                    })} ${String(r.openingBalanceType || 'Dr')}`
                  : '—';
            } else if (tab === 'groups') {
              valueText = r.isReserved ? 'System' : 'Custom';
            } else if (tab === 'stockItems') {
              valueText = `${String(r.openingQty || 0)} ${String(r.unitSymbol || '')} · ${formatMoney(
                Number(r.salesRatePaise || 0),
                { symbol: company.currencySymbol, showZero: true }
              )}`;
            } else if (tab === 'voucherTypes') {
              valueText = `Next #${String(r.nextNumber || 1)}`;
            } else if (tab === 'units') {
              valueText = `${String(r.decimalPlaces ?? 0)} dec`;
            } else if (tab === 'employees') {
              valueText = formatMoney(Number(r.basicSalaryPaise || 0), {
                symbol: company.currencySymbol,
                showZero: true,
              });
            } else if (tab === 'tdsSections') {
              valueText = `${String(r.ratePercent || 0)}%`;
            } else if (tab === 'budgets') {
              valueText = formatMoney(Number(r.budgetAmountPaise || 0), {
                symbol: company.currencySymbol,
                showZero: true,
              });
            } else if (tab === 'currencies') {
              valueText = `Rate ${String(r.exchangeRate || 1)}`;
            } else if (tab === 'priceLists') {
              const slabs = Array.isArray(r.slabs) ? (r.slabs as PriceListSlab[]) : [];
              if (slabs.length > 1) {
                const rates = slabs.map((s) => s.ratePaise);
                const minR = Math.min(...rates);
                const maxR = Math.max(...rates);
                valueText =
                  minR === maxR
                    ? formatMoney(minR, { symbol: company.currencySymbol, showZero: true })
                    : `${formatMoney(minR, { symbol: company.currencySymbol, showZero: true })} – ${formatMoney(maxR, { symbol: company.currencySymbol, showZero: true })}`;
              } else {
                valueText = formatMoney(Number(r.ratePaise || 0), { symbol: company.currencySymbol, showZero: true });
              }
            } else {
              valueText = r.defaultValue !== undefined ? String(r.defaultValue) : '—';
            }

            const isSel = idx === selIdx;

            return (
              <tr
                key={id}
                ref={(el) => {
                  rowRefs.current[idx] = el;
                }}
                onClick={() => onSelectIdx(idx)}
                onDoubleClick={() => onEdit(r)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  onContextMenuRow(r, idx, e.clientX, e.clientY);
                }}
                className={`cursor-pointer transition-colors ${
                  isSel ? 'sa-row-selected font-medium' : 'hover:bg-[var(--sa-surface-hover)]'
                }`}
              >
                <td className="px-3 py-2 font-semibold text-[var(--sa-text)]">{name}</td>
                <td className="px-3 py-2 text-[var(--sa-muted)]">{details || '—'}</td>
                <td className="px-3 py-2 text-right font-mono font-medium tabular-nums text-[var(--sa-text)]">
                  {valueText}
                </td>
                <td className="px-3 py-2 text-right">
                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onEdit(r);
                      }}
                      className="sa-btn min-h-[26px] py-0.5 px-2 text-[12.5px]"
                      title="Edit"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    {tab === 'ledgers' && onViewLedger && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onViewLedger(id);
                        }}
                        className="sa-btn min-h-[26px] py-0.5 px-2 text-[12.5px]"
                      >
                        Statement
                      </button>
                    )}
                    {!r.isReserved && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDelete(id, name);
                        }}
                        className="sa-btn min-h-[26px] py-0.5 px-2 text-[12.5px] text-[var(--sa-danger)]"
                        title="Delete"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function LedgerForm({
  initial,
  company,
  groups,
  tdsSections,
  onSave,
  onCancel,
}: {
  initial?: Partial<Ledger>;
  company: Company;
  groups: AccountGroup[];
  tdsSections: { id: string; code: string; name: string }[];
  onSave: (data: Record<string, unknown>, label: string) => Promise<void>;
  onCancel: () => void;
}) {
  const defaultGroup =
    groups.find((g) => g.id === initial?.underGroupId) ||
    groups.find((g) => g.id === 'grp_debtors') ||
    groups[0];
  const [name, setName] = useState(initial?.name || '');
  const [alias, setAlias] = useState(initial?.alias || '');
  const [underGroupId, setUnderGroupId] = useState(defaultGroup?.id || '');
  const [obAmount, setObAmount] = useState(
    initial?.openingBalancePaise ? String(fromMinor(initial.openingBalancePaise)) : '0'
  );
  const [obType, setObType] = useState<DrCr>(initial?.openingBalanceType || 'Dr');
  const [mailingName, setMailingName] = useState(initial?.mailingName || '');
  const [address, setAddress] = useState(initial?.address || '');
  const [state, setState] = useState(initial?.state || company.state || 'Maharashtra');
  const [country, setCountry] = useState(initial?.country || 'India');
  const [pinCode, setPinCode] = useState(initial?.pinCode || '');
  const [gstRegType, setGstRegType] = useState(initial?.gstRegType || 'Regular');
  const [gstin, setGstin] = useState(initial?.gstin || '');
  const [pan, setPan] = useState(initial?.pan || '');
  const [email, setEmail] = useState(initial?.email || '');
  const [mobile, setMobile] = useState(initial?.mobile || '');
  const [bankName, setBankName] = useState(initial?.bankName || '');
  const [bankAccountNo, setBankAccountNo] = useState(initial?.bankAccountNo || '');
  const [bankIfsc, setBankIfsc] = useState(initial?.bankIfsc || '');
  const [bankBranch, setBankBranch] = useState(initial?.bankBranch || '');
  const [billWiseEnabled, setBillWiseEnabled] = useState(initial?.billWiseEnabled ?? false);
  const [creditLimit, setCreditLimit] = useState(
    initial?.creditLimitPaise ? String(fromMinor(initial.creditLimitPaise)) : '0'
  );
  const [creditPeriodDays, setCreditPeriodDays] = useState(String(initial?.creditPeriodDays ?? 0));
  const [gstApplicable, setGstApplicable] = useState(initial?.gstApplicable ?? false);
  const [gstRate, setGstRate] = useState(String(initial?.gstRate ?? 18));
  const [hsnSac, setHsnSac] = useState(initial?.hsnSac || '');
  const [tdsApplicable, setTdsApplicable] = useState(initial?.tdsApplicable ?? false);
  const [tdsSectionId, setTdsSectionId] = useState(initial?.tdsSectionId || '');
  const [costCenterApplicable, setCostCenterApplicable] = useState(initial?.costCenterApplicable ?? false);
  const [chequeBooks, setChequeBooks] = useState<ChequeBookRange[]>(initial?.chequeBooks || []);
  const [chqBookName, setChqBookName] = useState('');
  const [chqFrom, setChqFrom] = useState('');
  const [chqTo, setChqTo] = useState('');
  const [chqBookDate, setChqBookDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [chqBookErr, setChqBookErr] = useState('');
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  const formRef = useRef<HTMLDivElement>(null);

  const isBankGroup = isGroupDescendant(underGroupId, 'grp_bank', groups);

  const handleAddChequeBook = (): ChequeBookRange[] | null => {
    setChqBookErr('');
    const check = validateChequeBookRange(chqFrom, chqTo, chequeBooks);
    if (check.ok === false) {
      setChqBookErr(check.error);
      return null;
    }
    const nextBook: ChequeBookRange = {
      id: makeSafeId('chqb'),
      bookName: chqBookName.trim() || `Book ${chequeBooks.length + 1}`,
      fromNumber: check.fromNumber,
      toNumber: check.toNumber,
      receivedDate: chqBookDate || undefined,
      active: true,
      cancelledCheques: [],
    };
    const next = [...chequeBooks, nextBook];
    setChequeBooks(next);
    setChqBookName('');
    setChqFrom('');
    setChqTo('');
    return next;
  };

  const handleSubmit = async () => {
    setErr('');
    setChqBookErr('');
    if (!name.trim()) return setErr('Ledger Name is required.');
    if (!underGroupId) return setErr('Select an Account Group.');
    if (gstin && !validateGSTIN(gstin)) return setErr('Invalid GSTIN format.');
    if (pan && !validatePAN(pan)) return setErr('Invalid PAN format.');

    let finalChequeBooks = chequeBooks;
    if (isBankGroup && (chqFrom.trim() || chqTo.trim())) {
      const added = handleAddChequeBook();
      if (!added) {
        setErr('Please fix the Cheque Book range fields before saving.');
        return;
      }
      finalChequeBooks = added;
    }

    const grp = groups.find((g) => g.id === underGroupId);
    setSaving(true);
    try {
      await onSave(
        {
          id: initial?.id || makeSafeId('ldg'),
          name: name.trim(),
          alias: alias.trim(),
          underGroupId,
          underGroupName: grp?.name || '',
          openingBalancePaise: toMinor(obAmount),
          openingBalanceType: obType,
          mailingName: (mailingName || name).trim(),
          address: address.trim(),
          state,
          country: country.trim(),
          pinCode: pinCode.trim(),
          gstRegType,
          gstin: gstin.trim().toUpperCase(),
          pan: pan.trim().toUpperCase(),
          email: email.trim(),
          mobile: mobile.trim(),
          bankName: bankName.trim(),
          bankAccountNo: bankAccountNo.trim(),
          bankIfsc: bankIfsc.trim().toUpperCase(),
          bankBranch: bankBranch.trim(),
          billWiseEnabled,
          creditLimitPaise: toMinor(creditLimit),
          creditPeriodDays: Number(creditPeriodDays) || 0,
          gstApplicable,
          gstRate: Number(gstRate) || 0,
          hsnSac: hsnSac.trim(),
          tdsApplicable,
          tdsSectionId,
          costCenterApplicable,
          ...(isBankGroup ? { chequeBooks: finalChequeBooks } : {}),
        },
        name.trim()
      );
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (matchesCharKey(e, 's') || matchesCharKey(e, 'a'))) {
        e.preventDefault();
        e.stopPropagation();
        void handleSubmit();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      } else if (e.key === 'Enter' && formRef.current?.contains(e.target as Node)) {
        if ((e.target as HTMLElement)?.tagName === 'TEXTAREA') return;
        moveFocusNextOnEnter(e, formRef.current);
      }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  });

  return (
    <div ref={formRef} className="sa-classic-sheet text-sm">
      <div className="sa-classic-titlebar">
        <div>
          <h2 className="sa-classic-title">
            {initial?.id ? `Ledger Alteration — ${initial.name}` : 'Ledger Creation'}
          </h2>
          <div className="sa-classic-subtitle">Account master, opening balance, mailing &amp; statutory details</div>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={onCancel} className="sa-btn">
            Cancel
          </button>
          <button type="button" disabled={saving} onClick={handleSubmit} className="sa-btn-primary">
            {saving ? 'Saving...' : 'Save (Ctrl+A)'}
          </button>
        </div>
      </div>

      {err && (
        <div className="px-4 py-2 bg-red-50 dark:bg-red-950/40 border-b border-red-300 dark:border-red-800 text-[13px] font-medium text-red-700 dark:text-red-300">
          {err}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 lg:divide-x divide-[var(--sa-border)]">
        {/* Left Column: Identity, Group, Opening Balance, Credit/Bank */}
        <div className="p-4 space-y-5">
          <div>
            <div className="sa-classic-group-title">Account Details</div>
            <div className="space-y-2">
              <div className="sa-form-row">
                <span className="sa-form-label">Name *</span>
                <input
                  autoFocus
                  className="sa-input w-full font-semibold"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
              <div className="sa-form-row">
                <span className="sa-form-label">Alias / Code</span>
                <input className="sa-input w-full" value={alias} onChange={(e) => setAlias(e.target.value)} />
              </div>
              <div className="sa-form-row">
                <span className="sa-form-label">Mailing Name</span>
                <input
                  className="sa-input w-full"
                  placeholder="Defaults to Ledger Name"
                  value={mailingName}
                  onChange={(e) => setMailingName(e.target.value)}
                />
              </div>
              <div className="sa-form-row">
                <span className="sa-form-label">Under Group *</span>
                <select
                  className="sa-input w-full font-semibold"
                  value={underGroupId}
                  onChange={(e) => setUnderGroupId(e.target.value)}
                >
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name} ({g.nature})
                    </option>
                  ))}
                </select>
              </div>
              <div className="sa-form-row">
                <span className="sa-form-label">Opening Balance</span>
                <div className="flex items-center gap-1.5">
                  <input
                    className="sa-input flex-1 text-right font-mono tabular-nums"
                    placeholder="0.00"
                    value={obAmount}
                    onChange={(e) => setObAmount(e.target.value)}
                  />
                  <select
                    aria-label="Opening Balance Side"
                    className="sa-input w-20 font-bold"
                    value={obType}
                    onChange={(e) => setObType(e.target.value as DrCr)}
                  >
                    <option value="Dr">Dr</option>
                    <option value="Cr">Cr</option>
                  </select>
                </div>
              </div>
              <div className="sa-form-row">
                <span className="sa-form-label">Options</span>
                <div className="flex flex-wrap gap-4 text-[13px]">
                  <label className="flex items-center gap-1.5 cursor-pointer text-[var(--sa-text-secondary)]">
                    <input
                      type="checkbox"
                      checked={billWiseEnabled}
                      onChange={(e) => setBillWiseEnabled(e.target.checked)}
                      className="accent-[var(--sa-navy)] w-3.5 h-3.5"
                    />
                    <span>Bill-wise</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer text-[var(--sa-text-secondary)]">
                    <input
                      type="checkbox"
                      checked={costCenterApplicable}
                      onChange={(e) => setCostCenterApplicable(e.target.checked)}
                      className="accent-[var(--sa-navy)] w-3.5 h-3.5"
                    />
                    <span>Cost Centres</span>
                  </label>
                </div>
              </div>
            </div>
          </div>

          <div>
            <div className="sa-classic-group-title">
              Credit Terms {isBankGroup ? '& Bank Details' : ''}
            </div>
            <div className="space-y-2">
              <div className="sa-form-row">
                <span className="sa-form-label">Credit Limit ({company.currencySymbol})</span>
                <input
                  className="sa-input w-full text-right font-mono tabular-nums"
                  value={creditLimit}
                  onChange={(e) => setCreditLimit(e.target.value)}
                />
              </div>
              <div className="sa-form-row">
                <span className="sa-form-label">Credit Days</span>
                <input
                  className="sa-input w-28 text-right font-mono tabular-nums"
                  value={creditPeriodDays}
                  onChange={(e) => setCreditPeriodDays(e.target.value)}
                />
              </div>
              <div className="sa-form-row">
                <span className="sa-form-label">Bank Name</span>
                <input className="sa-input w-full" value={bankName} onChange={(e) => setBankName(e.target.value)} />
              </div>
              <div className="sa-form-row">
                <span className="sa-form-label">Branch</span>
                <input className="sa-input w-full" value={bankBranch} onChange={(e) => setBankBranch(e.target.value)} />
              </div>
              <div className="sa-form-row">
                <span className="sa-form-label">Account No.</span>
                <input
                  className="sa-input w-full font-mono"
                  value={bankAccountNo}
                  onChange={(e) => setBankAccountNo(e.target.value)}
                />
              </div>
              <div className="sa-form-row">
                <span className="sa-form-label">IFSC Code</span>
                <input
                  className="sa-input w-full font-mono uppercase"
                  value={bankIfsc}
                  onChange={(e) => setBankIfsc(e.target.value.toUpperCase())}
                />
              </div>
            </div>
          </div>

          {isBankGroup && (
            <div>
              <div className="sa-classic-group-title">Cheque Book Series / Ranges</div>
              <div className="space-y-2.5">
                {chequeBooks.length > 0 ? (
                  <div className="border border-[var(--sa-border)] rounded-[3px] overflow-hidden">
                    <table className="w-full text-[12px] border-collapse">
                      <thead>
                        <tr className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border)] text-[var(--sa-text-secondary)]">
                          <th className="px-2 py-1.5 text-left">Book</th>
                          <th className="px-2 py-1.5 text-left">From – To</th>
                          <th className="px-2 py-1.5 text-right">Leaves</th>
                          <th className="px-2 py-1.5 text-center">Active</th>
                          <th className="px-2 py-1.5 text-right w-8" />
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--sa-border)]">
                        {chequeBooks.map((bk) => {
                          const cnt = Math.max(0, Number(bk.toNumber) - Number(bk.fromNumber) + 1);
                          return (
                            <tr key={bk.id}>
                              <td className="px-2 py-1.5 font-medium">
                                {bk.bookName || 'Cheque Book'}
                                {bk.receivedDate && (
                                  <div className="text-[10.5px] font-mono text-[var(--sa-muted)]">
                                    {bk.receivedDate}
                                  </div>
                                )}
                              </td>
                              <td className="px-2 py-1.5 font-mono font-semibold">
                                {bk.fromNumber} – {bk.toNumber}
                              </td>
                              <td className="px-2 py-1.5 text-right font-mono tabular-nums">{cnt}</td>
                              <td className="px-2 py-1.5 text-center">
                                <input
                                  type="checkbox"
                                  checked={bk.active !== false}
                                  onChange={(e) =>
                                    setChequeBooks((prev) =>
                                      prev.map((x) => (x.id === bk.id ? { ...x, active: e.target.checked } : x))
                                    )
                                  }
                                  className="accent-[var(--sa-navy)] w-3.5 h-3.5 cursor-pointer"
                                />
                              </td>
                              <td className="px-2 py-1.5 text-right">
                                <button
                                  type="button"
                                  title="Remove cheque book range"
                                  onClick={() =>
                                    setChequeBooks((prev) => prev.filter((x) => x.id !== bk.id))
                                  }
                                  className="p-0.5 text-[var(--sa-muted)] hover:text-[var(--sa-danger)] cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="text-[12px] text-[var(--sa-muted)]">
                    No cheque book series saved yet. Add a range below for automatic Cheque No. picking on Payment vouchers.
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
                  <input
                    className="sa-input text-[12.5px]"
                    placeholder="Book label (e.g. HDFC Main)"
                    value={chqBookName}
                    onChange={(e) => setChqBookName(e.target.value)}
                  />
                  <input
                    type="date"
                    className="sa-input text-[12.5px] font-mono"
                    value={chqBookDate}
                    onChange={(e) => setChqBookDate(e.target.value)}
                    title="Issue / Received Date"
                  />
                  <input
                    className="sa-input text-[12.5px] font-mono"
                    placeholder="From Chq No. (e.g. 000101)"
                    value={chqFrom}
                    onChange={(e) => setChqFrom(e.target.value.replace(/\D/g, ''))}
                  />
                  <div className="flex gap-1.5">
                    <input
                      className="sa-input flex-1 text-[12.5px] font-mono"
                      placeholder="To Chq No. (e.g. 000200)"
                      value={chqTo}
                      onChange={(e) => setChqTo(e.target.value.replace(/\D/g, ''))}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        handleAddChequeBook();
                      }}
                      className="sa-btn shrink-0 px-2.5 text-[12px]"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add Range</span>
                    </button>
                  </div>
                </div>
                {chqBookErr && (
                  <div className="text-[12px] text-[var(--sa-danger)] font-medium">{chqBookErr}</div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Right Column: Mailing & Contact, Tax Details */}
        <div className="p-4 space-y-5 border-t lg:border-t-0 border-[var(--sa-border)]">
          <div>
            <div className="sa-classic-group-title">Mailing &amp; Contact Details</div>
            <div className="space-y-2">
              <div className="sa-form-row sa-form-row-top">
                <span className="sa-form-label pt-1.5">Address</span>
                <textarea
                  rows={2}
                  className="sa-input w-full"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                />
              </div>
              <div className="sa-form-row">
                <span className="sa-form-label">State</span>
                <select className="sa-input w-full" value={state} onChange={(e) => setState(e.target.value)}>
                  {INDIAN_STATES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sa-form-row">
                <span className="sa-form-label">Country / PIN</span>
                <div className="grid grid-cols-2 gap-1.5">
                  <input className="sa-input w-full" value={country} onChange={(e) => setCountry(e.target.value)} />
                  <input
                    className="sa-input w-full font-mono"
                    placeholder="PIN Code"
                    value={pinCode}
                    onChange={(e) => setPinCode(e.target.value)}
                  />
                </div>
              </div>
              <div className="sa-form-row">
                <span className="sa-form-label">Mobile / Phone</span>
                <input className="sa-input w-full font-mono" value={mobile} onChange={(e) => setMobile(e.target.value)} />
              </div>
              <div className="sa-form-row">
                <span className="sa-form-label">Email</span>
                <input className="sa-input w-full" value={email} onChange={(e) => setEmail(e.target.value)} />
              </div>
            </div>
          </div>

          <div>
            <div className="sa-classic-group-title">Tax Registration Details</div>
            <div className="space-y-2">
              <div className="sa-form-row">
                <span className="sa-form-label">Registration Type</span>
                <select
                  className="sa-input w-full"
                  value={gstRegType}
                  onChange={(e) => setGstRegType(e.target.value as typeof gstRegType)}
                >
                  <option value="Regular">Regular</option>
                  <option value="Composition">Composition</option>
                  <option value="Unregistered">Unregistered</option>
                  <option value="Consumer">Consumer</option>
                  <option value="Overseas">Overseas</option>
                </select>
              </div>
              <div className="sa-form-row">
                <span className="sa-form-label">GSTIN / UIN</span>
                <input
                  className="sa-input w-full font-mono uppercase"
                  placeholder="15-char GSTIN"
                  value={gstin}
                  onChange={(e) => setGstin(e.target.value.toUpperCase())}
                />
              </div>
              <div className="sa-form-row">
                <span className="sa-form-label">PAN / IT No.</span>
                <input
                  className="sa-input w-full font-mono uppercase"
                  placeholder="10-char PAN"
                  value={pan}
                  onChange={(e) => setPan(e.target.value.toUpperCase())}
                />
              </div>
              <div className="sa-form-row">
                <span className="sa-form-label">Tax Applicable</span>
                <div className="flex flex-wrap gap-4 text-[13px]">
                  <label className="flex items-center gap-1.5 cursor-pointer text-[var(--sa-text-secondary)]">
                    <input
                      type="checkbox"
                      checked={gstApplicable}
                      onChange={(e) => setGstApplicable(e.target.checked)}
                      className="accent-[var(--sa-navy)] w-3.5 h-3.5"
                    />
                    <span>GST Applicable</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer text-[var(--sa-text-secondary)]">
                    <input
                      type="checkbox"
                      checked={tdsApplicable}
                      onChange={(e) => setTdsApplicable(e.target.checked)}
                      className="accent-[var(--sa-navy)] w-3.5 h-3.5"
                    />
                    <span>TDS Applicable</span>
                  </label>
                </div>
              </div>
              {gstApplicable && (
                <>
                  <div className="sa-form-row">
                    <span className="sa-form-label">HSN / SAC</span>
                    <input className="sa-input w-full font-mono" value={hsnSac} onChange={(e) => setHsnSac(e.target.value)} />
                  </div>
                  <div className="sa-form-row">
                    <span className="sa-form-label">GST Rate (%)</span>
                    <select className="sa-input w-28 font-mono" value={gstRate} onChange={(e) => setGstRate(e.target.value)}>
                      {(company.gstRates || DEFAULT_GST_RATES).map((r) => (
                        <option key={r} value={r}>
                          {r}%
                        </option>
                      ))}
                    </select>
                  </div>
                </>
              )}
              {tdsApplicable && (
                <div className="sa-form-row">
                  <span className="sa-form-label">TDS Section</span>
                  <select className="sa-input w-full" value={tdsSectionId} onChange={(e) => setTdsSectionId(e.target.value)}>
                    <option value="">Select section</option>
                    {tdsSections.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.code} - {t.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="sa-classic-footer">
        <span className="mr-auto text-[12px] text-[var(--sa-muted)] hidden sm:inline">
          Enter: Next Field · Ctrl+A: Save · Esc: Cancel
        </span>
        <button type="button" onClick={onCancel} className="sa-btn">
          Cancel
        </button>
        <button type="button" disabled={saving} onClick={handleSubmit} className="sa-btn-primary">
          {saving ? 'Saving...' : 'Accept / Save'}
        </button>
      </div>
    </div>
  );
}

function MasterFormRouter({
  tab,
  initial,
  company,
  dataset,
  onSave,
  onQuickSaveMaster,
  onCancel,
}: {
  tab: MasterTab;
  initial: Record<string, unknown>;
  company: Company;
  dataset: CompanyDataset;
  onSave: (data: Record<string, unknown>, label: string) => Promise<void>;
  onQuickSaveMaster?: (subCol: string, data: Record<string, unknown>, label: string) => Promise<string>;
  onCancel: () => void;
}) {
  if (tab === 'ledgers') {
    return (
      <LedgerForm
        initial={initial as Partial<Ledger>}
        company={company}
        groups={dataset.groups}
        tdsSections={dataset.tdsSections}
        onSave={onSave}
        onCancel={onCancel}
      />
    );
  }
  if (tab === 'stockItems') {
    return (
      <StockItemForm
        initial={initial as Partial<StockItem>}
        company={company}
        dataset={dataset}
        onSave={onSave}
        onQuickSaveMaster={onQuickSaveMaster}
        onCancel={onCancel}
      />
    );
  }
  if (tab === 'groups') {
    return <GroupForm initial={initial as Partial<AccountGroup>} groups={dataset.groups} onSave={onSave} onCancel={onCancel} />;
  }
  if (tab === 'priceLists') {
    return (
      <PriceListForm
        initial={initial as Partial<PriceList>}
        company={company}
        dataset={dataset}
        onSave={onSave}
        onCancel={onCancel}
      />
    );
  }
  return <GenericMasterForm tab={tab} initial={initial} dataset={dataset} onSave={onSave} onCancel={onCancel} />;
}

function PriceListForm({
  initial,
  company,
  dataset,
  onSave,
  onCancel,
}: {
  initial: Partial<PriceList>;
  company: Company;
  dataset: CompanyDataset;
  onSave: (data: Record<string, unknown>, label: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [name, setName] = useState(initial.name || '');
  const [stockItemId, setStockItemId] = useState(initial.stockItemId || '');
  const [effectiveFrom, setEffectiveFrom] = useState(
    initial.effectiveFrom || new Date().toISOString().slice(0, 10)
  );
  const [slabs, setSlabs] = useState<
    { fromQty: string; toQty: string; rate: string; discount: string }[]
  >(() => {
    if (Array.isArray(initial.slabs) && initial.slabs.length > 0) {
      return initial.slabs.map((s) => ({
        fromQty: String(s.fromQty ?? 0),
        toQty: s.toQty !== null && s.toQty !== undefined ? String(s.toQty) : '',
        rate: s.ratePaise ? String(fromMinor(s.ratePaise)) : '0',
        discount: String(s.discountPercent ?? 0),
      }));
    }
    if (initial.id) {
      return [
        {
          fromQty: '0',
          toQty: '',
          rate: initial.ratePaise ? String(fromMinor(initial.ratePaise)) : '0',
          discount: String(initial.discountPercent ?? 0),
        },
      ];
    }
    return [
      { fromQty: '0', toQty: '10', rate: '0', discount: '0' },
      { fromQty: '10', toQty: '', rate: '0', discount: '0' },
    ];
  });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);

  const selectedItem = dataset.stockItems.find((i) => i.id === stockItemId);

  const handleItemChange = (nextId: string) => {
    setStockItemId(nextId);
    const itm = dataset.stockItems.find((i) => i.id === nextId);
    if (itm && !initial.id && itm.salesRatePaise > 0) {
      const defRate = String(fromMinor(itm.salesRatePaise));
      setSlabs((prev) =>
        prev.map((s) => (Number(s.rate) === 0 ? { ...s, rate: defRate } : s))
      );
    }
  };

  const addSlabRow = () => {
    setSlabs((prev) => {
      const last = prev[prev.length - 1];
      const nextFrom = last && last.toQty.trim() !== '' ? last.toQty.trim() : '';
      return [...prev, { fromQty: nextFrom, toQty: '', rate: last?.rate || '0', discount: last?.discount || '0' }];
    });
  };

  const handleSubmit = async () => {
    if (savingRef.current) return;
    setError('');
    if (!name.trim()) {
      setError('Price List Name is required (e.g. Wholesale, Dealer, Retail).');
      return;
    }
    if (!stockItemId) {
      setError('Please select a Stock Item.');
      return;
    }
    if (slabs.length === 0) {
      setError('Add at least one quantity slab.');
      return;
    }

    const parsedSlabs: PriceListSlab[] = [];
    for (let i = 0; i < slabs.length; i++) {
      const r = slabs[i];
      const fromQ = Number(r.fromQty);
      if (!Number.isFinite(fromQ) || fromQ < 0) {
        setError(`Slab ${i + 1}: From Qty must be 0 or greater.`);
        return;
      }
      const hasTo = r.toQty.trim() !== '';
      const toQ = hasTo ? Number(r.toQty) : null;
      if (hasTo && (toQ === null || !Number.isFinite(toQ) || toQ <= fromQ)) {
        setError(`Slab ${i + 1}: Less Than Qty must be greater than From Qty.`);
        return;
      }
      const ratePaise = toMinor(r.rate);
      if (ratePaise < 0) {
        setError(`Slab ${i + 1}: Rate cannot be negative.`);
        return;
      }
      const disc = Number(r.discount) || 0;
      if (disc < 0 || disc > 100) {
        setError(`Slab ${i + 1}: Discount must be between 0% and 100%.`);
        return;
      }
      parsedSlabs.push({
        fromQty: fromQ,
        toQty: toQ,
        ratePaise,
        discountPercent: disc,
      });
    }

    parsedSlabs.sort((a, b) => a.fromQty - b.fromQty);
    const bounded = parsedSlabs.slice(0, 40);
    const first = bounded[0];

    savingRef.current = true;
    setSaving(true);
    try {
      await onSave(
        {
          id: initial.id || makeSafeId('pri'),
          name: name.trim(),
          stockItemId,
          stockItemName: selectedItem?.name || initial.stockItemName || '',
          effectiveFrom: effectiveFrom || new Date().toISOString().slice(0, 10),
          ratePaise: first.ratePaise,
          discountPercent: first.discountPercent,
          slabs: bounded,
        },
        name.trim()
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save price list.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (matchesCharKey(e, 's') || matchesCharKey(e, 'a'))) {
        e.preventDefault();
        e.stopPropagation();
        void handleSubmit();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      } else if (e.key === 'Enter' && formRef.current?.contains(e.target as Node)) {
        moveFocusNextOnEnter(e, formRef.current);
      }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  });

  return (
    <form
      ref={formRef}
      onSubmit={(e) => {
        e.preventDefault();
        void handleSubmit();
      }}
      className="sa-classic-sheet text-sm max-w-4xl"
    >
      <div className="sa-classic-titlebar">
        <div>
          <h2 className="sa-classic-title">
            {initial.id ? `Price List Alteration — ${initial.name}` : 'Price List Creation (Quantity Slabs)'}
          </h2>
          <div className="sa-classic-subtitle">
            Define tiered rates and discounts based on order quantity
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={onCancel} className="sa-btn">
            Cancel
          </button>
          <button type="submit" disabled={saving} className="sa-btn-primary">
            {saving ? 'Saving...' : 'Save (Ctrl+S)'}
          </button>
        </div>
      </div>

      {error && (
        <div className="px-4 py-2 bg-red-50 dark:bg-red-950/40 border-b border-red-300 dark:border-red-800 text-[13px] font-medium text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      <div className="p-4 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="sa-form-row md:col-span-1">
            <span className="sa-form-label">Price List Name *</span>
            <input
              autoFocus
              className="sa-input w-full font-semibold"
              placeholder="e.g. Wholesale, Dealer"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="sa-form-row md:col-span-1">
            <span className="sa-form-label">Stock Item *</span>
            <select
              className="sa-input w-full"
              value={stockItemId}
              onChange={(e) => handleItemChange(e.target.value)}
            >
              <option value="">Select Stock Item…</option>
              {dataset.stockItems.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name} ({i.unitSymbol})
                </option>
              ))}
            </select>
          </div>
          <div className="sa-form-row md:col-span-1">
            <span className="sa-form-label">Effective From</span>
            <input
              type="date"
              className="sa-input w-full font-mono"
              value={effectiveFrom}
              onChange={(e) => setEffectiveFrom(e.target.value)}
            />
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <div className="sa-classic-group-title !mb-0">
              Quantity Slabs {selectedItem ? `(${selectedItem.unitSymbol})` : ''}
            </div>
            <span className="text-[12px] text-[var(--sa-muted)]">
              Leave <strong>Less Than Qty</strong> blank for &ldquo;&amp; above&rdquo;
            </span>
          </div>

          <div className="overflow-x-auto border border-[var(--sa-border)] rounded-[2px]">
            <table className="w-full text-[13px] border-collapse">
              <thead>
                <tr className="bg-[var(--sa-navy)] text-white text-left">
                  <th className="px-2.5 py-1.5 w-10 text-center">#</th>
                  <th className="px-2.5 py-1.5 text-right w-28">From Qty</th>
                  <th className="px-2.5 py-1.5 text-right w-36">Less Than Qty</th>
                  <th className="px-2.5 py-1.5 text-right w-32">Rate ({company.currencySymbol})</th>
                  <th className="px-2.5 py-1.5 text-right w-24">Disc %</th>
                  <th className="px-2.5 py-1.5 text-right w-32">Net Rate</th>
                  <th className="px-2 py-1.5 w-10" />
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--sa-border)]">
                {slabs.map((row, idx) => {
                  const rateMinor = toMinor(row.rate);
                  const disc = Number(row.discount) || 0;
                  const netMinor = Math.round(rateMinor * (1 - Math.max(0, Math.min(100, disc)) / 100));
                  return (
                    <tr key={idx} className="bg-[var(--sa-surface)]">
                      <td className="px-2 py-1.5 text-center font-mono text-[var(--sa-muted)]">
                        {idx + 1}
                      </td>
                      <td className="px-2 py-1.5">
                        <input
                          type="number"
                          min={0}
                          step="any"
                          className="sa-input w-full font-mono text-right"
                          value={row.fromQty}
                          onChange={(e) =>
                            setSlabs((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, fromQty: e.target.value } : r))
                            )
                          }
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <input
                          type="number"
                          min={0}
                          step="any"
                          placeholder="& above"
                          className="sa-input w-full font-mono text-right"
                          value={row.toQty}
                          onChange={(e) =>
                            setSlabs((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, toQty: e.target.value } : r))
                            )
                          }
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <input
                          type="number"
                          min={0}
                          step="any"
                          className="sa-input w-full font-mono text-right font-semibold"
                          value={row.rate}
                          onChange={(e) =>
                            setSlabs((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, rate: e.target.value } : r))
                            )
                          }
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <input
                          type="number"
                          min={0}
                          max={100}
                          step="any"
                          className="sa-input w-full font-mono text-right"
                          value={row.discount}
                          onChange={(e) =>
                            setSlabs((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, discount: e.target.value } : r))
                            )
                          }
                        />
                      </td>
                      <td className="px-2.5 py-1.5 text-right font-mono font-semibold tabular-nums text-[var(--sa-accent-text)]">
                        {formatMoney(netMinor, {
                          symbol: company.currencySymbol,
                          decimals: company.decimalPlaces,
                          showZero: true,
                        })}
                      </td>
                      <td className="px-2 py-1.5 text-center">
                        <button
                          type="button"
                          onClick={() =>
                            setSlabs((prev) =>
                              prev.length <= 1
                                ? [{ fromQty: '0', toQty: '', rate: '0', discount: '0' }]
                                : prev.filter((_, i) => i !== idx)
                            )
                          }
                          className="text-[var(--sa-muted)] hover:text-[var(--sa-danger)] p-1 cursor-pointer"
                          title="Remove slab"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <button type="button" onClick={addSlabRow} className="sa-btn text-[12.5px]">
            <Plus className="w-3.5 h-3.5" />
            <span>Add Slab</span>
          </button>
        </div>
      </div>

      <div className="sa-classic-footer">
        <span className="mr-auto text-[12px] text-[var(--sa-muted)] hidden sm:inline">
          Enter: Next Field · Ctrl+S: Save · Esc: Cancel
        </span>
        <button type="button" onClick={onCancel} className="sa-btn">
          Cancel
        </button>
        <button type="submit" disabled={saving} className="sa-btn-primary">
          {saving ? 'Saving...' : 'Accept / Save'}
        </button>
      </div>
    </form>
  );
}

function GroupForm({
  initial,
  groups,
  onSave,
  onCancel,
}: {
  initial: Partial<AccountGroup>;
  groups: AccountGroup[];
  onSave: (data: Record<string, unknown>, label: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [name, setName] = useState(initial.name || '');
  const [alias, setAlias] = useState(initial.alias || '');
  const [parentGroupId, setParentGroupId] = useState(initial.parentGroupId || 'grp_current_assets');
  const [nature, setNature] = useState<NatureOfGroup>(initial.nature || 'Assets');
  const [affectsGrossProfit, setAffectsGrossProfit] = useState(initial.affectsGrossProfit ?? false);
  const formRef = useRef<HTMLFormElement>(null);

  const submitForm = async () => {
    if (!name.trim()) return;
    const parent = groups.find((g) => g.id === parentGroupId);
    await onSave(
      {
        id: initial.id || makeSafeId('grp'),
        name: name.trim(),
        alias: alias.trim(),
        parentGroupId: parentGroupId || '',
        parentGroupName: parent?.name || 'Primary',
        nature: parent?.nature || nature,
        affectsGrossProfit,
        isPrimary: !parentGroupId,
        isReserved: Boolean(initial.isReserved),
      },
      name.trim()
    );
  };

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (matchesCharKey(e, 's') || matchesCharKey(e, 'a'))) {
        e.preventDefault();
        e.stopPropagation();
        void submitForm();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      } else if (e.key === 'Enter' && formRef.current?.contains(e.target as Node)) {
        moveFocusNextOnEnter(e, formRef.current);
      }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  });

  return (
    <form
      ref={formRef}
      onSubmit={(e) => {
        e.preventDefault();
        void submitForm();
      }}
      className="sa-classic-sheet sa-classic-sheet-sm text-sm"
    >
      <div className="sa-classic-titlebar">
        <span className="sa-classic-title">
          {initial.id ? 'Group Alteration' : 'Group Creation'}
        </span>
      </div>
      <div className="p-4 space-y-2.5">
        <div className="sa-form-row">
          <span className="sa-form-label">Name *</span>
          <input autoFocus className="sa-input w-full font-semibold" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="sa-form-row">
          <span className="sa-form-label">Alias</span>
          <input className="sa-input w-full" value={alias} onChange={(e) => setAlias(e.target.value)} />
        </div>
        <div className="sa-form-row">
          <span className="sa-form-label">Under</span>
          <select
            className="sa-input w-full"
            value={parentGroupId}
            onChange={(e) => setParentGroupId(e.target.value)}
          >
            <option value="">Primary</option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </div>
        <div className="sa-form-row">
          <span className="sa-form-label">Nature of Group</span>
          <select
            className="sa-input w-full"
            value={nature}
            onChange={(e) => setNature(e.target.value as NatureOfGroup)}
          >
            <option value="Assets">Assets</option>
            <option value="Liabilities">Liabilities</option>
            <option value="Income">Income</option>
            <option value="Expenses">Expenses</option>
          </select>
        </div>
        <div className="sa-form-row">
          <span className="sa-form-label">Gross Profit</span>
          <label className="flex items-center gap-2 cursor-pointer text-[13px] text-[var(--sa-text-secondary)]">
            <input
              type="checkbox"
              checked={affectsGrossProfit}
              onChange={(e) => setAffectsGrossProfit(e.target.checked)}
              className="accent-[var(--sa-navy)] w-3.5 h-3.5"
            />
            <span>Group affects Gross Profit</span>
          </label>
        </div>
      </div>
      <div className="sa-classic-footer">
        <button type="button" onClick={onCancel} className="sa-btn">
          Cancel
        </button>
        <button type="submit" className="sa-btn-primary">
          Accept / Save
        </button>
      </div>
    </form>
  );
}

export function StockItemForm({
  initial,
  company,
  dataset,
  onSave,
  onQuickSaveMaster,
  onCancel,
}: {
  initial: Partial<StockItem>;
  company: Company;
  dataset: CompanyDataset;
  onSave: (data: Record<string, unknown>, label: string) => Promise<void>;
  onQuickSaveMaster?: (subCol: string, data: Record<string, unknown>, label: string) => Promise<string>;
  onCancel: () => void;
}) {
  const [name, setName] = useState(initial.name || '');
  const [sku, setSku] = useState(initial.sku || '');
  const [barcode, setBarcode] = useState(initial.barcode || '');
  const [hsnCode, setHsnCode] = useState(initial.hsnCode || '');
  const [stockGroupId, setStockGroupId] = useState(initial.stockGroupId || '');
  const [stockCategoryId, setStockCategoryId] = useState(initial.stockCategoryId || '');
  const [unitSymbol, setUnitSymbol] = useState(initial.unitSymbol || dataset.units[0]?.symbol || 'Nos');
  const [godownId, setGodownId] = useState(initial.godownId || dataset.godowns[0]?.id || '');
  const [gstRate, setGstRate] = useState(String(initial.gstRate ?? 18));
  const [cessRate, setCessRate] = useState(String(initial.cessRate ?? 0));
  const [purchaseRate, setPurchaseRate] = useState(
    initial.purchaseRatePaise ? String(fromMinor(initial.purchaseRatePaise)) : '0'
  );
  const [salesRate, setSalesRate] = useState(initial.salesRatePaise ? String(fromMinor(initial.salesRatePaise)) : '0');
  const [mrp, setMrp] = useState(initial.mrpPaise ? String(fromMinor(initial.mrpPaise)) : '0');
  const [openingQty, setOpeningQty] = useState(String(initial.openingQty ?? 0));
  const [openingRate, setOpeningRate] = useState(
    initial.openingRatePaise ? String(fromMinor(initial.openingRatePaise)) : '0'
  );
  const [reorderLevel, setReorderLevel] = useState(String(initial.reorderLevel ?? 0));
  const [minStock, setMinStock] = useState(String(initial.minStock ?? 0));
  const [maxStock, setMaxStock] = useState(String(initial.maxStock ?? 0));
  const [batchNo, setBatchNo] = useState(initial.batchNo || '');
  const [mfgDate, setMfgDate] = useState(initial.mfgDate || '');
  const [expiryDate, setExpiryDate] = useState(initial.expiryDate || '');
  const [valuationMethod, setValuationMethod] = useState<'FIFO' | 'Weighted Average'>(
    initial.valuationMethod || 'Weighted Average'
  );
  const [bomEnabled, setBomEnabled] = useState(Boolean(initial.bomEnabled));
  const [bomName, setBomName] = useState(initial.bomName || '');
  const [bomOutputQty, setBomOutputQty] = useState(String(initial.bomOutputQty ?? 1));
  const [bomComponents, setBomComponents] = useState<
    { stockItemId: string; qty: string; godownId: string }[]
  >(() =>
    initial.bomComponents?.length
      ? initial.bomComponents.map((c) => ({
          stockItemId: c.stockItemId,
          qty: String(c.qty),
          godownId: c.godownId || '',
        }))
      : [{ stockItemId: '', qty: '1', godownId: '' }]
  );
  const todayIso = new Date().toISOString().slice(0, 10);
  const [stdCostHistory, setStdCostHistory] = useState<StandardRateEntry[]>(() =>
    sortRateHistory(initial.standardCostHistory, 'desc')
  );
  const [stdPriceHistory, setStdPriceHistory] = useState<StandardRateEntry[]>(() =>
    sortRateHistory(initial.standardPriceHistory, 'desc')
  );
  const [showRateHistory, setShowRateHistory] = useState<boolean>(
    () =>
      Boolean(
        (initial.standardCostHistory && initial.standardCostHistory.length > 0) ||
          (initial.standardPriceHistory && initial.standardPriceHistory.length > 0)
      )
  );
  const [newCostDate, setNewCostDate] = useState(todayIso);
  const [newCostRate, setNewCostRate] = useState('');
  const [newCostNote, setNewCostNote] = useState('');
  const [newPriceDate, setNewPriceDate] = useState(todayIso);
  const [newPriceRate, setNewPriceRate] = useState('');
  const [newPriceNote, setNewPriceNote] = useState('');
  const [autoLogRateChange, setAutoLogRateChange] = useState(true);
  const [err, setErr] = useState('');
  const [quickNotice, setQuickNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const [quickModal, setQuickModal] = useState<'stockGroups' | 'stockCategories' | 'units' | null>(null);
  const [localGroups, setLocalGroups] = useState<Pick<StockGroup, 'id' | 'name' | 'parentGroupId' | 'parentGroupName'>[]>([]);
  const [localCategories, setLocalCategories] = useState<Pick<StockCategory, 'id' | 'name' | 'parentCategoryName'>[]>([]);
  const [localUnits, setLocalUnits] = useState<Pick<UnitOfMeasure, 'id' | 'symbol' | 'formalName' | 'decimalPlaces'>[]>([]);
  const formRef = useRef<HTMLFormElement>(null);

  const availableGroups = useMemo(() => {
    const map = new Map<string, { id: string; name: string; parentGroupId?: string; parentGroupName?: string }>();
    for (const g of dataset.stockGroups) map.set(g.id, g);
    for (const g of localGroups) if (!map.has(g.id)) map.set(g.id, g);
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [dataset.stockGroups, localGroups]);

  const availableCategories = useMemo(() => {
    const map = new Map<string, { id: string; name: string; parentCategoryName?: string }>();
    for (const c of dataset.stockCategories) map.set(c.id, c);
    for (const c of localCategories) if (!map.has(c.id)) map.set(c.id, c);
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [dataset.stockCategories, localCategories]);

  const availableUnits = useMemo(() => {
    const map = new Map<string, { id: string; symbol: string; formalName: string; decimalPlaces: number }>();
    for (const u of dataset.units) map.set(u.symbol.toLowerCase(), u);
    for (const u of localUnits) if (!map.has(u.symbol.toLowerCase())) map.set(u.symbol.toLowerCase(), u);
    return Array.from(map.values()).sort((a, b) => a.symbol.localeCompare(b.symbol));
  }, [dataset.units, localUnits]);

  const canQuickCreate = Boolean(onQuickSaveMaster);

  const handleSubmit = async () => {
    setErr('');
    if (!name.trim()) {
      setErr('Item Name is required.');
      return;
    }
    const oq = Number(openingQty) || 0;
    const or = toMinor(openingRate || purchaseRate);
    const sg = availableGroups.find((g) => g.id === stockGroupId);
    const sc = availableCategories.find((c) => c.id === stockCategoryId);
    const gdw = dataset.godowns.find((g) => g.id === godownId);
    const outQty = Number(bomOutputQty) || 1;
    const cleanedBomComponents: BomComponent[] = bomEnabled
      ? bomComponents
          .filter((r) => r.stockItemId && Number(r.qty) > 0)
          .slice(0, 50)
          .map((r) => {
            const compItem = dataset.stockItems.find((i) => i.id === r.stockItemId);
            return {
              stockItemId: r.stockItemId,
              stockItemName: compItem?.name || 'Item',
              unitSymbol: compItem?.unitSymbol || 'Nos',
              qty: Number(r.qty),
              ...(r.godownId ? { godownId: r.godownId } : {}),
              ratePaise: compItem?.purchaseRatePaise || compItem?.openingRatePaise || 0,
            };
          })
      : [];

    if (bomEnabled && outQty <= 0) {
      setErr('BOM Output Qty must be greater than 0.');
      return;
    }

    const nextPurchasePaise = toMinor(purchaseRate);
    const nextSalesPaise = toMinor(salesRate);
    let nextCostHist = [...stdCostHistory];
    let nextPriceHist = [...stdPriceHistory];
    if (autoLogRateChange && initial.id) {
      if (
        typeof initial.purchaseRatePaise === 'number' &&
        initial.purchaseRatePaise > 0 &&
        nextPurchasePaise !== initial.purchaseRatePaise
      ) {
        if (!nextCostHist.some((h) => h.ratePaise === initial.purchaseRatePaise)) {
          nextCostHist.push({
            effectiveFrom: company.fyStart || todayIso,
            ratePaise: initial.purchaseRatePaise,
            note: 'Previous rate',
          });
        }
        nextCostHist.push({
          effectiveFrom: todayIso,
          ratePaise: nextPurchasePaise,
          note: 'Updated master rate',
        });
      }
      if (
        typeof initial.salesRatePaise === 'number' &&
        initial.salesRatePaise > 0 &&
        nextSalesPaise !== initial.salesRatePaise
      ) {
        if (!nextPriceHist.some((h) => h.ratePaise === initial.salesRatePaise)) {
          nextPriceHist.push({
            effectiveFrom: company.fyStart || todayIso,
            ratePaise: initial.salesRatePaise,
            note: 'Previous rate',
          });
        }
        nextPriceHist.push({
          effectiveFrom: todayIso,
          ratePaise: nextSalesPaise,
          note: 'Updated master rate',
        });
      }
    }
    const cleanedCostHistory = sanitizeRateHistory(nextCostHist);
    const cleanedPriceHistory = sanitizeRateHistory(nextPriceHist);

    setSaving(true);
    try {
      await onSave(
        {
          id: initial.id || makeSafeId('itm'),
          name: name.trim(),
          sku: sku.trim(),
          barcode: barcode.trim(),
          hsnCode: hsnCode.trim(),
          stockGroupId,
          stockGroupName: sg?.name || 'Primary',
          stockCategoryId,
          stockCategoryName: sc?.name || '',
          unitSymbol,
          godownId,
          godownName: gdw?.name || 'Main Location',
          gstRate: Number(gstRate) || 0,
          cessRate: Number(cessRate) || 0,
          purchaseRatePaise: nextPurchasePaise,
          salesRatePaise: nextSalesPaise,
          mrpPaise: toMinor(mrp),
          openingQty: oq,
          openingRatePaise: or,
          openingValuePaise: Math.round(oq * or),
          reorderLevel: Number(reorderLevel) || 0,
          minStock: Number(minStock) || 0,
          maxStock: Number(maxStock) || 0,
          batchNo: batchNo.trim(),
          mfgDate,
          expiryDate,
          valuationMethod,
          bomEnabled,
          bomName: bomEnabled ? bomName.trim() || 'Standard BOM' : '',
          bomOutputQty: bomEnabled ? outQty : 1,
          bomComponents: bomEnabled ? cleanedBomComponents : [],
          standardCostHistory: cleanedCostHistory,
          standardPriceHistory: cleanedPriceHistory,
        },
        name.trim()
      );
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (quickModal) return;
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (matchesCharKey(e, 's') || matchesCharKey(e, 'a'))) {
        e.preventDefault();
        e.stopPropagation();
        void handleSubmit();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      } else if (e.key === 'Enter' && formRef.current?.contains(e.target as Node)) {
        moveFocusNextOnEnter(e, formRef.current);
      }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  });

  return (
    <form
      ref={formRef}
      onSubmit={(e) => {
        e.preventDefault();
        void handleSubmit();
      }}
      className="sa-classic-sheet text-sm"
    >
      <div className="sa-classic-titlebar">
        <div>
          <h2 className="sa-classic-title">
            {initial.id ? `Stock Item Alteration — ${initial.name}` : 'Stock Item Creation'}
          </h2>
          <div className="sa-classic-subtitle">Inventory item master, tax, pricing &amp; opening stock</div>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={onCancel} className="sa-btn">
            Cancel
          </button>
          <button type="submit" disabled={saving} className="sa-btn-primary">
            {saving ? 'Saving...' : 'Save (Ctrl+S)'}
          </button>
        </div>
      </div>

      {err && (
        <div className="px-4 py-2 bg-red-50 dark:bg-red-950/40 border-b border-red-300 dark:border-red-800 text-[13px] font-medium text-red-700 dark:text-red-300">
          {err}
        </div>
      )}

      {quickNotice && !err && (
        <div className="px-4 py-1.5 bg-teal-50 dark:bg-teal-950/40 border-b border-teal-200 dark:border-teal-800 text-[12.5px] font-medium text-teal-800 dark:text-teal-200">
          {quickNotice}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 lg:divide-x divide-[var(--sa-border)]">
        {/* Left Column: Identification & Opening Stock */}
        <div className="p-4 space-y-5">
          <div>
            <div className="sa-classic-group-title">Item Details</div>
            <div className="space-y-2">
              <div className="sa-form-row">
                <span className="sa-form-label">Item Name *</span>
                <input
                  autoFocus
                  className="sa-input w-full font-semibold"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
              <div className="sa-form-row">
                <span className="sa-form-label">SKU / Code</span>
                <input className="sa-input w-full font-mono" value={sku} onChange={(e) => setSku(e.target.value)} />
              </div>
              <div className="sa-form-row">
                <span className="sa-form-label">Barcode</span>
                <input className="sa-input w-full font-mono" value={barcode} onChange={(e) => setBarcode(e.target.value)} />
              </div>
              <div className="sa-form-row">
                <span className="sa-form-label">Under Group</span>
                <div className="flex items-center gap-1.5 w-full min-w-0">
                  <select
                    className="sa-input flex-1 min-w-0"
                    value={stockGroupId}
                    onChange={(e) => setStockGroupId(e.target.value)}
                    onKeyDown={(e) => {
                      if (canQuickCreate && e.altKey && matchesCharKey(e.nativeEvent, 'c')) {
                        e.preventDefault();
                        e.stopPropagation();
                        setQuickModal('stockGroups');
                      }
                    }}
                  >
                    <option value="">Primary</option>
                    {availableGroups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                  {canQuickCreate && (
                    <button
                      type="button"
                      onClick={() => setQuickModal('stockGroups')}
                      className="sa-btn px-2 py-1 text-[12px] shrink-0"
                      title="Create New Stock Group (Alt+C)"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>New</span>
                    </button>
                  )}
                </div>
              </div>
              <div className="sa-form-row">
                <span className="sa-form-label">Category</span>
                <div className="flex items-center gap-1.5 w-full min-w-0">
                  <select
                    className="sa-input flex-1 min-w-0"
                    value={stockCategoryId}
                    onChange={(e) => setStockCategoryId(e.target.value)}
                    onKeyDown={(e) => {
                      if (canQuickCreate && e.altKey && matchesCharKey(e.nativeEvent, 'c')) {
                        e.preventDefault();
                        e.stopPropagation();
                        setQuickModal('stockCategories');
                      }
                    }}
                  >
                    <option value="">None</option>
                    {availableCategories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  {canQuickCreate && (
                    <button
                      type="button"
                      onClick={() => setQuickModal('stockCategories')}
                      className="sa-btn px-2 py-1 text-[12px] shrink-0"
                      title="Create New Stock Category (Alt+C)"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>New</span>
                    </button>
                  )}
                </div>
              </div>
              <div className="sa-form-row">
                <span className="sa-form-label">Unit</span>
                <div className="flex items-center gap-1.5">
                  <select
                    className="sa-input w-32 font-semibold"
                    value={unitSymbol}
                    onChange={(e) => setUnitSymbol(e.target.value)}
                    onKeyDown={(e) => {
                      if (canQuickCreate && e.altKey && matchesCharKey(e.nativeEvent, 'c')) {
                        e.preventDefault();
                        e.stopPropagation();
                        setQuickModal('units');
                      }
                    }}
                  >
                    {availableUnits.map((u) => (
                      <option key={u.id} value={u.symbol}>
                        {u.symbol}
                      </option>
                    ))}
                  </select>
                  {canQuickCreate && (
                    <button
                      type="button"
                      onClick={() => setQuickModal('units')}
                      className="sa-btn px-2 py-1 text-[12px] shrink-0"
                      title="Create New Unit (Alt+C)"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>New</span>
                    </button>
                  )}
                </div>
              </div>
              <div className="sa-form-row">
                <span className="sa-form-label">Default Godown</span>
                <select className="sa-input w-full" value={godownId} onChange={(e) => setGodownId(e.target.value)}>
                  {dataset.godowns.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          <div>
            <div className="sa-classic-group-title">Opening Stock &amp; Valuation</div>
            <div className="space-y-2">
              <div className="sa-form-row">
                <span className="sa-form-label">Opening Qty</span>
                <input
                  className="sa-input w-36 font-mono text-right"
                  value={openingQty}
                  onChange={(e) => setOpeningQty(e.target.value)}
                />
              </div>
              <div className="sa-form-row">
                <span className="sa-form-label">Opening Rate</span>
                <input
                  className="sa-input w-36 font-mono text-right"
                  value={openingRate}
                  onChange={(e) => setOpeningRate(e.target.value)}
                />
              </div>
              <div className="sa-form-row">
                <span className="sa-form-label">Valuation Method</span>
                <select
                  className="sa-input w-full"
                  value={valuationMethod}
                  onChange={(e) => setValuationMethod(e.target.value as 'FIFO' | 'Weighted Average')}
                >
                  <option value="Weighted Average">Weighted Average</option>
                  <option value="FIFO">FIFO</option>
                </select>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Tax & Pricing, Stock Levels & Batch */}
        <div className="p-4 space-y-5 border-t lg:border-t-0 border-[var(--sa-border)]">
          <div>
            <div className="sa-classic-group-title">Tax &amp; Pricing</div>
            <div className="space-y-2">
              <div className="sa-form-row">
                <span className="sa-form-label">HSN / SAC</span>
                <input className="sa-input w-full font-mono" value={hsnCode} onChange={(e) => setHsnCode(e.target.value)} />
              </div>
              <div className="sa-form-row">
                <span className="sa-form-label">Tax Rate / Cess</span>
                <div className="flex items-center gap-1.5">
                  <select className="sa-input w-24 font-mono" value={gstRate} onChange={(e) => setGstRate(e.target.value)}>
                    {(company.gstRates || DEFAULT_GST_RATES).map((r) => (
                      <option key={r} value={r}>
                        {r}%
                      </option>
                    ))}
                  </select>
                  <input
                    className="sa-input flex-1 font-mono text-right"
                    placeholder="Cess %"
                    value={cessRate}
                    onChange={(e) => setCessRate(e.target.value)}
                  />
                </div>
              </div>
              <div className="sa-form-row">
                <span className="sa-form-label">Purchase Rate</span>
                <input
                  className="sa-input w-40 font-mono text-right"
                  value={purchaseRate}
                  onChange={(e) => setPurchaseRate(e.target.value)}
                />
              </div>
              <div className="sa-form-row">
                <span className="sa-form-label">Sales Rate</span>
                <input
                  className="sa-input w-40 font-mono text-right"
                  value={salesRate}
                  onChange={(e) => setSalesRate(e.target.value)}
                />
              </div>
              <div className="sa-form-row">
                <span className="sa-form-label">MRP</span>
                <input
                  className="sa-input w-40 font-mono text-right"
                  value={mrp}
                  onChange={(e) => setMrp(e.target.value)}
                />
              </div>
            </div>
          </div>

          <div>
            <div className="sa-classic-group-title">Stock Levels &amp; Batch</div>
            <div className="space-y-2">
              <div className="sa-form-row">
                <span className="sa-form-label">Reorder Level</span>
                <input
                  className="sa-input w-36 font-mono text-right"
                  value={reorderLevel}
                  onChange={(e) => setReorderLevel(e.target.value)}
                />
              </div>
              <div className="sa-form-row">
                <span className="sa-form-label">Min / Max Stock</span>
                <div className="grid grid-cols-2 gap-1.5">
                  <input
                    className="sa-input w-full font-mono text-right"
                    placeholder="Min"
                    value={minStock}
                    onChange={(e) => setMinStock(e.target.value)}
                  />
                  <input
                    className="sa-input w-full font-mono text-right"
                    placeholder="Max"
                    value={maxStock}
                    onChange={(e) => setMaxStock(e.target.value)}
                  />
                </div>
              </div>
              <div className="sa-form-row">
                <span className="sa-form-label">Batch No.</span>
                <input className="sa-input w-full font-mono" value={batchNo} onChange={(e) => setBatchNo(e.target.value)} />
              </div>
              <div className="sa-form-row">
                <span className="sa-form-label">Mfg Date</span>
                <input type="date" className="sa-input w-44 font-mono" value={mfgDate} onChange={(e) => setMfgDate(e.target.value)} />
              </div>
              <div className="sa-form-row">
                <span className="sa-form-label">Expiry Date</span>
                <input type="date" className="sa-input w-44 font-mono" value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Standard Cost & Selling Price History (Date-Effective) */}
      <div className="border-t border-[var(--sa-border)] p-4 space-y-3 bg-[var(--sa-surface-alt)]/50">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setShowRateHistory((v) => !v)}
            className="inline-flex items-center gap-2 cursor-pointer text-left"
          >
            {showRateHistory ? (
              <ChevronDown className="w-4 h-4 text-[var(--sa-accent-text)]" />
            ) : (
              <ChevronRight className="w-4 h-4 text-[var(--sa-accent-text)]" />
            )}
            <History className="w-4 h-4 text-[var(--sa-accent-text)]" />
            <span className="text-[13px] font-bold text-[var(--sa-text)] uppercase tracking-wide">
              Standard Cost &amp; Selling Price History
            </span>
            <span className="text-[11.5px] font-mono text-[var(--sa-muted)]">
              ({stdCostHistory.length} cost · {stdPriceHistory.length} price)
            </span>
          </button>
          {initial.id && (
            <label className="inline-flex items-center gap-1.5 text-[12px] text-[var(--sa-text-secondary)] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={autoLogRateChange}
                onChange={(e) => setAutoLogRateChange(e.target.checked)}
                className="w-3.5 h-3.5 accent-[var(--sa-accent)]"
              />
              <span>Auto-archive old rate on change</span>
            </label>
          )}
        </div>

        {showRateHistory && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Standard Cost (Purchase) History */}
            <div className="border border-[var(--sa-border)] rounded-[3px] bg-[var(--sa-surface)] overflow-hidden">
              <div className="px-3 py-1.5 bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border)] text-[12px] font-bold text-[var(--sa-text)] flex items-center justify-between">
                <span>Standard Cost History (Purchase)</span>
                <button
                  type="button"
                  onClick={() => {
                    const ratePaise = toMinor(purchaseRate);
                    if (!newCostDate) return;
                    setStdCostHistory((prev) =>
                      sortRateHistory(
                        sanitizeRateHistory([
                          ...prev,
                          { effectiveFrom: newCostDate, ratePaise, note: 'Snapshot from master' },
                        ]),
                        'desc'
                      )
                    );
                  }}
                  className="text-[11px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer"
                >
                  + Snapshot Current ({purchaseRate || '0'})
                </button>
              </div>
              <div className="p-2.5 space-y-2">
                <div className="grid grid-cols-[120px_90px_1fr_auto] gap-1.5 items-center">
                  <input
                    type="date"
                    value={newCostDate}
                    onChange={(e) => setNewCostDate(e.target.value)}
                    className="sa-input px-1.5 py-1 text-[12px] font-mono"
                    title="Effective From Date"
                  />
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder="Cost"
                    value={newCostRate}
                    onChange={(e) => setNewCostRate(e.target.value)}
                    className="sa-input px-1.5 py-1 text-[12px] font-mono text-right"
                  />
                  <input
                    type="text"
                    placeholder="Reason / Note"
                    value={newCostNote}
                    onChange={(e) => setNewCostNote(e.target.value)}
                    className="sa-input px-1.5 py-1 text-[12px]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const trimmed = newCostRate.trim();
                      if (!newCostDate || trimmed === '') return;
                      const ratePaise = toMinor(trimmed);
                      setStdCostHistory((prev) =>
                        sortRateHistory(
                          sanitizeRateHistory([
                            ...prev,
                            { effectiveFrom: newCostDate, ratePaise, note: newCostNote.trim() },
                          ]),
                          'desc'
                        )
                      );
                      setNewCostRate('');
                      setNewCostNote('');
                    }}
                    className="sa-btn px-2 py-1 text-[12px] inline-flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add
                  </button>
                </div>

                {stdCostHistory.length === 0 ? (
                  <div className="text-[12px] text-[var(--sa-muted)] py-2 text-center">
                    No historical cost entries yet.
                  </div>
                ) : (
                  <table className="w-full text-[12px] border-collapse">
                    <thead>
                      <tr className="border-b border-[var(--sa-border)] text-[var(--sa-muted)]">
                        <th className="py-1 text-left font-semibold">Effective From</th>
                        <th className="py-1 text-right font-semibold">Std. Cost</th>
                        <th className="py-1 pl-2 text-left font-semibold">Note</th>
                        <th className="py-1 w-7" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--sa-border)]/60">
                      {stdCostHistory.map((row) => (
                        <tr key={row.effectiveFrom}>
                          <td className="py-1 font-mono">{row.effectiveFrom}</td>
                          <td className="py-1 text-right font-mono font-semibold tabular-nums">
                            {formatMoney(row.ratePaise, {
                              symbol: company.currencySymbol,
                              decimals: company.decimalPlaces,
                              showZero: true,
                            })}
                          </td>
                          <td className="py-1 pl-2 text-[var(--sa-muted)] truncate max-w-[140px]">
                            {row.note || '—'}
                          </td>
                          <td className="py-1 text-right">
                            <button
                              type="button"
                              onClick={() =>
                                setStdCostHistory((prev) =>
                                  prev.filter((x) => x.effectiveFrom !== row.effectiveFrom)
                                )
                              }
                              className="text-[var(--sa-danger)] hover:opacity-80 cursor-pointer p-0.5"
                              title="Remove entry"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>

            {/* Standard Selling Price History */}
            <div className="border border-[var(--sa-border)] rounded-[3px] bg-[var(--sa-surface)] overflow-hidden">
              <div className="px-3 py-1.5 bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border)] text-[12px] font-bold text-[var(--sa-text)] flex items-center justify-between">
                <span>Standard Selling Price History (Sales)</span>
                <button
                  type="button"
                  onClick={() => {
                    const ratePaise = toMinor(salesRate);
                    if (!newPriceDate) return;
                    setStdPriceHistory((prev) =>
                      sortRateHistory(
                        sanitizeRateHistory([
                          ...prev,
                          { effectiveFrom: newPriceDate, ratePaise, note: 'Snapshot from master' },
                        ]),
                        'desc'
                      )
                    );
                  }}
                  className="text-[11px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer"
                >
                  + Snapshot Current ({salesRate || '0'})
                </button>
              </div>
              <div className="p-2.5 space-y-2">
                <div className="grid grid-cols-[120px_90px_1fr_auto] gap-1.5 items-center">
                  <input
                    type="date"
                    value={newPriceDate}
                    onChange={(e) => setNewPriceDate(e.target.value)}
                    className="sa-input px-1.5 py-1 text-[12px] font-mono"
                    title="Effective From Date"
                  />
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder="Price"
                    value={newPriceRate}
                    onChange={(e) => setNewPriceRate(e.target.value)}
                    className="sa-input px-1.5 py-1 text-[12px] font-mono text-right"
                  />
                  <input
                    type="text"
                    placeholder="Reason / Note"
                    value={newPriceNote}
                    onChange={(e) => setNewPriceNote(e.target.value)}
                    className="sa-input px-1.5 py-1 text-[12px]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const trimmed = newPriceRate.trim();
                      if (!newPriceDate || trimmed === '') return;
                      const ratePaise = toMinor(trimmed);
                      setStdPriceHistory((prev) =>
                        sortRateHistory(
                          sanitizeRateHistory([
                            ...prev,
                            { effectiveFrom: newPriceDate, ratePaise, note: newPriceNote.trim() },
                          ]),
                          'desc'
                        )
                      );
                      setNewPriceRate('');
                      setNewPriceNote('');
                    }}
                    className="sa-btn px-2 py-1 text-[12px] inline-flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add
                  </button>
                </div>

                {stdPriceHistory.length === 0 ? (
                  <div className="text-[12px] text-[var(--sa-muted)] py-2 text-center">
                    No historical selling price entries yet.
                  </div>
                ) : (
                  <table className="w-full text-[12px] border-collapse">
                    <thead>
                      <tr className="border-b border-[var(--sa-border)] text-[var(--sa-muted)]">
                        <th className="py-1 text-left font-semibold">Effective From</th>
                        <th className="py-1 text-right font-semibold">Std. Price</th>
                        <th className="py-1 pl-2 text-left font-semibold">Note</th>
                        <th className="py-1 w-7" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--sa-border)]/60">
                      {stdPriceHistory.map((row) => (
                        <tr key={row.effectiveFrom}>
                          <td className="py-1 font-mono">{row.effectiveFrom}</td>
                          <td className="py-1 text-right font-mono font-semibold tabular-nums">
                            {formatMoney(row.ratePaise, {
                              symbol: company.currencySymbol,
                              decimals: company.decimalPlaces,
                              showZero: true,
                            })}
                          </td>
                          <td className="py-1 pl-2 text-[var(--sa-muted)] truncate max-w-[140px]">
                            {row.note || '—'}
                          </td>
                          <td className="py-1 text-right">
                            <button
                              type="button"
                              onClick={() =>
                                setStdPriceHistory((prev) =>
                                  prev.filter((x) => x.effectiveFrom !== row.effectiveFrom)
                                )
                              }
                              className="text-[var(--sa-danger)] hover:opacity-80 cursor-pointer p-0.5"
                              title="Remove entry"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Bill of Materials (BOM) Section */}
      <div className="border-t border-[var(--sa-border)] p-4 space-y-3 bg-[var(--sa-surface)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="inline-flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={bomEnabled}
              onChange={(e) => setBomEnabled(e.target.checked)}
              className="w-4 h-4 accent-[var(--sa-accent)]"
            />
            <span className="text-[13px] font-bold text-[var(--sa-text)] uppercase tracking-wide">
              Bill of Materials (BOM) — Manufacturing / Assembly Recipe
            </span>
          </label>
          {bomEnabled && (() => {
            const totalRawCost = bomComponents.reduce((sum, r) => {
              const comp = dataset.stockItems.find((i) => i.id === r.stockItemId);
              const q = Number(r.qty) || 0;
              const rate = comp ? comp.purchaseRatePaise || comp.openingRatePaise || 0 : 0;
              return sum + Math.round(q * rate);
            }, 0);
            const outQty = Number(bomOutputQty) > 0 ? Number(bomOutputQty) : 1;
            const unitCost = Math.round(totalRawCost / outQty);
            return (
              <div className="text-[12px] font-mono text-[var(--sa-muted)]">
                Raw Material Cost:{' '}
                <strong className="text-[var(--sa-text)]">
                  {formatMoney(totalRawCost, { symbol: company.currencySymbol, decimals: company.decimalPlaces, showZero: true })}
                </strong>{' '}
                · Est. Cost / {unitSymbol || 'unit'}:{' '}
                <strong className="text-[var(--sa-accent-text)]">
                  {formatMoney(unitCost, { symbol: company.currencySymbol, decimals: company.decimalPlaces, showZero: true })}
                </strong>
              </div>
            );
          })()}
        </div>

        {bomEnabled && (
          <div className="space-y-3 pt-1">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-2xl">
              <div className="sa-form-row">
                <span className="sa-form-label">BOM Name</span>
                <input
                  className="sa-input w-full"
                  placeholder="e.g. Standard Recipe"
                  value={bomName}
                  onChange={(e) => setBomName(e.target.value)}
                />
              </div>
              <div className="sa-form-row">
                <span className="sa-form-label">Output Qty ({unitSymbol || 'unit'})</span>
                <input
                  type="number"
                  min={0.001}
                  step="any"
                  className="sa-input w-32 font-mono text-right"
                  value={bomOutputQty}
                  onChange={(e) => setBomOutputQty(e.target.value)}
                />
              </div>
            </div>

            <div className="overflow-x-auto border border-[var(--sa-border)] rounded-[2px]">
              <table className="w-full text-[13px] border-collapse">
                <thead>
                  <tr className="bg-[var(--sa-navy)] text-white text-left">
                    <th className="px-2.5 py-1.5 font-semibold">Raw Material / Component</th>
                    <th className="px-2.5 py-1.5 font-semibold w-24 text-right">Qty</th>
                    <th className="px-2.5 py-1.5 font-semibold w-16">Unit</th>
                    <th className="px-2.5 py-1.5 font-semibold w-40">Default Godown</th>
                    <th className="px-2.5 py-1.5 font-semibold w-28 text-right">Est. Cost</th>
                    <th className="px-2 py-1.5 w-10" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--sa-border)]">
                  {bomComponents.map((row, idx) => {
                    const comp = dataset.stockItems.find((i) => i.id === row.stockItemId);
                    const rate = comp ? comp.purchaseRatePaise || comp.openingRatePaise || 0 : 0;
                    const estCost = Math.round((Number(row.qty) || 0) * rate);
                    return (
                      <tr key={idx} className="bg-[var(--sa-surface)]">
                        <td className="px-2 py-1.5">
                          <select
                            className="sa-input w-full"
                            value={row.stockItemId}
                            onChange={(e) =>
                              setBomComponents((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, stockItemId: e.target.value } : r))
                              )
                            }
                          >
                            <option value="">Select component item…</option>
                            {dataset.stockItems
                              .filter((it) => it.id !== initial.id)
                              .map((it) => (
                                <option key={it.id} value={it.id}>
                                  {it.name} ({it.unitSymbol})
                                </option>
                              ))}
                          </select>
                        </td>
                        <td className="px-2 py-1.5">
                          <input
                            type="number"
                            min={0}
                            step="any"
                            className="sa-input w-full font-mono text-right"
                            value={row.qty}
                            onChange={(e) =>
                              setBomComponents((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, qty: e.target.value } : r))
                              )
                            }
                          />
                        </td>
                        <td className="px-2.5 py-1.5 text-[var(--sa-muted)] font-mono">
                          {comp?.unitSymbol || '—'}
                        </td>
                        <td className="px-2 py-1.5">
                          <select
                            className="sa-input w-full"
                            value={row.godownId}
                            onChange={(e) =>
                              setBomComponents((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, godownId: e.target.value } : r))
                              )
                            }
                          >
                            <option value="">Default</option>
                            {dataset.godowns.map((g) => (
                              <option key={g.id} value={g.id}>
                                {g.name}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-2.5 py-1.5 text-right font-mono tabular-nums text-[var(--sa-text)]">
                          {comp
                            ? formatMoney(estCost, {
                                symbol: company.currencySymbol,
                                decimals: company.decimalPlaces,
                                showZero: true,
                              })
                            : '—'}
                        </td>
                        <td className="px-2 py-1.5 text-center">
                          <button
                            type="button"
                            onClick={() =>
                              setBomComponents((prev) =>
                                prev.length <= 1
                                  ? [{ stockItemId: '', qty: '1', godownId: '' }]
                                  : prev.filter((_, i) => i !== idx)
                              )
                            }
                            className="text-[var(--sa-muted)] hover:text-[var(--sa-danger)] p-1 cursor-pointer"
                            title="Remove component"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setBomComponents((prev) => [...prev, { stockItemId: '', qty: '1', godownId: '' }])}
                className="sa-btn text-[12.5px]"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Component</span>
              </button>
              <span className="text-[11.5px] text-[var(--sa-muted)]">
                Use this recipe in <strong>Stock Journal (Alt+F7) → Build from BOM</strong>
              </span>
            </div>
          </div>
        )}
      </div>

      <div className="sa-classic-footer">
        <span className="mr-auto text-[12px] text-[var(--sa-muted)] hidden sm:inline">
          Enter: Next Field · Ctrl+S: Save · Esc: Cancel
        </span>
        <button type="button" onClick={onCancel} className="sa-btn">
          Cancel
        </button>
        <button type="submit" disabled={saving} className="sa-btn-primary">
          {saving ? 'Saving...' : 'Accept / Save'}
        </button>
      </div>

      {quickModal && onQuickSaveMaster && (
        <QuickInventoryMasterModal
          kind={quickModal}
          existingGroups={availableGroups}
          existingCategories={availableCategories}
          existingUnits={availableUnits}
          onSave={async (data, label) => {
            const savedId = await onQuickSaveMaster(quickModal, data, label);
            if (quickModal === 'stockGroups') {
              setLocalGroups((prev) => [
                ...prev,
                {
                  id: savedId,
                  name: String(data.name || label),
                  parentGroupId: String(data.parentGroupId || ''),
                  parentGroupName: String(data.parentGroupName || 'Primary'),
                },
              ]);
              setStockGroupId(savedId);
              setQuickNotice(`Created stock group "${label}" and selected it.`);
            } else if (quickModal === 'stockCategories') {
              setLocalCategories((prev) => [
                ...prev,
                {
                  id: savedId,
                  name: String(data.name || label),
                  parentCategoryName: String(data.parentCategoryName || ''),
                },
              ]);
              setStockCategoryId(savedId);
              setQuickNotice(`Created stock category "${label}" and selected it.`);
            } else {
              const sym = String(data.symbol || label);
              setLocalUnits((prev) => [
                ...prev,
                {
                  id: savedId,
                  symbol: sym,
                  formalName: String(data.formalName || sym),
                  decimalPlaces: Number(data.decimalPlaces) || 0,
                },
              ]);
              setUnitSymbol(sym);
              setQuickNotice(`Created unit "${sym}" and selected it.`);
            }
            setQuickModal(null);
          }}
          onClose={() => setQuickModal(null)}
        />
      )}
    </form>
  );
}

function QuickInventoryMasterModal({
  kind,
  existingGroups,
  existingCategories,
  existingUnits,
  onSave,
  onClose,
}: {
  kind: 'stockGroups' | 'stockCategories' | 'units';
  existingGroups: { id: string; name: string }[];
  existingCategories: { id: string; name: string }[];
  existingUnits: { id: string; symbol: string }[];
  onSave: (data: Record<string, unknown>, label: string) => Promise<void>;
  onClose: () => void;
}) {
  const [primaryValue, setPrimaryValue] = useState('');
  const [secondaryValue, setSecondaryValue] = useState('');
  const [decimals, setDecimals] = useState('0');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const boxRef = useRef<HTMLDivElement>(null);

  const title =
    kind === 'stockGroups'
      ? 'Quick Create Stock Group'
      : kind === 'stockCategories'
      ? 'Quick Create Stock Category'
      : 'Quick Create Unit';

  const handleSave = async () => {
    if (savingRef.current) return;
    setError('');
    const trimmed = primaryValue.trim();
    if (!trimmed) {
      setError(kind === 'units' ? 'Unit symbol is required.' : 'Name is required.');
      return;
    }
    if (kind === 'stockGroups') {
      if (existingGroups.some((g) => g.name.trim().toLowerCase() === trimmed.toLowerCase())) {
        setError(`Stock group "${trimmed}" already exists.`);
        return;
      }
    } else if (kind === 'stockCategories') {
      if (existingCategories.some((c) => c.name.trim().toLowerCase() === trimmed.toLowerCase())) {
        setError(`Stock category "${trimmed}" already exists.`);
        return;
      }
    } else if (existingUnits.some((u) => u.symbol.trim().toLowerCase() === trimmed.toLowerCase())) {
      setError(`Unit "${trimmed}" already exists.`);
      return;
    }

    savingRef.current = true;
    setSaving(true);
    try {
      const id = makeSafeId(kind === 'stockGroups' ? 'sgr' : kind === 'stockCategories' ? 'sca' : 'uni');
      let payload: Record<string, unknown>;
      if (kind === 'stockGroups') {
        const parent = existingGroups.find((g) => g.id === secondaryValue);
        payload = {
          id,
          name: trimmed,
          parentGroupId: parent?.id || '',
          parentGroupName: parent?.name || 'Primary',
        };
      } else if (kind === 'stockCategories') {
        payload = {
          id,
          name: trimmed,
          parentCategoryName: secondaryValue || '',
        };
      } else {
        const dec = Math.max(0, Math.min(4, Math.trunc(Number(decimals) || 0)));
        payload = {
          id,
          symbol: trimmed,
          formalName: secondaryValue.trim() || trimmed,
          decimalPlaces: dec,
        };
      }
      await onSave(payload, trimmed);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if ((e.ctrlKey || e.metaKey) && !e.altKey && (matchesCharKey(e, 's') || matchesCharKey(e, 'a'))) {
        e.preventDefault();
        e.stopPropagation();
        void handleSave();
      } else if (e.key === 'Enter' && boxRef.current?.contains(e.target as Node)) {
        const target = e.target as HTMLElement;
        if (target.tagName === 'BUTTON') return;
        e.preventDefault();
        e.stopPropagation();
        void handleSave();
      }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  });

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/55 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={boxRef}
        className="w-full max-w-md rounded-[3px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-[var(--sa-navy)] text-white px-4 py-2.5 flex items-center justify-between">
          <div>
            <div className="text-[13.5px] font-bold tracking-tight">{title}</div>
            <div className="text-[11px] text-white/75">Saves instantly &amp; selects in this item</div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-white/80 hover:text-white text-xs px-2 py-0.5 rounded-[2px] border border-white/25"
          >
            Esc
          </button>
        </div>

        <div className="p-4 space-y-3">
          {error && (
            <div className="px-2.5 py-1.5 rounded-[2px] bg-red-50 dark:bg-red-950/40 border border-red-300 dark:border-red-800 text-[12.5px] text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          <div className="sa-form-row">
            <span className="sa-form-label">{kind === 'units' ? 'Symbol *' : 'Name *'}</span>
            <input
              autoFocus
              className="sa-input w-full font-semibold"
              placeholder={
                kind === 'stockGroups'
                  ? 'e.g. Electronics, Raw Material'
                  : kind === 'stockCategories'
                  ? 'e.g. Premium, Spare Parts'
                  : 'e.g. Box, Set, Kg, Pcs'
              }
              value={primaryValue}
              onChange={(e) => setPrimaryValue(e.target.value)}
            />
          </div>

          {kind === 'stockGroups' && (
            <div className="sa-form-row">
              <span className="sa-form-label">Under Group</span>
              <select className="sa-input w-full" value={secondaryValue} onChange={(e) => setSecondaryValue(e.target.value)}>
                <option value="">Primary</option>
                {existingGroups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {kind === 'stockCategories' && (
            <div className="sa-form-row">
              <span className="sa-form-label">Under Category</span>
              <select className="sa-input w-full" value={secondaryValue} onChange={(e) => setSecondaryValue(e.target.value)}>
                <option value="">Primary</option>
                {existingCategories.map((c) => (
                  <option key={c.id} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {kind === 'units' && (
            <>
              <div className="sa-form-row">
                <span className="sa-form-label">Formal Name</span>
                <input
                  className="sa-input w-full"
                  placeholder="e.g. Kilograms, Boxes"
                  value={secondaryValue}
                  onChange={(e) => setSecondaryValue(e.target.value)}
                />
              </div>
              <div className="sa-form-row">
                <span className="sa-form-label">Decimal Places</span>
                <input
                  type="number"
                  min={0}
                  max={4}
                  className="sa-input w-24 font-mono text-right"
                  value={decimals}
                  onChange={(e) => setDecimals(e.target.value)}
                />
              </div>
            </>
          )}
        </div>

        <div className="px-4 py-2.5 bg-[var(--sa-surface-alt)] border-t border-[var(--sa-border)] flex items-center justify-end gap-2">
          <span className="mr-auto text-[11.5px] text-[var(--sa-muted)]">Enter / Ctrl+S: Save</span>
          <button type="button" onClick={onClose} className="sa-btn">
            Cancel
          </button>
          <button type="button" disabled={saving} onClick={() => void handleSave()} className="sa-btn-primary">
            {saving ? 'Saving...' : 'Create & Select'}
          </button>
        </div>
      </div>
    </div>
  );
}

function GenericMasterForm({
  tab,
  initial,
  dataset,
  onSave,
  onCancel,
}: {
  tab: MasterTab;
  initial: Record<string, unknown>;
  dataset: CompanyDataset;
  onSave: (data: Record<string, unknown>, label: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [name, setName] = useState(String(initial.name || initial.symbol || ''));
  const [f1, setF1] = useState(
    String(
      initial.formalName ||
        initial.code ||
        initial.prefix ||
        initial.address ||
        initial.designation ||
        initial.ledgerId ||
        initial.stockItemId ||
        initial.categoryId ||
        ''
    )
  );
  const [f2, setF2] = useState(
    String(
      initial.baseType ||
        initial.groupName ||
        initial.nature ||
        initial.type ||
        initial.periodStart ||
        initial.exchangeRate ||
        initial.ratePercent ||
        initial.decimalPlaces ||
        ''
    )
  );
  const [f3, setF3] = useState(
    String(
      initial.numberingMethod ||
        initial.periodEnd ||
        (initial.basicSalaryPaise
          ? fromMinor(Number(initial.basicSalaryPaise || 0))
          : initial.budgetAmountPaise
          ? fromMinor(Number(initial.budgetAmountPaise || 0))
          : initial.ratePaise
          ? fromMinor(Number(initial.ratePaise || 0))
          : initial.defaultValue || '')
    )
  );
  const [f4, setF4] = useState(
    String(
      initial.hraPaise
        ? fromMinor(Number(initial.hraPaise || 0))
        : initial.thresholdPaise
        ? fromMinor(Number(initial.thresholdPaise || 0))
        : initial.nextNumber || '1'
    )
  );
  const [f5, setF5] = useState(
    String(initial.allowancesPaise ? fromMinor(Number(initial.allowancesPaise || 0)) : initial.pfRate ?? '12')
  );
  const [f6] = useState(String(initial.esiRate ?? '0.75'));
  const formRef = useRef<HTMLFormElement>(null);

  const submitForm = async () => {
    if (!name.trim()) return;
    const id = String(initial.id || makeSafeId(tab.slice(0, 3)));
    let payload: Record<string, unknown> = { id, name: name.trim() };

    if (tab === 'units') {
      payload = { id, symbol: name.trim(), formalName: f1 || name.trim(), decimalPlaces: Number(f2) || 0 };
    } else if (tab === 'godowns') {
      payload = { id, name: name.trim(), address: f1 };
    } else if (tab === 'voucherTypes') {
      const base = (f2 || 'Journal') as VoucherKind;
      payload = {
        id,
        name: name.trim(),
        baseType: base,
        abbreviation: name.slice(0, 4),
        numberingMethod: f3 === 'manual' ? 'manual' : 'automatic',
        prefix: f1 || `${name.slice(0, 3).toUpperCase()}-`,
        nextNumber: Number(f4) || 1,
        active: true,
      };
    } else if (tab === 'currencies') {
      payload = {
        id,
        symbol: name.trim(),
        formalName: f1 || name.trim(),
        exchangeRate: Number(f2) || 1,
        decimalPlaces: Number(f3) || 2,
      };
    } else if (tab === 'costCentres') {
      const cat = dataset.costCategories.find((c) => c.id === f1);
      payload = { id, name: name.trim(), categoryId: f1, categoryName: cat?.name || 'Primary Cost Category' };
    } else if (tab === 'employees') {
      payload = {
        id,
        name: name.trim(),
        code: f1 || `EMP-${Date.now().toString().slice(-3)}`,
        groupName: f2 || 'General',
        designation: String(initial.designation || 'Staff'),
        dateOfJoining: String(initial.dateOfJoining || new Date().toISOString().slice(0, 10)),
        basicSalaryPaise: toMinor(f3),
        hraPaise: toMinor(f4),
        allowancesPaise: toMinor(f5),
        pfRate: Number(f6) || 12,
        esiRate: 0.75,
        ptPaise: 20000,
        tdsPaise: 0,
      };
    } else if (tab === 'tdsSections') {
      payload = {
        id,
        code: f1 || name.trim(),
        name: name.trim(),
        nature: f2 === 'TCS' ? 'TCS' : 'TDS',
        ratePercent: Number(f3) || 1,
        thresholdPaise: toMinor(f4),
      };
    } else if (tab === 'budgets') {
      const ldg = dataset.ledgers.find((l) => l.id === f1);
      payload = {
        id,
        name: name.trim(),
        ledgerId: f1,
        ledgerName: ldg?.name || '',
        periodStart: f2 || '2026-04-01',
        periodEnd: f4 || '2027-03-31',
        budgetAmountPaise: toMinor(f3),
        type: 'Expenses',
      };
    } else if (tab === 'priceLists') {
      const itm = dataset.stockItems.find((i) => i.id === f1);
      payload = {
        id,
        name: name.trim(),
        stockItemId: f1,
        stockItemName: itm?.name || '',
        ratePaise: toMinor(f3),
        discountPercent: Number(f2) || 0,
        effectiveFrom: f4 || new Date().toISOString().slice(0, 10),
      };
    } else if (tab === 'payHeads') {
      payload = { id, name: name.trim(), type: f2 || 'Earnings', calculationType: 'Flat', defaultValue: Number(f3) || 0 };
    } else if (tab === 'attendanceTypes') {
      payload = { id, name: name.trim(), type: f2 || 'Present', unit: f1 || 'Days' };
    }

    await onSave(payload, name.trim());
  };

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (matchesCharKey(e, 's') || matchesCharKey(e, 'a'))) {
        e.preventDefault();
        e.stopPropagation();
        void submitForm();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      } else if (e.key === 'Enter' && formRef.current?.contains(e.target as Node)) {
        moveFocusNextOnEnter(e, formRef.current);
      }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  });

  return (
    <form
      ref={formRef}
      onSubmit={(e) => {
        e.preventDefault();
        void submitForm();
      }}
      className="sa-classic-sheet sa-classic-sheet-sm text-sm"
    >
      <div className="sa-classic-titlebar">
        <span className="sa-classic-title">
          {MASTER_TABS.find((t) => t.id === tab)?.label} {initial.id ? 'Alteration' : 'Creation'}
        </span>
      </div>
      <div className="p-4 space-y-2.5">
        <div className="sa-form-row">
          <span className="sa-form-label">{tab === 'units' || tab === 'currencies' ? 'Symbol *' : 'Name *'}</span>
          <input autoFocus className="sa-input w-full font-semibold" value={name} onChange={(e) => setName(e.target.value)} />
        </div>

        {tab === 'units' && (
          <>
            <div className="sa-form-row">
              <span className="sa-form-label">Formal Name</span>
              <input className="sa-input w-full" value={f1} onChange={(e) => setF1(e.target.value)} />
            </div>
            <div className="sa-form-row">
              <span className="sa-form-label">Decimal Places</span>
              <input type="number" className="sa-input w-28 font-mono" value={f2} onChange={(e) => setF2(e.target.value)} />
            </div>
          </>
        )}
        {tab === 'godowns' && (
          <div className="sa-form-row">
            <span className="sa-form-label">Address</span>
            <input className="sa-input w-full" value={f1} onChange={(e) => setF1(e.target.value)} />
          </div>
        )}
        {tab === 'voucherTypes' && (
          <>
            <div className="sa-form-row">
              <span className="sa-form-label">Prefix</span>
              <input className="sa-input w-40 font-mono" value={f1} onChange={(e) => setF1(e.target.value)} />
            </div>
            <div className="sa-form-row">
              <span className="sa-form-label">Base Type</span>
              <select className="sa-input w-full" value={f2 || 'Journal'} onChange={(e) => setF2(e.target.value)}>
                {VOUCHER_TYPES_META.map((v) => (
                  <option key={v.kind} value={v.kind}>
                    {v.kind}
                  </option>
                ))}
              </select>
            </div>
            <div className="sa-form-row">
              <span className="sa-form-label">Numbering</span>
              <select className="sa-input w-44" value={f3 || 'automatic'} onChange={(e) => setF3(e.target.value)}>
                <option value="automatic">Automatic</option>
                <option value="manual">Manual</option>
              </select>
            </div>
            <div className="sa-form-row">
              <span className="sa-form-label">Next Number</span>
              <input type="number" className="sa-input w-32 font-mono" value={f4} onChange={(e) => setF4(e.target.value)} />
            </div>
          </>
        )}
        {tab === 'costCentres' && (
          <div className="sa-form-row">
            <span className="sa-form-label">Cost Category</span>
            <select className="sa-input w-full" value={f1} onChange={(e) => setF1(e.target.value)}>
              <option value="">Primary</option>
              {dataset.costCategories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        )}
        {tab === 'currencies' && (
          <>
            <div className="sa-form-row">
              <span className="sa-form-label">Formal Name</span>
              <input className="sa-input w-full" value={f1} onChange={(e) => setF1(e.target.value)} />
            </div>
            <div className="sa-form-row">
              <span className="sa-form-label">Exchange Rate</span>
              <input className="sa-input w-36 font-mono text-right" value={f2} onChange={(e) => setF2(e.target.value)} />
            </div>
          </>
        )}
        {tab === 'employees' && (
          <>
            <div className="sa-form-row">
              <span className="sa-form-label">Employee Code</span>
              <input className="sa-input w-44 font-mono" value={f1} onChange={(e) => setF1(e.target.value)} />
            </div>
            <div className="sa-form-row">
              <span className="sa-form-label">Department</span>
              <input className="sa-input w-full" value={f2} onChange={(e) => setF2(e.target.value)} />
            </div>
            <div className="sa-form-row">
              <span className="sa-form-label">Basic Salary / mo</span>
              <input className="sa-input w-40 font-mono text-right" value={f3} onChange={(e) => setF3(e.target.value)} />
            </div>
            <div className="sa-form-row">
              <span className="sa-form-label">HRA / mo</span>
              <input className="sa-input w-40 font-mono text-right" value={f4} onChange={(e) => setF4(e.target.value)} />
            </div>
            <div className="sa-form-row">
              <span className="sa-form-label">Allowances / mo</span>
              <input className="sa-input w-40 font-mono text-right" value={f5} onChange={(e) => setF5(e.target.value)} />
            </div>
          </>
        )}
        {tab === 'tdsSections' && (
          <>
            <div className="sa-form-row">
              <span className="sa-form-label">Section Code</span>
              <input className="sa-input w-36 font-mono" placeholder="194C" value={f1} onChange={(e) => setF1(e.target.value)} />
            </div>
            <div className="sa-form-row">
              <span className="sa-form-label">Nature</span>
              <select className="sa-input w-36" value={f2 || 'TDS'} onChange={(e) => setF2(e.target.value)}>
                <option value="TDS">TDS</option>
                <option value="TCS">TCS</option>
              </select>
            </div>
            <div className="sa-form-row">
              <span className="sa-form-label">Rate (%)</span>
              <input className="sa-input w-32 font-mono text-right" value={f3} onChange={(e) => setF3(e.target.value)} />
            </div>
            <div className="sa-form-row">
              <span className="sa-form-label">Threshold Amount</span>
              <input className="sa-input w-44 font-mono text-right" value={f4} onChange={(e) => setF4(e.target.value)} />
            </div>
          </>
        )}
        {tab === 'budgets' && (
          <>
            <div className="sa-form-row">
              <span className="sa-form-label">Ledger</span>
              <select className="sa-input w-full" value={f1} onChange={(e) => setF1(e.target.value)}>
                <option value="">Select Ledger</option>
                {dataset.ledgers.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="sa-form-row">
              <span className="sa-form-label">Period Start</span>
              <input type="date" className="sa-input w-44 font-mono" value={f2} onChange={(e) => setF2(e.target.value)} />
            </div>
            <div className="sa-form-row">
              <span className="sa-form-label">Period End</span>
              <input type="date" className="sa-input w-44 font-mono" value={f4} onChange={(e) => setF4(e.target.value)} />
            </div>
            <div className="sa-form-row">
              <span className="sa-form-label">Budget Amount</span>
              <input className="sa-input w-44 font-mono text-right" value={f3} onChange={(e) => setF3(e.target.value)} />
            </div>
          </>
        )}
        {tab === 'priceLists' && (
          <>
            <div className="sa-form-row">
              <span className="sa-form-label">Stock Item</span>
              <select className="sa-input w-full" value={f1} onChange={(e) => setF1(e.target.value)}>
                <option value="">Select Item</option>
                {dataset.stockItems.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="sa-form-row">
              <span className="sa-form-label">Price Rate</span>
              <input className="sa-input w-40 font-mono text-right" value={f3} onChange={(e) => setF3(e.target.value)} />
            </div>
            <div className="sa-form-row">
              <span className="sa-form-label">Discount (%)</span>
              <input className="sa-input w-32 font-mono text-right" value={f2} onChange={(e) => setF2(e.target.value)} />
            </div>
          </>
        )}
        {tab === 'payHeads' && (
          <>
            <div className="sa-form-row">
              <span className="sa-form-label">Type</span>
              <select className="sa-input w-44" value={f2 || 'Earnings'} onChange={(e) => setF2(e.target.value)}>
                <option value="Earnings">Earnings</option>
                <option value="Deductions">Deductions</option>
                <option value="Statutory">Statutory</option>
              </select>
            </div>
            <div className="sa-form-row">
              <span className="sa-form-label">Default Value</span>
              <input className="sa-input w-40 font-mono text-right" value={f3} onChange={(e) => setF3(e.target.value)} />
            </div>
          </>
        )}
        {tab === 'attendanceTypes' && (
          <>
            <div className="sa-form-row">
              <span className="sa-form-label">Type</span>
              <select className="sa-input w-48" value={f2 || 'Present'} onChange={(e) => setF2(e.target.value)}>
                <option value="Present">Present</option>
                <option value="Leave with Pay">Leave with Pay</option>
                <option value="Leave without Pay">Leave without Pay</option>
                <option value="Overtime">Overtime</option>
              </select>
            </div>
            <div className="sa-form-row">
              <span className="sa-form-label">Unit</span>
              <input className="sa-input w-36" placeholder="Days / Hours" value={f1} onChange={(e) => setF1(e.target.value)} />
            </div>
          </>
        )}
      </div>

      <div className="sa-classic-footer">
        <button type="button" onClick={onCancel} className="sa-btn">
          Cancel
        </button>
        <button type="submit" className="sa-btn-primary">
          Accept / Save
        </button>
      </div>
    </form>
  );
}
