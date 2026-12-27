import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Building2,
  Download,
  FileCheck2,
  GitCompareArrows,
  Mail,
  MessageCircle,
  Plus,
  Printer,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type { Company, CompanyDataset, Voucher } from '../types/accounting';
import {
  computeBalanceSheet,
  computeLedgerMovements,
  computeProfitAndLoss,
} from '../utils/accountingEngine';
import { exportRowsToExcel, printElementHtml } from '../utils/exportUtils';
import { formatDateDisplay, formatDrCr, formatMoney, numberToWordsINR, todayIso, toMinor } from '../utils/money';
import { buildMailtoUrl, buildWhatsAppUrl } from '../utils/partyCashflow';

type PowerTab = 'scenario' | 'confirmation' | 'consolidation';

interface ReversingJournal {
  id: string;
  title: string;
  date: string;
  reverseDate?: string;
  drLedgerId: string;
  crLedgerId: string;
  amountPaise: number;
  narration?: string;
  enabled: boolean;
}

interface PowerReportsScreenProps {
  company: Company;
  dataset: CompanyDataset;
  companies: Company[];
  fromDate: string;
  toDate: string;
  onLoadCompanyDataset: (companyId: string) => Promise<CompanyDataset>;
  onBack: () => void;
}

const REV_JV_KEY = 'sa_reversing_jvs_v1_';

function loadReversingJvs(companyId: string): ReversingJournal[] {
  try {
    const raw = localStorage.getItem(`${REV_JV_KEY}${companyId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveReversingJvs(companyId: string, list: ReversingJournal[]) {
  try {
    localStorage.setItem(`${REV_JV_KEY}${companyId}`, JSON.stringify(list));
  } catch {
    // ignore storage errors
  }
}

export function PowerReportsScreen({
  company,
  dataset,
  companies,
  fromDate,
  toDate,
  onLoadCompanyDataset,
  onBack,
}: PowerReportsScreenProps) {
  const [tab, setTab] = useState<PowerTab>('scenario');
  const confirmRef = useRef<HTMLDivElement>(null);

  const sym = company.currencySymbol || '₹';
  const dec = company.decimalPlaces ?? 2;
  const fmt = (p: number) => formatMoney(p, { symbol: sym, decimals: dec, showZero: true });
  const pFrom = fromDate || company.fyStart;
  const pTo = toDate || company.fyEnd;

  // --- TAB 1: SCENARIO & REVERSING JOURNALS ---
  const [includeOptional, setIncludeOptional] = useState(true);
  const [includeMemo, setIncludeMemo] = useState(true);
  const [includeRevJvs, setIncludeRevJvs] = useState(true);
  const [revJvs, setRevJvs] = useState<ReversingJournal[]>(() => loadReversingJvs(company.id));

  const [jvTitle, setJvTitle] = useState('');
  const [jvDate, setJvDate] = useState(pTo);
  const [jvRevDate, setJvRevDate] = useState('');
  const [jvDrId, setJvDrId] = useState('');
  const [jvCrId, setJvCrId] = useState('');
  const [jvAmt, setJvAmt] = useState('');

  useEffect(() => {
    setRevJvs(loadReversingJvs(company.id));
  }, [company.id]);

  const persistRevJvs = (next: ReversingJournal[]) => {
    setRevJvs(next);
    saveReversingJvs(company.id, next);
  };

  const handleAddRevJv = () => {
    const amtPaise = toMinor(jvAmt);
    if (!jvDrId || !jvCrId || jvDrId === jvCrId || amtPaise <= 0) return;
    const item: ReversingJournal = {
      id: `rjv_${Date.now()}`,
      title: jvTitle.trim() || 'Provisional Adjustment',
      date: jvDate || pTo,
      reverseDate: jvRevDate || undefined,
      drLedgerId: jvDrId,
      crLedgerId: jvCrId,
      amountPaise: amtPaise,
      enabled: true,
    };
    persistRevJvs([item, ...revJvs]);
    setJvTitle('');
    setJvAmt('');
    setJvRevDate('');
  };

  const actualPnl = useMemo(() => computeProfitAndLoss(dataset, pFrom, pTo), [dataset, pFrom, pTo]);
  const actualBs = useMemo(() => computeBalanceSheet(dataset, pFrom, pTo), [dataset, pFrom, pTo]);

  const scenarioDataset = useMemo<CompanyDataset>(() => {
    const promoted: Voucher[] = dataset.vouchers.map((v) => {
      if (v.isCancelled) return v;
      if (includeOptional && (v.isOptional || v.voucherType === 'Optional')) {
        return { ...v, isOptional: false, voucherType: v.voucherType === 'Optional' ? 'Journal' : v.voucherType };
      }
      if (includeMemo && v.voucherType === 'Memorandum') {
        return { ...v, voucherType: 'Journal', isOptional: false };
      }
      return v;
    });

    const ledgerMap = new Map(dataset.ledgers.map((l) => [l.id, l]));
    if (includeRevJvs) {
      for (const rj of revJvs) {
        if (!rj.enabled) continue;
        // Skip reversing journal if already reversed on or before report toDate
        if (rj.reverseDate && rj.reverseDate <= pTo) continue;
        const drL = ledgerMap.get(rj.drLedgerId);
        const crL = ledgerMap.get(rj.crLedgerId);
        if (!drL || !crL) continue;
        promoted.push({
          id: rj.id,
          companyId: company.id,
          createdBy: '',
          voucherType: 'Journal',
          voucherNo: `REV-${rj.id.slice(-4)}`,
          date: rj.date,
          mode: 'accounting',
          entryMode: 'double',
          totalDebitPaise: rj.amountPaise,
          totalCreditPaise: rj.amountPaise,
          narration: rj.title,
          entries: [
            { ledgerId: drL.id, ledgerName: drL.name, drCr: 'Dr', amountPaise: rj.amountPaise },
            { ledgerId: crL.id, ledgerName: crL.name, drCr: 'Cr', amountPaise: rj.amountPaise },
          ],
        });
      }
    }

    return { ...dataset, vouchers: promoted };
  }, [dataset, includeOptional, includeMemo, includeRevJvs, revJvs, company.id, pTo]);

  const scenPnl = useMemo(() => computeProfitAndLoss(scenarioDataset, pFrom, pTo), [scenarioDataset, pFrom, pTo]);
  const scenBs = useMemo(() => computeBalanceSheet(scenarioDataset, pFrom, pTo), [scenarioDataset, pFrom, pTo]);

  const comparisonRows = [
    { section: 'Profit & Loss', label: 'Sales / Revenue', actual: actualPnl.salesTotal, scen: scenPnl.salesTotal },
    { section: 'Profit & Loss', label: 'Purchases', actual: actualPnl.purchaseTotal, scen: scenPnl.purchaseTotal },
    { section: 'Profit & Loss', label: 'Direct Expenses', actual: actualPnl.directExpTotal, scen: scenPnl.directExpTotal },
    { section: 'Profit & Loss', label: 'Gross Profit', actual: actualPnl.grossProfit, scen: scenPnl.grossProfit, bold: true },
    { section: 'Profit & Loss', label: 'Indirect Income', actual: actualPnl.indirectIncTotal, scen: scenPnl.indirectIncTotal },
    { section: 'Profit & Loss', label: 'Indirect Expenses', actual: actualPnl.indirectExpTotal, scen: scenPnl.indirectExpTotal },
    { section: 'Profit & Loss', label: 'Net Profit / (Loss)', actual: actualPnl.netProfit, scen: scenPnl.netProfit, bold: true },
    { section: 'Balance Sheet', label: 'Capital Account', actual: actualBs.capital.total, scen: scenBs.capital.total },
    { section: 'Balance Sheet', label: 'Loans (Liability)', actual: actualBs.loans.total, scen: scenBs.loans.total },
    { section: 'Balance Sheet', label: 'Current Liabilities', actual: actualBs.currentLiabilities.total, scen: scenBs.currentLiabilities.total },
    { section: 'Balance Sheet', label: 'Fixed Assets', actual: actualBs.fixedAssets.total, scen: scenBs.fixedAssets.total },
    { section: 'Balance Sheet', label: 'Current Assets', actual: actualBs.currentAssets.total, scen: scenBs.currentAssets.total },
    { section: 'Balance Sheet', label: 'Closing Stock', actual: actualBs.closingStockPaise, scen: scenBs.closingStockPaise },
    { section: 'Balance Sheet', label: 'Total Assets / Liabilities', actual: actualBs.totalAssets, scen: scenBs.totalAssets, bold: true },
  ];

  // --- TAB 2: CONFIRMATION OF ACCOUNTS LETTER ---
  const sortedLedgers = useMemo(
    () => [...dataset.ledgers].sort((a, b) => a.name.localeCompare(b.name)),
    [dataset.ledgers]
  );
  const [confirmLedgerId, setConfirmLedgerId] = useState(sortedLedgers[0]?.id || '');
  const [showTxnsInLetter, setShowTxnsInLetter] = useState(true);
  const [letterNote, setLetterNote] = useState(
    'Please verify the balance shown below with your books of accounts and return a signed copy within 7 days for our statutory audit records.'
  );

  const confirmLedger = dataset.ledgers.find((l) => l.id === confirmLedgerId) || sortedLedgers[0];
  const confirmData = useMemo(() => {
    if (!confirmLedger) return null;
    return computeLedgerMovements(confirmLedger.id, dataset, pFrom, pTo);
  }, [confirmLedger, dataset, pFrom, pTo]);

  // --- TAB 3: MULTI-COMPANY CONSOLIDATION ---
  const [selectedCoIds, setSelectedCoIds] = useState<string[]>(() =>
    companies.map((c) => c.id)
  );
  const [loadingCons, setLoadingCons] = useState(false);
  const [consError, setConsError] = useState('');
  const [consSnapshots, setConsSnapshots] = useState<
    Array<{
      company: Company;
      pnl: ReturnType<typeof computeProfitAndLoss>;
      bs: ReturnType<typeof computeBalanceSheet>;
    }>
  >([]);

  const handleRunConsolidation = async () => {
    const targets = companies.filter((c) => selectedCoIds.includes(c.id));
    if (targets.length === 0) return;
    setLoadingCons(true);
    setConsError('');
    try {
      const snaps = [];
      for (const co of targets) {
        const ds = co.id === company.id ? dataset : await onLoadCompanyDataset(co.id);
        snaps.push({
          company: co,
          pnl: computeProfitAndLoss(ds, pFrom, pTo),
          bs: computeBalanceSheet(ds, pFrom, pTo),
        });
      }
      setConsSnapshots(snaps);
    } catch (err) {
      setConsError(err instanceof Error ? err.message : 'Failed to load company data for consolidation.');
    } finally {
      setLoadingCons(false);
    }
  };

  useEffect(() => {
    if (tab === 'consolidation' && consSnapshots.length === 0 && companies.length > 0) {
      void handleRunConsolidation();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  const handleExport = () => {
    if (tab === 'scenario') {
      exportRowsToExcel(
        comparisonRows.map((r) => ({
          Section: r.section,
          LineItem: r.label,
          Actual: r.actual / 100,
          Scenario: r.scen / 100,
          Variance: (r.scen - r.actual) / 100,
        })),
        'ScenarioCompare',
        `${company.name}_Scenario_Comparison`
      );
    } else if (tab === 'consolidation' && consSnapshots.length > 0) {
      const metrics: Array<{ label: string; get: (s: (typeof consSnapshots)[number]) => number }> = [
        { label: 'Sales / Revenue', get: (s) => s.pnl.salesTotal },
        { label: 'Purchases', get: (s) => s.pnl.purchaseTotal },
        { label: 'Gross Profit', get: (s) => s.pnl.grossProfit },
        { label: 'Indirect Expenses', get: (s) => s.pnl.indirectExpTotal },
        { label: 'Net Profit / (Loss)', get: (s) => s.pnl.netProfit },
        { label: 'Capital Account', get: (s) => s.bs.capital.total },
        { label: 'Loans', get: (s) => s.bs.loans.total },
        { label: 'Current Liabilities', get: (s) => s.bs.currentLiabilities.total },
        { label: 'Fixed Assets', get: (s) => s.bs.fixedAssets.total },
        { label: 'Current Assets', get: (s) => s.bs.currentAssets.total },
        { label: 'Closing Stock', get: (s) => s.bs.closingStockPaise },
        { label: 'Total Assets', get: (s) => s.bs.totalAssets },
      ];
      exportRowsToExcel(
        metrics.map((m) => {
          const row: Record<string, string | number> = { LineItem: m.label };
          let sum = 0;
          for (const s of consSnapshots) {
            const val = m.get(s);
            row[s.company.name] = val / 100;
            sum += val;
          }
          row['Group Total'] = sum / 100;
          return row;
        }),
        'GroupConsolidation',
        `Consolidated_Group_Report`
      );
    }
  };

  const tabBtn = (id: PowerTab, label: string, icon: React.ReactNode) => (
    <button
      key={id}
      type="button"
      onClick={() => setTab(id)}
      className={`px-3 py-2 text-[12.5px] font-semibold inline-flex items-center gap-1.5 border-b-2 cursor-pointer whitespace-nowrap ${
        tab === id
          ? 'border-[var(--sa-navy)] text-[var(--sa-navy)] dark:border-[var(--sa-accent)] dark:text-[var(--sa-accent-text)] bg-[var(--sa-surface)]'
          : 'border-transparent text-[var(--sa-muted)] hover:text-[var(--sa-text)]'
      }`}
    >
      {icon}
      <span>{label}</span>
    </button>
  );

  return (
    <div className="h-full w-full flex flex-col bg-[var(--sa-bg)] overflow-hidden">
      {/* Header */}
      <div className="px-4 py-2.5 bg-[var(--sa-surface)] border-b border-[var(--sa-border-strong)] flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <button type="button" onClick={onBack} className="sa-btn px-2 py-1">
            <ArrowLeft className="w-3.5 h-3.5" />
          </button>
          <div className="min-w-0">
            <h1 className="font-display text-[15px] font-bold text-[var(--sa-navy)] dark:text-[var(--sa-accent-text)] truncate">
              Scenario, Audit Confirmation &amp; Group Consolidation
            </h1>
            <p className="text-[11px] text-[var(--sa-muted)] truncate">
              {company.name} · {formatDateDisplay(pFrom)} – {formatDateDisplay(pTo)} · Tip: Press Alt+N for Calculator
            </p>
          </div>
        </div>
        {tab !== 'confirmation' && (
          <button type="button" onClick={handleExport} className="sa-btn inline-flex items-center gap-1.5 text-[12px]">
            <Download className="w-3.5 h-3.5" />
            Export Excel
          </button>
        )}
      </div>

      {/* Tabs */}
      <div className="px-3 bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] flex items-center gap-1 overflow-x-auto shrink-0">
        {tabBtn('scenario', 'Scenario & Reversing Journals', <GitCompareArrows className="w-3.5 h-3.5" />)}
        {tabBtn('confirmation', 'Confirmation of Accounts Letter', <FileCheck2 className="w-3.5 h-3.5" />)}
        {tabBtn('consolidation', 'Group Consolidation (Multi-Company)', <Building2 className="w-3.5 h-3.5" />)}
      </div>

      {/* Content */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-3.5">
        {/* TAB 1: SCENARIO & REVERSING JOURNALS */}
        {tab === 'scenario' && (
          <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_380px] gap-3">
            <div className="space-y-3">
              <div className="sa-card p-3 flex flex-wrap items-center gap-4 text-[12.5px]">
                <span className="font-bold text-[var(--sa-navy)] dark:text-[var(--sa-accent-text)]">
                  Scenario Includes:
                </span>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={includeOptional} onChange={(e) => setIncludeOptional(e.target.checked)} />
                  Optional Vouchers
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={includeMemo} onChange={(e) => setIncludeMemo(e.target.checked)} />
                  Memorandum Vouchers
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={includeRevJvs} onChange={(e) => setIncludeRevJvs(e.target.checked)} />
                  Reversing Journals ({revJvs.filter((r) => r.enabled).length})
                </label>
              </div>

              <section className="sa-card overflow-hidden">
                <div className="sa-section-head">
                  <span>Actual vs Provisional Scenario Comparison</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-[12.5px] border-collapse">
                    <thead className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border)] text-[11px] uppercase text-[var(--sa-muted)]">
                      <tr>
                        <th className="px-3 py-2 text-left">Section</th>
                        <th className="px-3 py-2 text-left">Particulars</th>
                        <th className="px-3 py-2 text-right">Actuals</th>
                        <th className="px-3 py-2 text-right">Scenario (What-If)</th>
                        <th className="px-3 py-2 text-right">Variance</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--sa-border)]">
                      {comparisonRows.map((r) => {
                        const diff = r.scen - r.actual;
                        return (
                          <tr key={`${r.section}_${r.label}`} className={r.bold ? 'bg-[var(--sa-surface-alt)]/60 font-bold' : ''}>
                            <td className="px-3 py-2 text-[11px] font-mono text-[var(--sa-muted)]">{r.section}</td>
                            <td className="px-3 py-2">{r.label}</td>
                            <td className="px-3 py-2 text-right font-mono">{fmt(r.actual)}</td>
                            <td className="px-3 py-2 text-right font-mono text-[var(--sa-navy)] dark:text-[var(--sa-primary)]">{fmt(r.scen)}</td>
                            <td className={`px-3 py-2 text-right font-mono font-bold ${diff === 0 ? 'text-[var(--sa-muted)]' : diff > 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-700 dark:text-red-300'}`}>
                              {diff > 0 ? '+' : ''}{fmt(diff)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>

            {/* Reversing Journal Builder */}
            <div className="space-y-3">
              <div className="sa-card p-3.5 space-y-2.5">
                <div className="text-[13px] font-bold">Add Provisional / Reversing Journal</div>
                <input className="sa-input w-full text-[12px]" placeholder="Title (e.g. Accrued Salary Mar)" value={jvTitle} onChange={(e) => setJvTitle(e.target.value)} />
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[10.5px] text-[var(--sa-muted)]">Entry Date</label>
                    <input type="date" className="sa-input w-full font-mono text-[12px]" value={jvDate} onChange={(e) => setJvDate(e.target.value)} />
                  </div>
                  <div>
                    <label className="text-[10.5px] text-[var(--sa-muted)]">Auto-Reverse Date</label>
                    <input type="date" className="sa-input w-full font-mono text-[12px]" value={jvRevDate} onChange={(e) => setJvRevDate(e.target.value)} />
                  </div>
                </div>
                <select className="sa-input w-full text-[12px]" value={jvDrId} onChange={(e) => setJvDrId(e.target.value)}>
                  <option value="">Select Debit (Dr) Ledger...</option>
                  {sortedLedgers.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
                <select className="sa-input w-full text-[12px]" value={jvCrId} onChange={(e) => setJvCrId(e.target.value)}>
                  <option value="">Select Credit (Cr) Ledger...</option>
                  {sortedLedgers.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
                <input type="number" className="sa-input w-full font-mono text-right" placeholder="Amount" value={jvAmt} onChange={(e) => setJvAmt(e.target.value)} />
                <button type="button" onClick={handleAddRevJv} className="sa-btn-primary w-full inline-flex items-center justify-center gap-1.5">
                  <Plus className="w-4 h-4" />
                  Add to Scenario (Non-Posting)
                </button>
              </div>

              <div className="sa-card overflow-hidden">
                <div className="sa-section-head">
                  <span>Saved Reversing Journals</span>
                  <span className="font-mono text-[11px]">{revJvs.length}</span>
                </div>
                <div className="divide-y divide-[var(--sa-border)] max-h-64 overflow-y-auto text-[12px]">
                  {revJvs.length === 0 ? (
                    <div className="p-4 text-[var(--sa-muted)] text-center">No reversing journals added yet.</div>
                  ) : (
                    revJvs.map((rj) => (
                      <div key={rj.id} className="p-2.5 flex items-start justify-between gap-2">
                        <label className="flex items-start gap-2 min-w-0 cursor-pointer">
                          <input
                            type="checkbox"
                            className="mt-1"
                            checked={rj.enabled}
                            onChange={(e) =>
                              persistRevJvs(revJvs.map((x) => (x.id === rj.id ? { ...x, enabled: e.target.checked } : x)))
                            }
                          />
                          <div className="min-w-0">
                            <div className="font-semibold truncate">{rj.title}</div>
                            <div className="text-[10.5px] font-mono text-[var(--sa-muted)]">
                              {formatDateDisplay(rj.date)}
                              {rj.reverseDate ? ` · Rev: ${formatDateDisplay(rj.reverseDate)}` : ''}
                            </div>
                          </div>
                        </label>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="font-mono font-bold">{fmt(rj.amountPaise)}</span>
                          <button
                            type="button"
                            onClick={() => persistRevJvs(revJvs.filter((x) => x.id !== rj.id))}
                            className="p-1 text-red-600 cursor-pointer"
                            title="Delete"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: CONFIRMATION OF ACCOUNTS LETTER */}
        {tab === 'confirmation' && (
          <div className="grid grid-cols-1 xl:grid-cols-[330px_minmax(0,1fr)] gap-3">
            <div className="sa-card p-3.5 space-y-3 h-fit">
              <div className="text-[13px] font-bold">Audit Letter Settings</div>
              <div>
                <label className="text-[11px] font-semibold text-[var(--sa-muted)]">Select Party / Ledger</label>
                <select className="sa-input w-full mt-0.5" value={confirmLedger?.id || ''} onChange={(e) => setConfirmLedgerId(e.target.value)}>
                  {sortedLedgers.map((l) => (
                    <option key={l.id} value={l.id}>{l.name} ({l.underGroupName})</option>
                  ))}
                </select>
              </div>
              <label className="flex items-center gap-2 text-[12px] cursor-pointer">
                <input type="checkbox" checked={showTxnsInLetter} onChange={(e) => setShowTxnsInLetter(e.target.checked)} />
                Include Statement of Transactions
              </label>
              <div>
                <label className="text-[11px] font-semibold text-[var(--sa-muted)]">Audit Request Message</label>
                <textarea
                  rows={3}
                  className="sa-input w-full mt-0.5 text-[12px]"
                  value={letterNote}
                  onChange={(e) => setLetterNote(e.target.value)}
                />
              </div>
              <button
                type="button"
                disabled={!confirmLedger || !confirmData}
                onClick={() => printElementHtml(confirmRef.current, `Confirmation of Accounts - ${confirmLedger?.name || ''}`)}
                className="sa-btn-primary w-full inline-flex items-center justify-center gap-1.5"
              >
                <Printer className="w-4 h-4" />
                Print / Save PDF
              </button>
              {confirmLedger && confirmData && (
                <div className="grid grid-cols-2 gap-2">
                  <a
                    href={buildWhatsAppUrl(
                      (confirmLedger.mobile || '').replace(/\D/g, ''),
                      `Confirmation of Accounts from ${company.name}\nParty: ${confirmLedger.name}\nPeriod: ${formatDateDisplay(pFrom)} to ${formatDateDisplay(pTo)}\nClosing Balance: ${formatDrCr(confirmData.closingSignedDr, { symbol: sym, decimals: dec, showZero: true })}\nPlease confirm if this agrees with your books.`
                    )}
                    target="_blank"
                    rel="noreferrer"
                    className="sa-btn inline-flex items-center justify-center gap-1.5 text-[12px]"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    WhatsApp
                  </a>
                  <a
                    href={buildMailtoUrl(
                      confirmLedger.email || '',
                      `Confirmation of Accounts (${formatDateDisplay(pFrom)} – ${formatDateDisplay(pTo)}) - ${company.name}`,
                      `Dear ${confirmLedger.name},\n\nAs per our books of accounts, your closing balance for the period ${formatDateDisplay(pFrom)} to ${formatDateDisplay(pTo)} is ${formatDrCr(confirmData.closingSignedDr, { symbol: sym, decimals: dec, showZero: true })}.\n\n${letterNote}\n\nRegards,\n${company.name}`
                    )}
                    className="sa-btn inline-flex items-center justify-center gap-1.5 text-[12px]"
                  >
                    <Mail className="w-3.5 h-3.5" />
                    Email
                  </a>
                </div>
              )}
            </div>

            <div className="sa-card p-4 overflow-auto">
              {confirmLedger && confirmData && (
                <div ref={confirmRef} className="max-w-3xl mx-auto border-2 border-[#0f1f35] rounded-[3px] p-7 bg-white text-slate-900">
                  <div className="border-b-2 border-[#0f1f35] pb-3 mb-4 flex justify-between items-start gap-3">
                    <div>
                      <div className="text-[19px] font-extrabold text-[#0f1f35]">{company.name}</div>
                      <div className="text-[11.5px] text-slate-600">{company.address}{company.city ? `, ${company.city}` : ''}{company.state ? ` — ${company.state}` : ''}</div>
                      <div className="text-[11px] text-slate-600">{company.gstin ? `GSTIN: ${company.gstin}` : ''}{company.phone ? ` · Ph: ${company.phone}` : ''}</div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-[13px] font-extrabold text-[#0f1f35] tracking-wide uppercase">Confirmation of Accounts</div>
                      <div className="text-[11px] font-mono text-slate-600 mt-1">Date: {formatDateDisplay(todayIso())}</div>
                    </div>
                  </div>

                  <div className="text-[12.5px] mb-4">
                    <div className="font-bold">To,</div>
                    <div className="font-extrabold text-[14px] mt-0.5">{confirmLedger.name}</div>
                    {confirmLedger.address && <div className="text-slate-700">{confirmLedger.address}</div>}
                    {confirmLedger.gstin && <div className="font-mono text-[11.5px] text-slate-600">GSTIN: {confirmLedger.gstin}</div>}
                  </div>

                  <div className="text-[12.5px] leading-relaxed mb-4">
                    <strong>Subject:</strong> Confirmation of Balance for period <strong>{formatDateDisplay(pFrom)}</strong> to <strong>{formatDateDisplay(pTo)}</strong>.
                    <p className="mt-2 text-slate-700">{letterNote}</p>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4 text-[11.5px]">
                    <div className="border border-slate-300 bg-slate-50 p-2">
                      <div className="text-[10px] uppercase text-slate-500 font-bold">Opening</div>
                      <div className="font-mono font-bold mt-0.5">{formatDrCr(confirmData.openingSignedDr, { symbol: sym, decimals: dec, showZero: true })}</div>
                    </div>
                    <div className="border border-slate-300 bg-slate-50 p-2">
                      <div className="text-[10px] uppercase text-slate-500 font-bold">Total Debit</div>
                      <div className="font-mono font-bold mt-0.5">{fmt(confirmData.totalDr)}</div>
                    </div>
                    <div className="border border-slate-300 bg-slate-50 p-2">
                      <div className="text-[10px] uppercase text-slate-500 font-bold">Total Credit</div>
                      <div className="font-mono font-bold mt-0.5">{fmt(confirmData.totalCr)}</div>
                    </div>
                    <div className="border border-[#0f1f35] bg-slate-100 p-2">
                      <div className="text-[10px] uppercase text-[#0f1f35] font-bold">Closing Balance</div>
                      <div className="font-mono font-extrabold text-[12.5px] mt-0.5">{formatDrCr(confirmData.closingSignedDr, { symbol: sym, decimals: dec, showZero: true })}</div>
                    </div>
                  </div>
                  <div className="text-[11px] mb-4">
                    <strong>Balance in Words:</strong> {numberToWordsINR(Math.abs(confirmData.closingSignedDr))} {confirmData.closingSignedDr >= 0 ? '(Debit)' : '(Credit)'}
                  </div>

                  {showTxnsInLetter && confirmData.movements.length > 0 && (
                    <table className="w-full border-collapse text-[11px] mb-5">
                      <thead>
                        <tr className="bg-slate-100">
                          <th className="border border-slate-400 px-2 py-1 text-left">Date</th>
                          <th className="border border-slate-400 px-2 py-1 text-left">Vch Type / No</th>
                          <th className="border border-slate-400 px-2 py-1 text-left">Particulars</th>
                          <th className="border border-slate-400 px-2 py-1 text-right">Debit</th>
                          <th className="border border-slate-400 px-2 py-1 text-right">Credit</th>
                        </tr>
                      </thead>
                      <tbody>
                        {confirmData.movements.slice(0, 60).map((m, i) => (
                          <tr key={i}>
                            <td className="border border-slate-300 px-2 py-1 font-mono whitespace-nowrap">{formatDateDisplay(m.date)}</td>
                            <td className="border border-slate-300 px-2 py-1 font-mono whitespace-nowrap">{m.voucherType} #{m.voucherNo}</td>
                            <td className="border border-slate-300 px-2 py-1">{m.particulars}</td>
                            <td className="border border-slate-300 px-2 py-1 text-right font-mono">{m.debitPaise > 0 ? fmt(m.debitPaise) : ''}</td>
                            <td className="border border-slate-300 px-2 py-1 text-right font-mono">{m.creditPaise > 0 ? fmt(m.creditPaise) : ''}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}

                  <div className="border-t-2 border-dashed border-slate-400 pt-4 mt-4 text-[11.5px] space-y-2">
                    <div className="font-bold uppercase text-[11px] tracking-wide">Party Confirmation Acknowledgement</div>
                    <div>[ &nbsp; ] I/We confirm that the above closing balance is correct. &nbsp;&nbsp; [ &nbsp; ] Disagreed (details attached / below).</div>
                    <div className="h-8 border-b border-slate-300" />
                    <div className="pt-8 flex justify-between text-[11px] text-slate-700">
                      <div className="border-t border-slate-800 pt-1 min-w-[160px] text-center font-bold">For {company.name}</div>
                      <div className="border-t border-slate-800 pt-1 min-w-[160px] text-center font-bold">Authorized Sign &amp; Stamp ({confirmLedger.name})</div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 3: MULTI-COMPANY CONSOLIDATION */}
        {tab === 'consolidation' && (
          <div className="space-y-3">
            <div className="sa-card p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[12.5px] font-bold mr-1">Select Companies:</span>
                {companies.map((c) => {
                  const checked = selectedCoIds.includes(c.id);
                  return (
                    <label
                      key={c.id}
                      className={`px-2.5 py-1 rounded-[2px] border text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                        checked
                          ? 'bg-[var(--sa-navy)] text-white border-[var(--sa-navy)]'
                          : 'bg-[var(--sa-surface-alt)] border-[var(--sa-border-strong)]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setSelectedCoIds((prev) =>
                            e.target.checked ? [...prev, c.id] : prev.filter((id) => id !== c.id)
                          )
                        }
                      />
                      <span>{c.name}</span>
                    </label>
                  );
                })}
              </div>
              <button
                type="button"
                disabled={loadingCons || selectedCoIds.length === 0}
                onClick={() => void handleRunConsolidation()}
                className="sa-btn-primary inline-flex items-center gap-1.5 text-[12px]"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingCons ? 'animate-spin' : ''}`} />
                {loadingCons ? 'Consolidating...' : 'Refresh Group Report'}
              </button>
            </div>
            {consError && (
              <div className="rounded-[2px] border border-[var(--sa-danger)] bg-red-50 dark:bg-red-950/40 px-3 py-2 text-[12.5px] font-medium text-red-700 dark:text-red-300">
                {consError}
              </div>
            )}

            <section className="sa-card overflow-hidden">
              <div className="sa-section-head">
                <span>Consolidated Group Profit &amp; Loss + Balance Sheet ({consSnapshots.length} Companies)</span>
              </div>
              {consSnapshots.length === 0 ? (
                <div className="p-8 text-center text-[13px] text-[var(--sa-muted)]">
                  Select one or more companies and click <strong>Refresh Group Report</strong>.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-[12.5px] border-collapse">
                    <thead className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] text-[11px] uppercase text-[var(--sa-muted)]">
                      <tr>
                        <th className="px-3 py-2 text-left">Line Item</th>
                        {consSnapshots.map((s) => (
                          <th key={s.company.id} className="px-3 py-2 text-right whitespace-nowrap">
                            {s.company.name}
                          </th>
                        ))}
                        <th className="px-3 py-2 text-right bg-[var(--sa-navy)]/10 text-[var(--sa-navy)] dark:text-[var(--sa-primary)] font-extrabold whitespace-nowrap">
                          Group Total
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--sa-border)]">
                      {[
                        { label: 'Sales / Revenue', get: (s: (typeof consSnapshots)[number]) => s.pnl.salesTotal },
                        { label: 'Purchases', get: (s: (typeof consSnapshots)[number]) => s.pnl.purchaseTotal },
                        { label: 'Direct Expenses', get: (s: (typeof consSnapshots)[number]) => s.pnl.directExpTotal },
                        { label: 'Gross Profit', get: (s: (typeof consSnapshots)[number]) => s.pnl.grossProfit, bold: true },
                        { label: 'Indirect Income', get: (s: (typeof consSnapshots)[number]) => s.pnl.indirectIncTotal },
                        { label: 'Indirect Expenses', get: (s: (typeof consSnapshots)[number]) => s.pnl.indirectExpTotal },
                        { label: 'Net Profit / (Loss)', get: (s: (typeof consSnapshots)[number]) => s.pnl.netProfit, bold: true },
                        { label: 'Capital Account', get: (s: (typeof consSnapshots)[number]) => s.bs.capital.total },
                        { label: 'Loans (Liability)', get: (s: (typeof consSnapshots)[number]) => s.bs.loans.total },
                        { label: 'Current Liabilities', get: (s: (typeof consSnapshots)[number]) => s.bs.currentLiabilities.total },
                        { label: 'Fixed Assets', get: (s: (typeof consSnapshots)[number]) => s.bs.fixedAssets.total },
                        { label: 'Current Assets', get: (s: (typeof consSnapshots)[number]) => s.bs.currentAssets.total },
                        { label: 'Closing Stock', get: (s: (typeof consSnapshots)[number]) => s.bs.closingStockPaise },
                        { label: 'Total Assets / Liabilities', get: (s: (typeof consSnapshots)[number]) => s.bs.totalAssets, bold: true },
                      ].map((row) => {
                        const groupTotal = consSnapshots.reduce((sum, s) => sum + row.get(s), 0);
                        return (
                          <tr key={row.label} className={row.bold ? 'bg-[var(--sa-surface-alt)]/60 font-bold' : ''}>
                            <td className="px-3 py-2">{row.label}</td>
                            {consSnapshots.map((s) => (
                              <td key={s.company.id} className="px-3 py-2 text-right font-mono">
                                {fmt(row.get(s))}
                              </td>
                            ))}
                            <td className="px-3 py-2 text-right font-mono font-extrabold bg-[var(--sa-navy)]/5 text-[var(--sa-navy)] dark:text-[var(--sa-primary)]">
                              {fmt(groupTotal)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
