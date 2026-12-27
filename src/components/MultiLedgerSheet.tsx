import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardPaste,
  Layers,
  Plus,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { AccountGroup, Company, DrCr, Ledger } from '../types/accounting';
import { INDIAN_STATES, isGroupDescendant } from '../utils/constants';
import { matchesCharKey, moveFocusNextOnEnter } from '../utils/keyboard';
import { formatMoney, fromMinor, makeSafeId, toMinor, validateGSTIN } from '../utils/money';

export interface MultiLedgerSheetProps {
  initialMode?: 'create' | 'alter';
  company: Company;
  groups: AccountGroup[];
  ledgers: Ledger[];
  onSaveMaster: (
    subCol: string,
    data: Record<string, unknown>,
    label: string,
    options?: { skipRefresh?: boolean }
  ) => Promise<string>;
  onSavedSummary: (message: string) => void;
  onCancel: () => void;
}

interface DraftRow {
  rowKey: string;
  existingId?: string;
  name: string;
  alias: string;
  underGroupId: string;
  openingBalance: string;
  openingType: DrCr;
  drCrManual: boolean;
  gstRegType: NonNullable<Ledger['gstRegType']>;
  gstin: string;
  state: string;
  mobile: string;
}

const DEFAULT_CREATE_ROWS = 10;

function defaultDrCrForGroup(group: AccountGroup | undefined): DrCr {
  if (!group) return 'Dr';
  return group.nature === 'Liabilities' || group.nature === 'Income' ? 'Cr' : 'Dr';
}

function makeEmptyRow(
  companyState: string,
  defaultGroup?: AccountGroup
): DraftRow {
  return {
    rowKey: makeSafeId('mrow'),
    name: '',
    alias: '',
    underGroupId: defaultGroup?.id || '',
    openingBalance: '',
    openingType: defaultDrCrForGroup(defaultGroup),
    drCrManual: false,
    gstRegType: 'Regular',
    gstin: '',
    state: companyState || 'Maharashtra',
    mobile: '',
  };
}

function ledgerToDraftRow(ledger: Ledger, companyState: string): DraftRow {
  return {
    rowKey: ledger.id,
    existingId: ledger.id,
    name: ledger.name || '',
    alias: ledger.alias || '',
    underGroupId: ledger.underGroupId || '',
    openingBalance:
      ledger.openingBalancePaise > 0 ? String(fromMinor(ledger.openingBalancePaise)) : '',
    openingType: ledger.openingBalanceType || 'Dr',
    drCrManual: true,
    gstRegType: ledger.gstRegType || 'Regular',
    gstin: ledger.gstin || '',
    state: ledger.state || companyState || 'Maharashtra',
    mobile: ledger.mobile || '',
  };
}

function isRowModified(row: DraftRow, original?: Ledger): boolean {
  if (!original) return Boolean(row.name.trim());
  const nextName = row.name.trim();
  const nextAlias = row.alias.trim();
  const nextObPaise = toMinor(row.openingBalance || '0');
  const nextGstin = row.gstin.trim().toUpperCase();
  const nextMobile = row.mobile.trim();
  const nextState = row.state.trim();
  return (
    nextName !== (original.name || '').trim() ||
    nextAlias !== (original.alias || '').trim() ||
    row.underGroupId !== (original.underGroupId || '') ||
    nextObPaise !== (original.openingBalancePaise || 0) ||
    row.openingType !== (original.openingBalanceType || 'Dr') ||
    row.gstRegType !== (original.gstRegType || 'Regular') ||
    nextGstin !== (original.gstin || '').trim().toUpperCase() ||
    nextState !== (original.state || '').trim() ||
    nextMobile !== (original.mobile || '').trim()
  );
}

function parseDelimitedLine(line: string, delimiter: '\t' | ','): string[] {
  if (delimiter === '\t') {
    return line.split('\t').map((c) => c.trim());
  }
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

export function MultiLedgerSheet({
  initialMode = 'create',
  company,
  groups,
  ledgers,
  onSaveMaster,
  onSavedSummary,
  onCancel,
}: MultiLedgerSheetProps) {
  const sortedGroups = useMemo(
    () => [...groups].sort((a, b) => a.name.localeCompare(b.name)),
    [groups]
  );

  const groupMap = useMemo(() => {
    const m = new Map<string, AccountGroup>();
    for (const g of groups) m.set(g.id, g);
    return m;
  }, [groups]);

  const ledgerMap = useMemo(() => {
    const m = new Map<string, Ledger>();
    for (const l of ledgers) m.set(l.id, l);
    return m;
  }, [ledgers]);

  const [sheetMode, setSheetMode] = useState<'create' | 'alter'>(initialMode);
  const [headerGroupId, setHeaderGroupId] = useState<string>('ALL');
  const [alterSearch, setAlterSearch] = useState('');
  const [showExtraCols, setShowExtraCols] = useState(false);

  const [createRows, setCreateRows] = useState<DraftRow[]>(() =>
    Array.from({ length: DEFAULT_CREATE_ROWS }, () => makeEmptyRow(company.state || 'Maharashtra'))
  );
  const [alterRows, setAlterRows] = useState<DraftRow[]>(() =>
    [...ledgers]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((l) => ledgerToDraftRow(l, company.state || 'Maharashtra'))
  );

  const [showPasteModal, setShowPasteModal] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteError, setPasteError] = useState('');

  const [saving, setSaving] = useState(false);
  const [saveProgress, setSaveProgress] = useState<{ done: number; total: number } | null>(null);
  const [errorMsg, setErrorMsg] = useState('');

  const gridRef = useRef<HTMLDivElement>(null);

  // Sync newly added/removed external ledgers into Multi-Alter table cleanly when switching to alter
  const syncAlterRowsFromDataset = () => {
    setAlterRows(
      [...ledgers]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((l) => ledgerToDraftRow(l, company.state || 'Maharashtra'))
    );
  };

  useEffect(() => {
    setSheetMode(initialMode);
  }, [initialMode]);

  const selectedHeaderGroup = headerGroupId === 'ALL' ? undefined : groupMap.get(headerGroupId);

  const handleHeaderGroupChange = (nextGroupId: string) => {
    setHeaderGroupId(nextGroupId);
    setErrorMsg('');
    if (sheetMode === 'create' && nextGroupId !== 'ALL') {
      const grp = groupMap.get(nextGroupId);
      const nextDrCr = defaultDrCrForGroup(grp);
      setCreateRows((prev) =>
        prev.map((r) => {
          const isBlank = !r.name.trim() && !r.openingBalance.trim() && !r.gstin.trim();
          return {
            ...r,
            underGroupId: isBlank || !r.underGroupId ? nextGroupId : r.underGroupId,
            openingType: r.drCrManual ? r.openingType : nextDrCr,
          };
        })
      );
    }
  };

  const visibleRows = useMemo(() => {
    if (sheetMode === 'create') return createRows;
    const q = alterSearch.trim().toLowerCase();
    return alterRows.filter((r) => {
      if (headerGroupId !== 'ALL') {
        const matchesGroup =
          r.underGroupId === headerGroupId ||
          isGroupDescendant(r.underGroupId, headerGroupId, groups);
        if (!matchesGroup) return false;
      }
      if (!q) return true;
      const grpName = groupMap.get(r.underGroupId)?.name || '';
      return (
        r.name.toLowerCase().includes(q) ||
        r.alias.toLowerCase().includes(q) ||
        grpName.toLowerCase().includes(q) ||
        r.gstin.toLowerCase().includes(q)
      );
    });
  }, [alterRows, alterSearch, createRows, groupMap, groups, headerGroupId, sheetMode]);

  // Validation across active mode
  const rowValidation = useMemo(() => {
    const errors = new Map<string, string>();
    const existingNames = new Map<string, string>();
    for (const l of ledgers) {
      existingNames.set(l.name.trim().toLowerCase(), l.id);
    }

    const batchNames = new Map<string, number>();
    const sourceRows = sheetMode === 'create' ? createRows : alterRows;

    for (const r of sourceRows) {
      const norm = r.name.trim().toLowerCase();
      if (!norm) continue;
      batchNames.set(norm, (batchNames.get(norm) || 0) + 1);
    }

    for (const r of sourceRows) {
      const trimmed = r.name.trim();
      if (!trimmed) {
        if (sheetMode === 'alter') {
          errors.set(r.rowKey, 'Ledger name cannot be empty.');
        } else if (toMinor(r.openingBalance || '0') > 0 || r.gstin.trim()) {
          errors.set(r.rowKey, 'Enter Ledger Name.');
        }
        continue;
      }
      const norm = trimmed.toLowerCase();
      if ((batchNames.get(norm) || 0) > 1) {
        errors.set(r.rowKey, 'Duplicate ledger name in sheet.');
        continue;
      }
      const existingId = existingNames.get(norm);
      if (existingId && existingId !== r.existingId) {
        errors.set(r.rowKey, 'Ledger name already exists.');
        continue;
      }
      const effectiveGroupId =
        sheetMode === 'create' && headerGroupId !== 'ALL'
          ? r.underGroupId || headerGroupId
          : r.underGroupId;
      if (!effectiveGroupId || !groupMap.has(effectiveGroupId)) {
        errors.set(r.rowKey, 'Select an Under Group.');
        continue;
      }
      const gst = r.gstin.trim().toUpperCase();
      if (gst && !validateGSTIN(gst)) {
        errors.set(r.rowKey, 'Invalid 15-char GSTIN.');
        continue;
      }
    }
    return errors;
  }, [alterRows, createRows, groupMap, headerGroupId, ledgers, sheetMode]);

  const actionableRows = useMemo(() => {
    if (sheetMode === 'create') {
      return createRows.filter(
        (r) => Boolean(r.name.trim()) || toMinor(r.openingBalance || '0') > 0 || Boolean(r.gstin.trim())
      );
    }
    return alterRows.filter((r) => isRowModified(r, r.existingId ? ledgerMap.get(r.existingId) : undefined));
  }, [alterRows, createRows, ledgerMap, sheetMode]);

  const totals = useMemo(() => {
    let debitPaise = 0;
    let creditPaise = 0;
    const rowsForTotals = sheetMode === 'create' ? actionableRows : visibleRows;
    for (const r of rowsForTotals) {
      if (!r.name.trim()) continue;
      const amt = toMinor(r.openingBalance || '0');
      if (amt <= 0) continue;
      if (r.openingType === 'Dr') debitPaise += amt;
      else creditPaise += amt;
    }
    return {
      debitPaise,
      creditPaise,
      diffPaise: Math.abs(debitPaise - creditPaise),
      diffSide: debitPaise >= creditPaise ? ('Dr' as DrCr) : ('Cr' as DrCr),
    };
  }, [actionableRows, sheetMode, visibleRows]);

  const hasAnyErrorInActionable = useMemo(
    () => actionableRows.some((r) => rowValidation.has(r.rowKey)),
    [actionableRows, rowValidation]
  );

  const updateRow = (rowKey: string, patch: Partial<DraftRow>) => {
    setErrorMsg('');
    if (sheetMode === 'create') {
      setCreateRows((prev) => {
        const idx = prev.findIndex((r) => r.rowKey === rowKey);
        if (idx === -1) return prev;
        const next = prev.map((r) => (r.rowKey === rowKey ? { ...r, ...patch } : r));
        // Auto-grow like TallyPrime when typing near bottom
        if (idx >= prev.length - 1 && (patch.name?.trim() || next[idx].name.trim())) {
          const defGrp = headerGroupId !== 'ALL' ? groupMap.get(headerGroupId) : undefined;
          return [
            ...next,
            makeEmptyRow(company.state || 'Maharashtra', defGrp),
            makeEmptyRow(company.state || 'Maharashtra', defGrp),
          ];
        }
        return next;
      });
    } else {
      setAlterRows((prev) => prev.map((r) => (r.rowKey === rowKey ? { ...r, ...patch } : r)));
    }
  };

  const handleRowGroupChange = (row: DraftRow, nextGroupId: string) => {
    const grp = groupMap.get(nextGroupId);
    const autoDrCr = defaultDrCrForGroup(grp);
    updateRow(row.rowKey, {
      underGroupId: nextGroupId,
      openingType: row.drCrManual ? row.openingType : autoDrCr,
    });
  };

  const handleRemoveCreateRow = (rowKey: string) => {
    setCreateRows((prev) => {
      const filtered = prev.filter((r) => r.rowKey !== rowKey);
      if (filtered.length < 5) {
        const defGrp = headerGroupId !== 'ALL' ? groupMap.get(headerGroupId) : undefined;
        while (filtered.length < 5) {
          filtered.push(makeEmptyRow(company.state || 'Maharashtra', defGrp));
        }
      }
      return filtered;
    });
  };

  const handleAddRows = (count = 5) => {
    const defGrp = headerGroupId !== 'ALL' ? groupMap.get(headerGroupId) : undefined;
    setCreateRows((prev) => [
      ...prev,
      ...Array.from({ length: count }, () => makeEmptyRow(company.state || 'Maharashtra', defGrp)),
    ]);
  };

  const resolveGroupByName = (rawName: string): AccountGroup | undefined => {
    const q = rawName.trim().toLowerCase();
    if (!q) return undefined;
    return (
      groups.find((g) => g.name.trim().toLowerCase() === q) ||
      groups.find((g) => g.name.trim().toLowerCase().includes(q))
    );
  };

  const handleApplyPaste = () => {
    setPasteError('');
    const lines = pasteText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) {
      setPasteError('Paste at least one line from Excel or CSV.');
      return;
    }

    const parsed: DraftRow[] = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const delimiter: '\t' | ',' = line.includes('\t') ? '\t' : ',';
      const cols = parseDelimitedLine(line, delimiter);
      const firstLower = (cols[0] || '').toLowerCase();
      // Skip common header rows
      if (
        i === 0 &&
        (firstLower === 'name' || firstLower === 'ledger name' || firstLower === 'name of ledger')
      ) {
        continue;
      }
      const name = (cols[0] || '').trim();
      if (!name) continue;

      let grp: AccountGroup | undefined;
      let obRaw = '';
      let drCrRaw = '';
      let gstin = '';
      let state = company.state || 'Maharashtra';
      let mobile = '';

      // Detect whether col[1] is a group name or a numeric opening balance (useful when headerGroupId !== 'ALL')
      const col1 = (cols[1] || '').trim();
      const col1LooksNumeric = /^[\d,.\s]+$/.test(col1) && col1 !== '';
      if (col1LooksNumeric && headerGroupId !== 'ALL') {
        grp = groupMap.get(headerGroupId);
        obRaw = col1.replace(/,/g, '');
        drCrRaw = (cols[2] || '').trim();
        gstin = (cols[3] || '').trim().toUpperCase();
        state = (cols[4] || '').trim() || state;
        mobile = (cols[5] || '').trim();
      } else {
        grp =
          resolveGroupByName(col1) ||
          (headerGroupId !== 'ALL' ? groupMap.get(headerGroupId) : undefined);
        obRaw = (cols[2] || '').replace(/,/g, '').trim();
        drCrRaw = (cols[3] || '').trim();
        gstin = (cols[4] || '').trim().toUpperCase();
        state = (cols[5] || '').trim() || state;
        mobile = (cols[6] || '').trim();
      }

      const normDrCr: DrCr = /^c/i.test(drCrRaw)
        ? 'Cr'
        : /^d/i.test(drCrRaw)
        ? 'Dr'
        : defaultDrCrForGroup(grp);

      parsed.push({
        rowKey: makeSafeId('mrow'),
        name,
        alias: '',
        underGroupId: grp?.id || (headerGroupId !== 'ALL' ? headerGroupId : ''),
        openingBalance: obRaw && !Number.isNaN(Number(obRaw)) ? obRaw : '',
        openingType: normDrCr,
        drCrManual: Boolean(drCrRaw),
        gstRegType: gstin ? 'Regular' : 'Regular',
        gstin,
        state,
        mobile,
      });
    }

    if (parsed.length === 0) {
      setPasteError('No valid ledger rows found in pasted text.');
      return;
    }

    if (parsed.some((r) => r.gstin || r.mobile)) {
      setShowExtraCols(true);
    }

    setSheetMode('create');
    setCreateRows((prev) => {
      const nonEmptyExisting = prev.filter((r) => r.name.trim() || toMinor(r.openingBalance || '0') > 0);
      const defGrp = headerGroupId !== 'ALL' ? groupMap.get(headerGroupId) : undefined;
      return [
        ...nonEmptyExisting,
        ...parsed,
        makeEmptyRow(company.state || 'Maharashtra', defGrp),
        makeEmptyRow(company.state || 'Maharashtra', defGrp),
      ];
    });
    setShowPasteModal(false);
    setPasteText('');
  };

  const handleSaveAll = async () => {
    setErrorMsg('');
    if (actionableRows.length === 0) {
      setErrorMsg(
        sheetMode === 'create'
          ? 'Enter at least one ledger name before saving.'
          : 'No modified ledgers found to save.'
      );
      return;
    }
    if (hasAnyErrorInActionable) {
      setErrorMsg('Please fix the highlighted errors in the grid before saving.');
      return;
    }

    setSaving(true);
    setSaveProgress({ done: 0, total: actionableRows.length });
    try {
      let savedCount = 0;
      for (const row of actionableRows) {
        const effectiveGroupId =
          sheetMode === 'create' && headerGroupId !== 'ALL'
            ? row.underGroupId || headerGroupId
            : row.underGroupId;
        const grp = groupMap.get(effectiveGroupId);
        const orig = row.existingId ? ledgerMap.get(row.existingId) : undefined;
        const isParty =
          isGroupDescendant(effectiveGroupId, 'grp_debtors', groups) ||
          isGroupDescendant(effectiveGroupId, 'grp_creditors', groups);

        const payload: Record<string, unknown> = {
          ...(orig ? orig : {}),
          id: orig?.id || makeSafeId('ldg'),
          name: row.name.trim(),
          alias: row.alias.trim(),
          underGroupId: effectiveGroupId,
          underGroupName: grp?.name || orig?.underGroupName || '',
          openingBalancePaise: toMinor(row.openingBalance || '0'),
          openingBalanceType: row.openingType,
          mailingName: orig?.mailingName || row.name.trim(),
          address: orig?.address || '',
          state: row.state.trim() || company.state || 'Maharashtra',
          country: orig?.country || 'India',
          pinCode: orig?.pinCode || '',
          gstRegType: row.gstRegType || orig?.gstRegType || 'Regular',
          gstin: row.gstin.trim().toUpperCase(),
          pan: orig?.pan || '',
          email: orig?.email || '',
          mobile: row.mobile.trim(),
          bankName: orig?.bankName || '',
          bankAccountNo: orig?.bankAccountNo || '',
          bankIfsc: orig?.bankIfsc || '',
          bankBranch: orig?.bankBranch || '',
          billWiseEnabled: orig ? Boolean(orig.billWiseEnabled) : Boolean(company.billWiseEnabled && isParty),
          creditLimitPaise: orig?.creditLimitPaise ?? 0,
          creditPeriodDays: orig?.creditPeriodDays ?? 0,
          gstApplicable: orig?.gstApplicable ?? false,
          gstRate: orig?.gstRate ?? 0,
          hsnSac: orig?.hsnSac || '',
          tdsApplicable: orig?.tdsApplicable ?? false,
          tdsSectionId: orig?.tdsSectionId || '',
          costCenterApplicable: orig?.costCenterApplicable ?? false,
        };

        await onSaveMaster('ledgers', payload, row.name.trim(), {
          skipRefresh: savedCount < actionableRows.length - 1,
        });
        savedCount++;
        setSaveProgress({ done: savedCount, total: actionableRows.length });
      }

      onSavedSummary(
        sheetMode === 'create'
          ? `Created ${savedCount} ledger${savedCount === 1 ? '' : 's'} in batch.`
          : `Updated ${savedCount} ledger${savedCount === 1 ? '' : 's'} in batch.`
      );
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Batch save failed.');
    } finally {
      setSaving(false);
      setSaveProgress(null);
    }
  };

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (showPasteModal) {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          setShowPasteModal(false);
        }
        return;
      }

      if ((e.ctrlKey || e.metaKey) && !e.altKey && (matchesCharKey(e, 's') || e.key === 'Enter')) {
        e.preventDefault();
        e.stopPropagation();
        if (!saving) void handleSaveAll();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      } else if (e.key === 'Enter' && gridRef.current?.contains(e.target as Node)) {
        if ((e.target as HTMLElement)?.tagName === 'TEXTAREA') return;
        const moved = moveFocusNextOnEnter(e, gridRef.current);
        if (!moved && sheetMode === 'create') {
          // Focus reached final cell of final row -> append row so keyboard entry keeps flowing
          const target = e.target as HTMLElement | null;
          if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT')) {
            e.preventDefault();
            e.stopPropagation();
            handleAddRows(2);
          }
        }
      }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  });

  const handleModeSwitch = (nextMode: 'create' | 'alter') => {
    setErrorMsg('');
    if (nextMode === 'alter') {
      syncAlterRowsFromDataset();
    }
    setSheetMode(nextMode);
  };

  const fmtAmt = (paise: number) =>
    formatMoney(paise, {
      symbol: company.currencySymbol,
      decimals: company.decimalPlaces,
      showZero: true,
    });

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-[var(--sa-bg)]">
      {/* Top TallyPrime-style Control Header */}
      <div className="px-4 py-2.5 border-b border-[var(--sa-border)] bg-[var(--sa-surface)] flex flex-wrap items-center justify-between gap-2.5 shrink-0">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex rounded-[3px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface-alt)] p-0.5">
            <button
              type="button"
              onClick={() => handleModeSwitch('create')}
              className={`px-3 py-1 text-[13px] font-semibold rounded-[2px] cursor-pointer transition-colors ${
                sheetMode === 'create'
                  ? 'bg-[var(--sa-accent)] text-white'
                  : 'text-[var(--sa-text-secondary)] hover:text-[var(--sa-text)]'
              }`}
            >
              Multi-Create Ledgers
            </button>
            <button
              type="button"
              onClick={() => handleModeSwitch('alter')}
              className={`px-3 py-1 text-[13px] font-semibold rounded-[2px] cursor-pointer transition-colors ${
                sheetMode === 'alter'
                  ? 'bg-[var(--sa-accent)] text-white'
                  : 'text-[var(--sa-text-secondary)] hover:text-[var(--sa-text)]'
              }`}
            >
              Multi-Alter Ledgers ({ledgers.length})
            </button>
          </div>

          <div className="flex items-center gap-2">
            <label className="text-[13px] font-semibold text-[var(--sa-text-secondary)] whitespace-nowrap">
              Under Group:
            </label>
            <select
              value={headerGroupId}
              onChange={(e) => handleHeaderGroupChange(e.target.value)}
              className="sa-input min-w-[210px] font-semibold"
              aria-label="Under Group"
            >
              <option value="ALL">All Items (Mixed Groups)</option>
              {sortedGroups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name} ({g.nature})
                </option>
              ))}
            </select>
          </div>

          {sheetMode === 'alter' && (
            <div className="relative w-56">
              <Search className="w-3.5 h-3.5 text-[var(--sa-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                data-sa-search="true"
                className="sa-input w-full pl-8"
                placeholder="Filter existing ledgers..."
                value={alterSearch}
                onChange={(e) => setAlterSearch(e.target.value)}
              />
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowExtraCols((v) => !v)}
            className={`sa-btn ${showExtraCols ? 'border-[var(--sa-accent)] text-[var(--sa-accent-text)] bg-[var(--sa-accent-soft)]' : ''}`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>{showExtraCols ? 'Hide GST / Contact' : 'GST / State / Mobile'}</span>
          </button>
          {sheetMode === 'create' && (
            <>
              <button type="button" onClick={() => setShowPasteModal(true)} className="sa-btn">
                <ClipboardPaste className="w-3.5 h-3.5" />
                <span>Paste Excel / CSV</span>
              </button>
              <button type="button" onClick={() => handleAddRows(5)} className="sa-btn">
                <Plus className="w-3.5 h-3.5" />
                <span>+ 5 Rows</span>
              </button>
            </>
          )}
          <button type="button" onClick={onCancel} className="sa-btn" disabled={saving}>
            <span>Close (Esc)</span>
          </button>
          <button
            type="button"
            onClick={() => void handleSaveAll()}
            disabled={saving || actionableRows.length === 0}
            className="sa-btn-primary"
          >
            <Save className="w-4 h-4" />
            <span>
              {saving && saveProgress
                ? `Saving ${saveProgress.done}/${saveProgress.total}...`
                : sheetMode === 'create'
                ? `Save ${actionableRows.length} Ledger${actionableRows.length === 1 ? '' : 's'} (Ctrl+S)`
                : `Save ${actionableRows.length} Altered (Ctrl+S)`}
            </span>
          </button>
        </div>
      </div>

      {/* TallyPrime Info Strip */}
      <div className="px-4 py-1.5 border-b border-[var(--sa-border)] bg-[var(--sa-surface-alt)] text-[12.5px] text-[var(--sa-text-secondary)] flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div>
          {sheetMode === 'create' ? (
            selectedHeaderGroup ? (
              <span>
                Creating ledgers under <strong className="text-[var(--sa-text)]">{selectedHeaderGroup.name}</strong>{' '}
                ({selectedHeaderGroup.nature} · Default {defaultDrCrForGroup(selectedHeaderGroup)}). Press{' '}
                <kbd className="px-1 py-0.5 rounded bg-[var(--sa-surface)] border border-[var(--sa-border)] font-mono text-[11px]">Enter</kbd>{' '}
                to move cell-by-cell.
              </span>
            ) : (
              <span>
                <strong>All Items</strong> selected: choose an Under Group per row, or pick a common group above to lock it for fast entry.
              </span>
            )
          ) : (
            <span>
              Editing existing ledgers inline. Only modified rows (highlighted) will be saved.
            </span>
          )}
        </div>
        {errorMsg && (
          <div className="flex items-center gap-1.5 text-[var(--sa-danger-text,#b91c1c)] font-semibold">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}
      </div>

      {/* Editable Grid */}
      <div ref={gridRef} className="flex-1 overflow-auto p-3.5">
        <div className="sa-card overflow-x-auto">
          <table className="w-full border-collapse text-sm min-w-[780px]">
            <thead className="sticky top-0 z-10 bg-[var(--sa-surface-alt)] border-b-2 border-[var(--sa-border-strong)]">
              <tr className="text-left text-[var(--sa-text-secondary)]">
                <th className="px-2.5 py-2 font-bold w-12 text-center">S.No</th>
                <th className="px-2.5 py-2 font-bold min-w-[230px]">Name of Ledger *</th>
                {showExtraCols && <th className="px-2.5 py-2 font-bold w-36">Alias</th>}
                <th className="px-2.5 py-2 font-bold min-w-[210px]">Under *</th>
                <th className="px-2.5 py-2 font-bold text-right w-40">Opening Balance</th>
                <th className="px-2.5 py-2 font-bold w-24 text-center">Dr / Cr</th>
                {showExtraCols && (
                  <>
                    <th className="px-2.5 py-2 font-bold w-32">GST Reg Type</th>
                    <th className="px-2.5 py-2 font-bold w-44">GSTIN</th>
                    <th className="px-2.5 py-2 font-bold w-40">State</th>
                    <th className="px-2.5 py-2 font-bold w-32">Mobile</th>
                  </>
                )}
                <th className="px-2 py-2 font-bold w-28 text-center">Status</th>
                {sheetMode === 'create' && <th className="px-2 py-2 font-bold w-12 text-center" />}
              </tr>
            </thead>
            <tbody>
              {visibleRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={showExtraCols ? 12 : 7}
                    className="px-4 py-8 text-center text-[var(--sa-muted)]"
                  >
                    No ledgers match the selected Under Group or search filter.
                  </td>
                </tr>
              ) : (
                visibleRows.map((row, idx) => {
                  const err = rowValidation.get(row.rowKey);
                  const orig = row.existingId ? ledgerMap.get(row.existingId) : undefined;
                  const modified = sheetMode === 'alter' && isRowModified(row, orig);
                  const isReady =
                    sheetMode === 'create'
                      ? Boolean(row.name.trim()) && !err
                      : modified && !err;
                  const lockedGroup = sheetMode === 'create' && headerGroupId !== 'ALL';
                  const displayGroupId = lockedGroup
                    ? row.underGroupId || headerGroupId
                    : row.underGroupId;

                  return (
                    <tr
                      key={row.rowKey}
                      className={`border-b border-[var(--sa-border)] transition-colors ${
                        err
                          ? 'bg-red-500/5'
                          : modified
                          ? 'bg-[var(--sa-accent-soft)]/50'
                          : idx % 2 === 1
                          ? 'bg-[var(--sa-surface-alt)]/35'
                          : 'bg-[var(--sa-surface)]'
                      }`}
                    >
                      <td className="px-2.5 py-1.5 text-center font-mono text-xs text-[var(--sa-muted)]">
                        {idx + 1}
                      </td>
                      <td className="px-1.5 py-1.5">
                        <input
                          type="text"
                          value={row.name}
                          autoFocus={idx === 0}
                          onChange={(e) => updateRow(row.rowKey, { name: e.target.value })}
                          placeholder={sheetMode === 'create' ? 'e.g. Sharma Traders' : ''}
                          className={`sa-input w-full py-1 px-2 text-[13.5px] ${
                            err ? 'border-red-500' : ''
                          }`}
                        />
                      </td>
                      {showExtraCols && (
                        <td className="px-1.5 py-1.5">
                          <input
                            type="text"
                            value={row.alias}
                            onChange={(e) => updateRow(row.rowKey, { alias: e.target.value })}
                            placeholder="Short alias"
                            className="sa-input w-full py-1 px-2 text-[13px]"
                          />
                        </td>
                      )}
                      <td className="px-1.5 py-1.5">
                        <select
                          value={displayGroupId}
                          disabled={lockedGroup}
                          onChange={(e) => handleRowGroupChange(row, e.target.value)}
                          className={`sa-input w-full py-1 px-2 text-[13.5px] ${
                            lockedGroup ? 'opacity-75 cursor-not-allowed' : ''
                          }`}
                        >
                          <option value="">-- Select Group --</option>
                          {sortedGroups.map((g) => (
                            <option key={g.id} value={g.id}>
                              {g.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-1.5 py-1.5">
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={row.openingBalance}
                          onChange={(e) => updateRow(row.rowKey, { openingBalance: e.target.value })}
                          placeholder="0.00"
                          className="sa-input w-full py-1 px-2 text-right font-mono tabular-nums text-[13.5px]"
                        />
                      </td>
                      <td className="px-1.5 py-1.5">
                        <select
                          value={row.openingType}
                          onChange={(e) =>
                            updateRow(row.rowKey, {
                              openingType: e.target.value as DrCr,
                              drCrManual: true,
                            })
                          }
                          className="sa-input w-full py-1 px-2 text-center font-semibold text-[13px]"
                        >
                          <option value="Dr">Dr</option>
                          <option value="Cr">Cr</option>
                        </select>
                      </td>
                      {showExtraCols && (
                        <>
                          <td className="px-1.5 py-1.5">
                            <select
                              value={row.gstRegType}
                              onChange={(e) =>
                                updateRow(row.rowKey, {
                                  gstRegType: e.target.value as NonNullable<Ledger['gstRegType']>,
                                })
                              }
                              className="sa-input w-full py-1 px-2 text-[13px]"
                            >
                              <option value="Regular">Regular</option>
                              <option value="Composition">Composition</option>
                              <option value="Unregistered">Unregistered</option>
                              <option value="Consumer">Consumer</option>
                              <option value="Overseas">Overseas</option>
                            </select>
                          </td>
                          <td className="px-1.5 py-1.5">
                            <input
                              type="text"
                              value={row.gstin}
                              maxLength={15}
                              onChange={(e) =>
                                updateRow(row.rowKey, { gstin: e.target.value.toUpperCase() })
                              }
                              placeholder="27AAAAA0000A1Z5"
                              className="sa-input w-full py-1 px-2 font-mono text-[12.5px] uppercase"
                            />
                          </td>
                          <td className="px-1.5 py-1.5">
                            <select
                              value={row.state}
                              onChange={(e) => updateRow(row.rowKey, { state: e.target.value })}
                              className="sa-input w-full py-1 px-2 text-[13px]"
                            >
                              {INDIAN_STATES.map((st) => (
                                <option key={st} value={st}>
                                  {st}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-1.5 py-1.5">
                            <input
                              type="text"
                              value={row.mobile}
                              onChange={(e) => updateRow(row.rowKey, { mobile: e.target.value })}
                              placeholder="98XXXXXXXX"
                              className="sa-input w-full py-1 px-2 font-mono text-[12.5px]"
                            />
                          </td>
                        </>
                      )}
                      <td className="px-2 py-1.5 text-center text-[12px]">
                        {err ? (
                          <span
                            title={err}
                            className="inline-flex items-center gap-1 text-red-600 font-semibold"
                          >
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate max-w-[92px]">{err}</span>
                          </span>
                        ) : isReady ? (
                          <span className="inline-flex items-center gap-1 text-[var(--sa-accent-text)] font-semibold">
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            <span>{sheetMode === 'alter' ? 'Modified' : 'Ready'}</span>
                          </span>
                        ) : (
                          <span className="text-[var(--sa-muted)]">—</span>
                        )}
                      </td>
                      {sheetMode === 'create' && (
                        <td className="px-1.5 py-1.5 text-center">
                          <button
                            type="button"
                            onClick={() => handleRemoveCreateRow(row.rowKey)}
                            title="Remove row"
                            className="p-1 text-[var(--sa-muted)] hover:text-red-600 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Bottom Totals & Summary Strip */}
      <div className="px-4 py-2.5 border-t border-[var(--sa-border)] bg-[var(--sa-surface)] flex flex-wrap items-center justify-between gap-3 text-[13px] shrink-0">
        <div className="flex flex-wrap items-center gap-4">
          <span>
            {sheetMode === 'create' ? 'Ready to Create:' : 'Modified:'}{' '}
            <strong className="font-mono text-[var(--sa-text)]">{actionableRows.length}</strong>
          </span>
          <span>
            Total Opening Dr:{' '}
            <strong className="font-mono tabular-nums text-[var(--sa-text)]">
              {fmtAmt(totals.debitPaise)} Dr
            </strong>
          </span>
          <span>
            Total Opening Cr:{' '}
            <strong className="font-mono tabular-nums text-[var(--sa-text)]">
              {fmtAmt(totals.creditPaise)} Cr
            </strong>
          </span>
          {totals.diffPaise > 0 && (
            <span className="text-[var(--sa-muted)]">
              Diff:{' '}
              <strong className="font-mono tabular-nums text-[var(--sa-text)]">
                {fmtAmt(totals.diffPaise)} {totals.diffSide}
              </strong>
            </span>
          )}
        </div>
        <div className="text-[12px] text-[var(--sa-muted)]">
          Enter: Next Cell · Ctrl+S / Ctrl+Enter: Save All · Esc: Back
        </div>
      </div>

      {/* Quick Excel / CSV Paste Modal */}
      {showPasteModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="sa-card w-full max-w-2xl bg-[var(--sa-surface)] border border-[var(--sa-border-strong)] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-display text-base font-bold text-[var(--sa-text)]">
                  Paste Ledgers from Excel / CSV
                </h2>
                <p className="text-[12.5px] text-[var(--sa-muted)]">
                  Columns: Name, Under Group, Opening Balance, Dr/Cr, GSTIN, State, Mobile (tab or comma separated)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPasteModal(false)}
                className="p-1 text-[var(--sa-muted)] hover:text-[var(--sa-text)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <textarea
              rows={8}
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder={`Sharma Electronics\tSundry Debtors\t45000\tDr\t27AAAAA0000A1Z5\nVerma Logistics\tSundry Creditors\t18500\tCr\nOffice Rent\tIndirect Expenses\t0\tDr`}
              className="sa-input w-full font-mono text-[12.5px]"
              autoFocus
            />

            {pasteError && (
              <div className="text-xs font-semibold text-red-600">{pasteError}</div>
            )}

            <div className="flex items-center justify-end gap-2">
              <button type="button" onClick={() => setShowPasteModal(false)} className="sa-btn">
                Cancel
              </button>
              <button type="button" onClick={handleApplyPaste} className="sa-btn-primary">
                <ClipboardPaste className="w-4 h-4" />
                <span>Load into Grid</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
