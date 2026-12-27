import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  Coins,
  DatabaseBackup,
  FileSpreadsheet,
  GitBranchPlus,
  Play,
  Plus,
  RefreshCw,
  Repeat,
  Trash2,
  X,
} from 'lucide-react';
import type { Company, CompanyDataset, Voucher, VoucherKind } from '../types/accounting';
import {
  computeLedgerBalances,
  computeProfitAndLoss,
  computeStockSummary,
} from '../utils/accountingEngine';
import { isGroupDescendant } from '../utils/constants';
import { exportJsonFile, exportRowsToExcel } from '../utils/exportUtils';
import {
  addDaysIsoLocal,
  addMonthsIsoLocal,
  dateToIsoLocal,
  formatDateDisplay,
  formatMoney,
  todayIso as getTodayIso,
  toMinor,
} from '../utils/money';
import { fetchLiveForexRates, inferBaseCurrencyCode } from '../utils/forex';

type Frequency = 'weekly' | 'monthly' | 'quarterly' | 'yearly';

interface RecurringRule {
  id: string;
  title: string;
  voucherType: VoucherKind;
  drLedgerId: string;
  crLedgerId: string;
  amountPaise: number;
  frequency: Frequency;
  nextDueDate: string;
  lastPostedDate?: string;
  active: boolean;
}

interface ForexEntry {
  id: string;
  refNo: string;
  date: string;
  direction: 'receivable' | 'payable';
  currencyCode: string;
  foreignAmount: number;
  bookingRate: number;
  currentRate: number;
  partyLedgerId: string;
  forexLedgerId: string;
  posted?: boolean;
}

interface AutoBackupConfig {
  frequency: 'daily' | 'every3days' | 'weekly' | 'monthly' | 'manual';
  lastBackupIso: string;
}

const REC_KEY = (cid: string) => `sa_recurring_rules_${cid}`;
const FX_KEY = (cid: string) => `sa_forex_entries_${cid}`;
const FX_RATES_KEY = (cid: string) => `sa_forex_rates_${cid}`;
const BAK_KEY = (cid: string) => `sa_auto_backup_cfg_${cid}`;

const DEFAULT_FX_RATES: Record<string, number> = {
  USD: 84.0,
  EUR: 91.5,
  GBP: 106.5,
  AED: 22.87,
  SAR: 22.4,
  SGD: 62.5,
};

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function saveJson(key: string, val: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {
    // ignore storage errors
  }
}

function advanceDateByFreq(iso: string, freq: Frequency): string {
  if (freq === 'weekly') return addDaysIsoLocal(iso, 7);
  if (freq === 'monthly') return addMonthsIsoLocal(iso, 1);
  if (freq === 'quarterly') return addMonthsIsoLocal(iso, 3);
  return addMonthsIsoLocal(iso, 12);
}

function daysBetween(fromIso: string, toIso: string): number {
  const a = new Date(fromIso.slice(0, 10) + 'T00:00:00').getTime();
  const b = new Date(toIso.slice(0, 10) + 'T00:00:00').getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.floor((b - a) / 86400000);
}

interface AutomationToolsScreenProps {
  company: Company;
  dataset: CompanyDataset;
  periodFrom: string;
  periodTo: string;
  onSaveVoucher: (voucher: Voucher) => Promise<void>;
  onLogBackup: (fileName: string) => Promise<void>;
  onNotify: (msg: string) => void;
  onBack: () => void;
}

export function AutomationToolsScreen({
  company,
  dataset,
  periodFrom,
  periodTo,
  onSaveVoucher,
  onLogBackup,
  onNotify,
  onBack,
}: AutomationToolsScreenProps) {
  const todayIso = getTodayIso();
  const [tab, setTab] = useState<'recurring' | 'forex' | 'yearend' | 'backup'>('recurring');

  // 1. Recurring Vouchers
  const [rules, setRules] = useState<RecurringRule[]>(() => loadJson(REC_KEY(company.id), []));
  const [showAddRule, setShowAddRule] = useState(false);
  const [ruleTitle, setRuleTitle] = useState('');
  const [ruleType, setRuleType] = useState<VoucherKind>('Payment');
  const [ruleDrId, setRuleDrId] = useState('');
  const [ruleCrId, setRuleCrId] = useState('');
  const [ruleAmt, setRuleAmt] = useState('');
  const [ruleFreq, setRuleFreq] = useState<Frequency>('monthly');
  const [ruleDue, setRuleDue] = useState(todayIso);
  const [postingId, setPostingId] = useState('');

  // 2. Multi-Currency
  const [fxRates, setFxRates] = useState<Record<string, number>>(() =>
    loadJson(FX_RATES_KEY(company.id), DEFAULT_FX_RATES)
  );
  const [fxEntries, setFxEntries] = useState<ForexEntry[]>(() =>
    loadJson(FX_KEY(company.id), [])
  );
  const [showAddFx, setShowAddFx] = useState(false);
  const [fxRef, setFxRef] = useState('');
  const [fxDate, setFxDate] = useState(todayIso);
  const [fxDir, setFxDir] = useState<'receivable' | 'payable'>('receivable');
  const [fxCode, setFxCode] = useState('USD');
  const [fxAmt, setFxAmt] = useState('');
  const [fxBookRate, setFxBookRate] = useState(String(DEFAULT_FX_RATES.USD));
  const [fxPartyId, setFxPartyId] = useState('');
  const [fxGainLossId, setFxGainLossId] = useState('');
  const [fxFetchingLive, setFxFetchingLive] = useState(false);

  // 3. Year-End Closing / Split Company
  const nextFyStartDefault = useMemo(
    () => addDaysIsoLocal(company.fyEnd || periodTo || todayIso, 1),
    [company.fyEnd, periodTo, todayIso]
  );
  const [closingDate, setClosingDate] = useState(company.fyEnd || periodTo || todayIso);
  const [newFyStart, setNewFyStart] = useState(nextFyStartDefault);

  // 4. Auto Backup Scheduler
  const [bakCfg, setBakCfg] = useState<AutoBackupConfig>(() =>
    loadJson(BAK_KEY(company.id), {
      frequency: 'weekly',
      lastBackupIso: dataset.backups[0]?.timestampIso || '',
    })
  );

  const fmt = (p: number) =>
    formatMoney(p, {
      symbol: company.currencySymbol,
      decimals: company.decimalPlaces,
      showZero: true,
    });

  // Recurring handlers
  const dueRules = useMemo(
    () => rules.filter((r) => r.active && r.nextDueDate <= todayIso),
    [rules, todayIso]
  );

  const handleAddRule = () => {
    const amtPaise = toMinor(ruleAmt);
    if (!ruleTitle.trim() || !ruleDrId || !ruleCrId || amtPaise <= 0 || ruleDrId === ruleCrId) {
      onNotify('Enter title, distinct Debit & Credit ledgers, and a valid amount.');
      return;
    }
    const nextRule: RecurringRule = {
      id: `rec_${Date.now()}`,
      title: ruleTitle.trim(),
      voucherType: ruleType,
      drLedgerId: ruleDrId,
      crLedgerId: ruleCrId,
      amountPaise: amtPaise,
      frequency: ruleFreq,
      nextDueDate: ruleDue,
      active: true,
    };
    const next = [nextRule, ...rules];
    setRules(next);
    saveJson(REC_KEY(company.id), next);
    setRuleTitle('');
    setRuleAmt('');
    setShowAddRule(false);
    onNotify(`Recurring schedule "${nextRule.title}" created.`);
  };

  const handlePostRule = async (r: RecurringRule) => {
    const drL = dataset.ledgers.find((l) => l.id === r.drLedgerId);
    const crL = dataset.ledgers.find((l) => l.id === r.crLedgerId);
    if (!drL || !crL) {
      onNotify('One of the linked ledgers was deleted. Please update the schedule.');
      return;
    }
    setPostingId(r.id);
    try {
      const recPrefix = `REC-${r.nextDueDate.slice(2, 10).replace(/-/g, '')}-`;
      const existingNos = new Set(dataset.vouchers.map((vx) => vx.voucherNo));
      let recSeq = 1;
      let recNo = `${recPrefix}${String(recSeq).padStart(2, '0')}`;
      while (existingNos.has(recNo)) {
        recSeq += 1;
        recNo = `${recPrefix}${String(recSeq).padStart(2, '0')}`;
      }
      const v: Voucher = {
        id: `vch_rec_${Date.now()}`,
        companyId: company.id,
        createdBy: '',
        voucherType: r.voucherType,
        voucherNo: recNo,
        date: r.nextDueDate,
        mode: 'accounting',
        entryMode: 'double',
        partyLedgerId: drL.id,
        partyLedgerName: drL.name,
        isOptional: false,
        isCancelled: false,
        totalDebitPaise: r.amountPaise,
        totalCreditPaise: r.amountPaise,
        narration: `Recurring (${r.frequency}): ${r.title}`,
        entries: [
          { ledgerId: drL.id, ledgerName: drL.name, drCr: 'Dr', amountPaise: r.amountPaise },
          { ledgerId: crL.id, ledgerName: crL.name, drCr: 'Cr', amountPaise: r.amountPaise },
        ],
      };
      await onSaveVoucher(v);
      const nextDate = advanceDateByFreq(r.nextDueDate, r.frequency);
      const updated = rules.map((x) =>
        x.id === r.id ? { ...x, lastPostedDate: r.nextDueDate, nextDueDate: nextDate } : x
      );
      setRules(updated);
      saveJson(REC_KEY(company.id), updated);
      onNotify(`Posted "${r.title}" (${fmt(r.amountPaise)}). Next due: ${nextDate}.`);
    } catch (e) {
      onNotify(e instanceof Error ? e.message : 'Failed to post recurring voucher.');
    } finally {
      setPostingId('');
    }
  };

  const handleDeleteRule = (id: string) => {
    const next = rules.filter((r) => r.id !== id);
    setRules(next);
    saveJson(REC_KEY(company.id), next);
  };

  // Forex handlers
  const handleAddFx = () => {
    const foreignAmount = Number(fxAmt) || 0;
    const bookingRate = Number(fxBookRate) || fxRates[fxCode] || 1;
    if (!fxRef.trim() || foreignAmount <= 0 || bookingRate <= 0 || !fxPartyId) {
      onNotify('Enter reference no, party ledger, valid foreign amount & rate.');
      return;
    }
    const entry: ForexEntry = {
      id: `fx_${Date.now()}`,
      refNo: fxRef.trim().toUpperCase(),
      date: fxDate,
      direction: fxDir,
      currencyCode: fxCode,
      foreignAmount,
      bookingRate,
      currentRate: fxRates[fxCode] || bookingRate,
      partyLedgerId: fxPartyId,
      forexLedgerId: fxGainLossId,
    };
    const next = [entry, ...fxEntries];
    setFxEntries(next);
    saveJson(FX_KEY(company.id), next);
    setFxRef('');
    setFxAmt('');
    setShowAddFx(false);
    onNotify(`Added ${fxCode} ${foreignAmount} forex entry (${entry.refNo}).`);
  };

  const handleUpdateFxRate = (code: string, rate: number) => {
    const safeRate = Math.max(0.01, rate || 1);
    const nextRates = { ...fxRates, [code]: safeRate };
    setFxRates(nextRates);
    saveJson(FX_RATES_KEY(company.id), nextRates);
    const nextEntries = fxEntries.map((e) =>
      e.currencyCode === code ? { ...e, currentRate: safeRate } : e
    );
    setFxEntries(nextEntries);
    saveJson(FX_KEY(company.id), nextEntries);
  };

  const handleFetchAllLiveRates = async () => {
    if (fxFetchingLive) return;
    setFxFetchingLive(true);
    try {
      const baseCode = inferBaseCurrencyCode(company.currencySymbol);
      const codes = Object.keys(fxRates);
      const { rates } = await fetchLiveForexRates(baseCode, codes);
      const nextRates = { ...fxRates, ...rates };
      setFxRates(nextRates);
      saveJson(FX_RATES_KEY(company.id), nextRates);
      const nextEntries = fxEntries.map((e) =>
        rates[e.currencyCode] ? { ...e, currentRate: rates[e.currencyCode] } : e
      );
      setFxEntries(nextEntries);
      saveJson(FX_KEY(company.id), nextEntries);
      onNotify(`Updated live exchange rates for ${Object.keys(rates).join(', ')}.`);
    } catch {
      onNotify('Unable to fetch live rates right now — existing saved rates kept.');
    } finally {
      setFxFetchingLive(false);
    }
  };

  const computeFxGainLossPaise = (e: ForexEntry) => {
    const bookedPaise = Math.round(e.foreignAmount * e.bookingRate * 100);
    const currentPaise = Math.round(e.foreignAmount * e.currentRate * 100);
    // Export receivable: higher current rate = gain. Import payable: lower current rate = gain.
    const gainLossPaise =
      e.direction === 'receivable' ? currentPaise - bookedPaise : bookedPaise - currentPaise;
    return { bookedPaise, currentPaise, gainLossPaise };
  };

  const totalNetFxGainLossPaise = fxEntries.reduce(
    (s, e) => s + computeFxGainLossPaise(e).gainLossPaise,
    0
  );

  const handlePostFxJournal = async (e: ForexEntry) => {
    const { gainLossPaise } = computeFxGainLossPaise(e);
    if (gainLossPaise === 0) {
      onNotify('No exchange gain/loss difference to post.');
      return;
    }
    const party = dataset.ledgers.find((l) => l.id === e.partyLedgerId);
    const fxLedger =
      dataset.ledgers.find((l) => l.id === e.forexLedgerId) ||
      dataset.ledgers.find(
        (l) =>
          isGroupDescendant(l.underGroupId, 'grp_indirect_exp', dataset.groups) ||
          isGroupDescendant(l.underGroupId, 'grp_indirect_inc', dataset.groups)
      );
    if (!party || !fxLedger) {
      onNotify('Select Party & Forex Gain/Loss ledgers first.');
      return;
    }
    const absPaise = Math.abs(gainLossPaise);
    const isGain = gainLossPaise > 0;
    // Gain: Dr Party (for rec) / Dr Party (for pay) reduces liability -> Cr Forex Income
    const drLedger = isGain ? party : fxLedger;
    const crLedger = isGain ? fxLedger : party;
    try {
      const baseFxNo = `FX-${e.refNo.slice(-6)}`;
      const existingFxNos = new Set(dataset.vouchers.map((vx) => vx.voucherNo));
      let fxNo = baseFxNo;
      let fxSuffix = 2;
      while (existingFxNos.has(fxNo)) {
        fxNo = `${baseFxNo}-${fxSuffix++}`;
      }
      const v: Voucher = {
        id: `vch_fx_${Date.now()}`,
        companyId: company.id,
        createdBy: '',
        voucherType: 'Journal',
        voucherNo: fxNo,
        date: todayIso,
        mode: 'accounting',
        entryMode: 'double',
        partyLedgerId: party.id,
        partyLedgerName: party.name,
        isOptional: false,
        isCancelled: false,
        totalDebitPaise: absPaise,
        totalCreditPaise: absPaise,
        narration: `Forex ${isGain ? 'Gain' : 'Loss'} on ${e.refNo}: ${e.currencyCode} ${e.foreignAmount} (${e.bookingRate} → ${e.currentRate})`,
        entries: [
          { ledgerId: drLedger.id, ledgerName: drLedger.name, drCr: 'Dr', amountPaise: absPaise },
          { ledgerId: crLedger.id, ledgerName: crLedger.name, drCr: 'Cr', amountPaise: absPaise },
        ],
      };
      await onSaveVoucher(v);
      const next = fxEntries.map((x) => (x.id === e.id ? { ...x, posted: true } : x));
      setFxEntries(next);
      saveJson(FX_KEY(company.id), next);
      onNotify(`Posted Forex ${isGain ? 'Gain' : 'Loss'} Journal (${fmt(absPaise)}) for ${e.refNo}.`);
    } catch (ex) {
      onNotify(ex instanceof Error ? ex.message : 'Failed to post Forex journal.');
    }
  };

  // Year-End Closing / Split calculations
  const closingPnl = useMemo(
    () => computeProfitAndLoss(dataset, company.fyStart || periodFrom, closingDate),
    [dataset, company.fyStart, periodFrom, closingDate]
  );
  const closingBalances = useMemo(
    () => computeLedgerBalances(dataset, company.fyStart || periodFrom, closingDate),
    [dataset, company.fyStart, periodFrom, closingDate]
  );
  const closingStock = useMemo(
    () => computeStockSummary(dataset, company.fyStart || periodFrom, closingDate),
    [dataset, company.fyStart, periodFrom, closingDate]
  );
  const balanceSheetLedgers = useMemo(
    () =>
      closingBalances.filter((b) => {
        const g = dataset.groups.find((x) => x.id === b.ledger.underGroupId);
        return g?.nature === 'Assets' || g?.nature === 'Liabilities';
      }),
    [closingBalances, dataset.groups]
  );

  const handleExportSplitPack = () => {
    const nextFyEndDate = new Date(newFyStart + 'T00:00:00');
    nextFyEndDate.setFullYear(nextFyEndDate.getFullYear() + 1);
    nextFyEndDate.setDate(nextFyEndDate.getDate() - 1);
    const nextFyEnd = dateToIsoLocal(nextFyEndDate);

    const payload = {
      type: 'split_company_carry_forward',
      exportedAt: new Date().toISOString(),
      sourceCompany: company.name,
      sourceClosingDate: closingDate,
      newFinancialYear: { fyStart: newFyStart, fyEnd: nextFyEnd },
      closingNetProfitPaise: closingPnl.netProfit,
      groups: dataset.groups,
      ledgers: balanceSheetLedgers.map((b) => ({
        ...b.ledger,
        openingBalancePaise: Math.abs(b.closingSignedDr),
        openingBalanceType: b.closingSignedDr >= 0 ? 'Dr' : 'Cr',
      })),
      stockItems: closingStock.map((s) => ({
        ...s.item,
        openingQty: s.closingQty,
        openingRatePaise: s.closingRatePaise,
        openingValuePaise: s.closingValuePaise,
      })),
      units: dataset.units,
      godowns: dataset.godowns,
      costCentres: dataset.costCentres,
      stockGroups: dataset.stockGroups,
    };
    exportJsonFile(payload, `SplitCompany_${company.name.replace(/[^a-zA-Z0-9]+/g, '_')}_FY_${newFyStart}`);
    onNotify(`Exported carry-forward pack starting ${newFyStart}.`);
  };

  const handleExportClosingTB = () => {
    exportRowsToExcel(
      closingBalances.map((b) => ({
        Ledger: b.ledger.name,
        Group: b.groupName,
        ClosingDebit: b.closingSignedDr > 0 ? Number((b.closingSignedDr / 100).toFixed(2)) : 0,
        ClosingCredit: b.closingSignedDr < 0 ? Number((Math.abs(b.closingSignedDr) / 100).toFixed(2)) : 0,
      })),
      'Closing_TB',
      `YearEnd_TrialBalance_${closingDate}`
    );
    onNotify('Exported Year-End Closing Trial Balance to Excel.');
  };

  // Auto Backup status
  const bakIntervalDays =
    bakCfg.frequency === 'daily'
      ? 1
      : bakCfg.frequency === 'every3days'
      ? 3
      : bakCfg.frequency === 'weekly'
      ? 7
      : bakCfg.frequency === 'monthly'
      ? 30
      : 9999;
  const daysSinceBackup = bakCfg.lastBackupIso ? daysBetween(bakCfg.lastBackupIso, todayIso) : 999;
  const backupOverdue = bakCfg.frequency !== 'manual' && daysSinceBackup >= bakIntervalDays;

  const handleBackupNow = async () => {
    const fileName = `AutoBackup_${company.name.replace(/[^a-zA-Z0-9]+/g, '_')}_${todayIso}.json`;
    exportJsonFile(
      { exportedAt: new Date().toISOString(), company, dataset },
      fileName
    );
    const nextCfg: AutoBackupConfig = { ...bakCfg, lastBackupIso: new Date().toISOString() };
    setBakCfg(nextCfg);
    saveJson(BAK_KEY(company.id), nextCfg);
    try {
      await onLogBackup(fileName);
    } catch {
      // ignore if offline/free
    }
    onNotify(`Backup snapshot downloaded: ${fileName}`);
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
              Automation, Multi-Currency &amp; Year-End Tools
            </h1>
            <p className="text-[12px] text-[var(--sa-muted)]">
              Recurring vouchers, forex gain/loss calculator, year-end carry-forward / split company &amp; backup scheduler
            </p>
          </div>
        </div>
        <div className="inline-flex flex-wrap border border-[var(--sa-border-strong)] rounded-[2px] bg-[var(--sa-surface-alt)] p-0.5">
          {(
            [
              ['recurring', `Recurring (${dueRules.length} due)`],
              ['forex', 'Multi-Currency'],
              ['yearend', 'Year-End / Split'],
              ['backup', 'Auto Backup'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`px-3 py-1 text-[12.5px] font-semibold rounded-[2px] cursor-pointer whitespace-nowrap ${
                tab === id ? 'bg-[var(--sa-navy)] text-white' : 'text-[var(--sa-muted)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <div className="sa-card px-3 py-2">
          <div className="text-[11px] uppercase tracking-wider text-[var(--sa-muted)] font-semibold">
            Recurring Due Now
          </div>
          <div className="text-[18px] font-mono font-bold text-[var(--sa-danger)] flex items-center gap-1.5">
            <Repeat className="w-4 h-4" /> {dueRules.length} / {rules.length}
          </div>
        </div>
        <div className="sa-card px-3 py-2">
          <div className="text-[11px] uppercase tracking-wider text-[var(--sa-muted)] font-semibold">
            Net Forex Gain / (Loss)
          </div>
          <div
            className={`text-[18px] font-mono font-bold flex items-center gap-1.5 ${
              totalNetFxGainLossPaise >= 0
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-[var(--sa-danger)]'
            }`}
          >
            <Coins className="w-4 h-4" /> {fmt(totalNetFxGainLossPaise)}
          </div>
        </div>
        <div className="sa-card px-3 py-2">
          <div className="text-[11px] uppercase tracking-wider text-[var(--sa-muted)] font-semibold">
            Closing Net Profit
          </div>
          <div className="text-[18px] font-mono font-bold text-[var(--sa-text)] flex items-center gap-1.5">
            <GitBranchPlus className="w-4 h-4" /> {fmt(closingPnl.netProfit)}
          </div>
        </div>
        <div className="sa-card px-3 py-2">
          <div className="text-[11px] uppercase tracking-wider text-[var(--sa-muted)] font-semibold">
            Backup Status
          </div>
          <div
            className={`text-[14px] font-bold flex items-center gap-1.5 mt-1 ${
              backupOverdue ? 'text-[var(--sa-danger)]' : 'text-emerald-700 dark:text-emerald-400'
            }`}
          >
            <DatabaseBackup className="w-4 h-4" />
            {backupOverdue
              ? 'Backup Overdue!'
              : bakCfg.lastBackupIso
              ? `On Track (${daysSinceBackup}d ago)`
              : 'No Backup Yet'}
          </div>
        </div>
      </div>

      {/* TAB 1: RECURRING VOUCHERS */}
      {tab === 'recurring' && (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="text-[12.5px] text-[var(--sa-muted)]">
              Automate monthly rent, EMI, salaries, software subscriptions, or retainers.
            </div>
            <button type="button" onClick={() => setShowAddRule(true)} className="sa-btn-primary">
              <Plus className="w-3.5 h-3.5" /> Add Schedule
            </button>
          </div>
          <div className="sa-card overflow-x-auto">
            <table className="w-full border-collapse text-[13px]">
              <thead>
                <tr className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] text-[var(--sa-text-secondary)]">
                  <th className="px-3 py-2 text-left">Schedule Name</th>
                  <th className="px-3 py-2 text-left">Type / Frequency</th>
                  <th className="px-3 py-2 text-left">Dr / Cr Ledgers</th>
                  <th className="px-3 py-2 text-right">Amount</th>
                  <th className="px-3 py-2 text-left">Next Due</th>
                  <th className="px-3 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--sa-border)]">
                {rules.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-3 py-8 text-center text-[var(--sa-muted)]">
                      No recurring voucher schedules yet. Click <strong>Add Schedule</strong> to create one.
                    </td>
                  </tr>
                ) : (
                  rules.map((r) => {
                    const isDue = r.nextDueDate <= todayIso;
                    const dr = dataset.ledgers.find((l) => l.id === r.drLedgerId)?.name || '—';
                    const cr = dataset.ledgers.find((l) => l.id === r.crLedgerId)?.name || '—';
                    return (
                      <tr key={r.id} className="hover:bg-[var(--sa-surface-hover)]">
                        <td className="px-3 py-2 font-semibold">{r.title}</td>
                        <td className="px-3 py-2 text-[12px]">
                          <div>{r.voucherType}</div>
                          <div className="uppercase text-[10.5px] text-[var(--sa-muted)]">{r.frequency}</div>
                        </td>
                        <td className="px-3 py-2 text-[12px]">
                          <div>Dr: {dr}</div>
                          <div className="text-[var(--sa-muted)]">Cr: {cr}</div>
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold">
                          {fmt(r.amountPaise)}
                        </td>
                        <td className="px-3 py-2 font-mono">
                          <span className={isDue ? 'text-[var(--sa-danger)] font-bold' : ''}>
                            {formatDateDisplay(r.nextDueDate, company.dateFormat)}
                          </span>
                          {isDue && (
                            <div className="text-[10.5px] text-[var(--sa-danger)] font-sans font-semibold">
                              Due Now
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={postingId === r.id}
                              onClick={() => void handlePostRule(r)}
                              className={isDue ? 'sa-btn-primary py-1 px-2 text-[11.5px]' : 'sa-btn py-1 px-2 text-[11.5px]'}
                            >
                              <Play className="w-3 h-3" /> {postingId === r.id ? 'Posting...' : 'Post Now'}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteRule(r.id)}
                              className="sa-btn py-1 px-2 text-[var(--sa-danger)]"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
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

      {/* TAB 2: MULTI-CURRENCY */}
      {tab === 'forex' && (
        <div className="space-y-3">
          <div className="sa-card p-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {Object.entries(fxRates).map(([code, rate]) => (
                <label
                  key={code}
                  className="inline-flex items-center gap-1.5 px-2 py-1 border border-[var(--sa-border)] rounded-[2px] bg-[var(--sa-surface-alt)] text-[12px]"
                >
                  <span className="font-bold font-mono">{code}</span>
                  <input
                    type="number"
                    step="0.05"
                    className="w-16 bg-transparent font-mono text-right outline-none"
                    value={rate}
                    onChange={(e) => handleUpdateFxRate(code, Number(e.target.value))}
                  />
                </label>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={fxFetchingLive}
                onClick={() => void handleFetchAllLiveRates()}
                className="sa-btn"
                title="Fetch live exchange rates for USD, EUR, GBP, AED, SAR, SGD"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${fxFetchingLive ? 'animate-spin' : ''}`} />
                {fxFetchingLive ? 'Fetching…' : 'Live Rates'}
              </button>
              <button type="button" onClick={() => setShowAddFx(true)} className="sa-btn-primary">
                <Plus className="w-3.5 h-3.5" /> Add Forex Entry
              </button>
            </div>
          </div>

          <div className="sa-card overflow-x-auto">
            <table className="w-full border-collapse text-[13px]">
              <thead>
                <tr className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] text-[var(--sa-text-secondary)]">
                  <th className="px-3 py-2 text-left">Ref / Party</th>
                  <th className="px-3 py-2 text-left">Type</th>
                  <th className="px-3 py-2 text-right">Foreign Amt</th>
                  <th className="px-3 py-2 text-right">Book → Live Rate</th>
                  <th className="px-3 py-2 text-right">Gain / (Loss)</th>
                  <th className="px-3 py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--sa-border)]">
                {fxEntries.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-3 py-8 text-center text-[var(--sa-muted)]">
                      No foreign currency transactions yet. Adjust live rates above or click <strong>Add Forex Entry</strong>.
                    </td>
                  </tr>
                ) : (
                  fxEntries.map((e) => {
                    const { gainLossPaise } = computeFxGainLossPaise(e);
                    const party = dataset.ledgers.find((l) => l.id === e.partyLedgerId)?.name || '—';
                    return (
                      <tr key={e.id} className="hover:bg-[var(--sa-surface-hover)]">
                        <td className="px-3 py-2">
                          <div className="font-mono font-semibold">{e.refNo}</div>
                          <div className="text-[11px] text-[var(--sa-muted)]">{party}</div>
                        </td>
                        <td className="px-3 py-2 text-[12px] capitalize">{e.direction}</td>
                        <td className="px-3 py-2 text-right font-mono font-semibold">
                          {e.currencyCode} {e.foreignAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-[12px]">
                          {e.bookingRate.toFixed(2)} → <strong>{e.currentRate.toFixed(2)}</strong>
                        </td>
                        <td
                          className={`px-3 py-2 text-right font-mono font-bold ${
                            gainLossPaise >= 0
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-[var(--sa-danger)]'
                          }`}
                        >
                          {gainLossPaise >= 0 ? '+' : ''}
                          {fmt(gainLossPaise)}
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap">
                          {e.posted ? (
                            <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-emerald-700 dark:text-emerald-400">
                              <CheckCircle2 className="w-3.5 h-3.5" /> Posted
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void handlePostFxJournal(e)}
                              className="sa-btn-primary py-1 px-2 text-[11.5px]"
                            >
                              Post Gain/Loss
                            </button>
                          )}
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

      {/* TAB 3: YEAR-END CLOSING / SPLIT COMPANY */}
      {tab === 'yearend' && (
        <div className="grid grid-cols-1 lg:grid-cols-[340px_minmax(0,1fr)] gap-3">
          <div className="sa-card p-4 space-y-3 h-fit">
            <div className="font-bold text-[14px] pb-1.5 border-b border-[var(--sa-border)]">
              Split Company / Carry Forward
            </div>
            <label className="space-y-1 block">
              <span className="sa-form-label">Current Year Closing Date</span>
              <input
                type="date"
                className="sa-input w-full font-mono"
                value={closingDate}
                onChange={(e) => setClosingDate(e.target.value)}
              />
            </label>
            <label className="space-y-1 block">
              <span className="sa-form-label">New Financial Year Start Date</span>
              <input
                type="date"
                className="sa-input w-full font-mono"
                value={newFyStart}
                onChange={(e) => setNewFyStart(e.target.value)}
              />
            </label>
            <div className="p-2.5 bg-[var(--sa-surface-alt)] border border-[var(--sa-border)] rounded-[2px] text-[12px] space-y-1">
              <div className="flex justify-between">
                <span>Ledgers Carrying Forward:</span>
                <strong className="font-mono">{balanceSheetLedgers.length}</strong>
              </div>
              <div className="flex justify-between">
                <span>Stock Items Carrying Forward:</span>
                <strong className="font-mono">{closingStock.length}</strong>
              </div>
              <div className="flex justify-between">
                <span>Net Profit / (Loss) to Capital:</span>
                <strong className="font-mono">{fmt(closingPnl.netProfit)}</strong>
              </div>
            </div>
            <button
              type="button"
              onClick={handleExportSplitPack}
              className="sa-btn-primary w-full justify-center"
            >
              <GitBranchPlus className="w-4 h-4" /> Export Split-Company JSON
            </button>
            <button
              type="button"
              onClick={handleExportClosingTB}
              className="sa-btn w-full justify-center"
            >
              <FileSpreadsheet className="w-4 h-4" /> Export Closing Trial Balance
            </button>
          </div>

          <div className="sa-card overflow-x-auto">
            <div className="px-3 py-2 border-b border-[var(--sa-border)] bg-[var(--sa-surface-alt)] font-bold text-[13px]">
              Opening Balances Carry-Forward Preview (Assets &amp; Liabilities)
            </div>
            <table className="w-full border-collapse text-[13px]">
              <thead>
                <tr className="border-b border-[var(--sa-border-strong)] text-[var(--sa-text-secondary)]">
                  <th className="px-3 py-2 text-left">Ledger</th>
                  <th className="px-3 py-2 text-left">Group</th>
                  <th className="px-3 py-2 text-right">Opening Balance ({newFyStart})</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--sa-border)]">
                {balanceSheetLedgers
                  .filter((b) => b.closingSignedDr !== 0)
                  .slice(0, 60)
                  .map((b) => (
                    <tr key={b.ledger.id} className="hover:bg-[var(--sa-surface-hover)]">
                      <td className="px-3 py-1.5 font-medium">{b.ledger.name}</td>
                      <td className="px-3 py-1.5 text-[12px] text-[var(--sa-muted)]">{b.groupName}</td>
                      <td className="px-3 py-1.5 text-right font-mono font-semibold tabular-nums">
                        {fmt(Math.abs(b.closingSignedDr))} {b.closingSignedDr >= 0 ? 'Dr' : 'Cr'}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: AUTO BACKUP SCHEDULER */}
      {tab === 'backup' && (
        <div className="max-w-xl sa-card p-5 space-y-4">
          <div className="flex items-center gap-2.5 pb-2 border-b border-[var(--sa-border)]">
            <CalendarClock className="w-5 h-5 text-[var(--sa-navy)] dark:text-[var(--sa-primary)]" />
            <div>
              <div className="font-bold text-[15px]">Auto Backup Scheduler &amp; Snapshot Reminder</div>
              <div className="text-[12px] text-[var(--sa-muted)]">
                Keep periodic JSON snapshots safely saved to your computer or Google Drive folder
              </div>
            </div>
          </div>
          <label className="space-y-1 block">
            <span className="sa-form-label">Backup Reminder Frequency</span>
            <select
              className="sa-input w-full"
              value={bakCfg.frequency}
              onChange={(e) => {
                const next = {
                  ...bakCfg,
                  frequency: e.target.value as AutoBackupConfig['frequency'],
                };
                setBakCfg(next);
                saveJson(BAK_KEY(company.id), next);
                onNotify('Updated backup reminder schedule.');
              }}
            >
              <option value="daily">Daily (Recommended)</option>
              <option value="every3days">Every 3 Days</option>
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
              <option value="manual">Manual Only</option>
            </select>
          </label>
          <div className="p-3 bg-[var(--sa-surface-alt)] border border-[var(--sa-border)] rounded-[2px] text-[13px] space-y-1.5">
            <div className="flex justify-between">
              <span className="text-[var(--sa-muted)]">Last Backup Taken:</span>
              <span className="font-mono font-semibold">
                {bakCfg.lastBackupIso
                  ? formatDateDisplay(bakCfg.lastBackupIso.slice(0, 10), company.dateFormat)
                  : 'Never'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--sa-muted)]">Total Cloud Vouchers / Ledgers:</span>
              <span className="font-mono font-semibold">
                {dataset.vouchers.length} / {dataset.ledgers.length}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleBackupNow()}
            className="sa-btn-primary w-full justify-center py-2"
          >
            <DatabaseBackup className="w-4 h-4" /> Take Full Backup Snapshot Now (JSON)
          </button>
        </div>
      )}

      {/* Add Recurring Rule Modal */}
      {showAddRule && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/55 flex items-center justify-center p-4"
          onClick={() => setShowAddRule(false)}
        >
          <div
            className="w-full max-w-md bg-[var(--sa-surface)] border border-[var(--sa-border-strong)] rounded-[3px] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-[var(--sa-navy)] text-white px-4 py-2.5 flex items-center justify-between">
              <span className="font-display font-bold text-[14px]">New Recurring Voucher Schedule</span>
              <button type="button" onClick={() => setShowAddRule(false)} className="cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-2.5">
              <label className="space-y-1 block">
                <span className="sa-form-label">Schedule Title *</span>
                <input
                  className="sa-input w-full"
                  placeholder="e.g. Shop Rent, Car EMI, AWS Hosting"
                  value={ruleTitle}
                  onChange={(e) => setRuleTitle(e.target.value)}
                />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="sa-form-label">Voucher Type</span>
                  <select className="sa-input w-full" value={ruleType} onChange={(e) => setRuleType(e.target.value as VoucherKind)}>
                    <option value="Payment">Payment</option>
                    <option value="Receipt">Receipt</option>
                    <option value="Journal">Journal</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="sa-form-label">Frequency</span>
                  <select className="sa-input w-full" value={ruleFreq} onChange={(e) => setRuleFreq(e.target.value as Frequency)}>
                    <option value="weekly">Weekly</option>
                    <option value="monthly">Monthly</option>
                    <option value="quarterly">Quarterly</option>
                    <option value="yearly">Yearly</option>
                  </select>
                </label>
              </div>
              <label className="space-y-1 block">
                <span className="sa-form-label">Debit Ledger *</span>
                <select className="sa-input w-full" value={ruleDrId} onChange={(e) => setRuleDrId(e.target.value)}>
                  <option value="">-- Select Dr Ledger --</option>
                  {dataset.ledgers.map((l) => (
                    <option key={l.id} value={l.id}>{l.name}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-1 block">
                <span className="sa-form-label">Credit Ledger *</span>
                <select className="sa-input w-full" value={ruleCrId} onChange={(e) => setRuleCrId(e.target.value)}>
                  <option value="">-- Select Cr Ledger --</option>
                  {dataset.ledgers.map((l) => (
                    <option key={l.id} value={l.id}>{l.name}</option>
                  ))}
                </select>
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="sa-form-label">Amount *</span>
                  <input type="number" min="0" step="0.01" className="sa-input w-full font-mono text-right" value={ruleAmt} onChange={(e) => setRuleAmt(e.target.value)} />
                </label>
                <label className="space-y-1">
                  <span className="sa-form-label">First / Next Due *</span>
                  <input type="date" className="sa-input w-full font-mono" value={ruleDue} onChange={(e) => setRuleDue(e.target.value)} />
                </label>
              </div>
            </div>
            <div className="px-4 py-2.5 bg-[var(--sa-surface-alt)] border-t border-[var(--sa-border)] flex justify-end gap-2">
              <button type="button" onClick={() => setShowAddRule(false)} className="sa-btn">Cancel</button>
              <button type="button" onClick={handleAddRule} className="sa-btn-primary">Save Schedule</button>
            </div>
          </div>
        </div>
      )}

      {/* Add Forex Entry Modal */}
      {showAddFx && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/55 flex items-center justify-center p-4"
          onClick={() => setShowAddFx(false)}
        >
          <div
            className="w-full max-w-md bg-[var(--sa-surface)] border border-[var(--sa-border-strong)] rounded-[3px] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-[var(--sa-navy)] text-white px-4 py-2.5 flex items-center justify-between">
              <span className="font-display font-bold text-[14px]">Add Foreign Currency Transaction</span>
              <button type="button" onClick={() => setShowAddFx(false)} className="cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-2.5">
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="sa-form-label">Invoice / Ref No *</span>
                  <input className="sa-input w-full font-mono" placeholder="EXP-001" value={fxRef} onChange={(e) => setFxRef(e.target.value)} />
                </label>
                <label className="space-y-1">
                  <span className="sa-form-label">Date</span>
                  <input type="date" className="sa-input w-full font-mono" value={fxDate} onChange={(e) => setFxDate(e.target.value)} />
                </label>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <label className="space-y-1">
                  <span className="sa-form-label">Direction</span>
                  <select className="sa-input w-full" value={fxDir} onChange={(e) => setFxDir(e.target.value as 'receivable' | 'payable')}>
                    <option value="receivable">Export (Rec.)</option>
                    <option value="payable">Import (Pay.)</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="sa-form-label">Currency</span>
                  <select
                    className="sa-input w-full font-mono"
                    value={fxCode}
                    onChange={(e) => {
                      setFxCode(e.target.value);
                      setFxBookRate(String(fxRates[e.target.value] || 1));
                    }}
                  >
                    {Object.keys(fxRates).map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="sa-form-label">Booking Rate</span>
                  <input type="number" step="0.05" className="sa-input w-full font-mono text-right" value={fxBookRate} onChange={(e) => setFxBookRate(e.target.value)} />
                </label>
              </div>
              <label className="space-y-1 block">
                <span className="sa-form-label">Foreign Amount ({fxCode}) *</span>
                <input type="number" min="0" step="0.01" className="sa-input w-full font-mono text-right" value={fxAmt} onChange={(e) => setFxAmt(e.target.value)} />
              </label>
              <label className="space-y-1 block">
                <span className="sa-form-label">Foreign Party Ledger *</span>
                <select className="sa-input w-full" value={fxPartyId} onChange={(e) => setFxPartyId(e.target.value)}>
                  <option value="">-- Select Party --</option>
                  {dataset.ledgers.map((l) => (
                    <option key={l.id} value={l.id}>{l.name}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-1 block">
                <span className="sa-form-label">Forex Gain/Loss Ledger</span>
                <select className="sa-input w-full" value={fxGainLossId} onChange={(e) => setFxGainLossId(e.target.value)}>
                  <option value="">-- Auto Pick Expense/Income Ledger --</option>
                  {dataset.ledgers.map((l) => (
                    <option key={l.id} value={l.id}>{l.name}</option>
                  ))}
                </select>
              </label>
            </div>
            <div className="px-4 py-2.5 bg-[var(--sa-surface-alt)] border-t border-[var(--sa-border)] flex justify-end gap-2">
              <button type="button" onClick={() => setShowAddFx(false)} className="sa-btn">Cancel</button>
              <button type="button" onClick={handleAddFx} className="sa-btn-primary">Save Entry</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
