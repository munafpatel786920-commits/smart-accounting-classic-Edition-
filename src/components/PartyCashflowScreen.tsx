import { Fragment, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Copy,
  FileSpreadsheet,
  Mail,
  MessageCircle,
  Search,
  ShieldAlert,
} from 'lucide-react';
import type { Company, CompanyDataset } from '../types/accounting';
import { computeLedgerBalances } from '../utils/accountingEngine';
import { isGroupDescendant } from '../utils/constants';
import { exportRowsToExcel } from '../utils/exportUtils';
import { formatDateDisplay, formatMoney, todayIso } from '../utils/money';
import {
  buildMailtoUrl,
  buildWhatsAppUrl,
  computePartyRemindersAndInterest,
  loadCashflowSettings,
  saveCashflowSettings,
  type CashflowSettings,
  type CreditLimitMode,
} from '../utils/partyCashflow';

interface PartyCashflowScreenProps {
  company: Company;
  dataset: CompanyDataset;
  periodTo: string;
  onOpenLedger: (ledgerId: string) => void;
  onNotify: (msg: string) => void;
  onBack: () => void;
}

export function PartyCashflowScreen({
  company,
  dataset,
  periodTo,
  onOpenLedger,
  onNotify,
  onBack,
}: PartyCashflowScreenProps) {
  const [tab, setTab] = useState<'reminders' | 'interest' | 'credit_limits'>('reminders');
  const [side, setSide] = useState<'receivables' | 'payables'>('receivables');
  const [asOfDate, setAsOfDate] = useState(periodTo || todayIso());
  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'overdue' | 'no_mobile'>('all');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [settings, setSettings] = useState<CashflowSettings>(() =>
    loadCashflowSettings(company.id)
  );

  const fmt = (p: number) =>
    formatMoney(p, {
      symbol: company.currencySymbol,
      decimals: company.decimalPlaces,
      showZero: true,
    });

  const reminders = useMemo(
    () => computePartyRemindersAndInterest(company, dataset, side, asOfDate, settings),
    [company, dataset, side, asOfDate, settings]
  );

  const filteredReminders = useMemo(() => {
    return reminders.filter((r) => {
      if (filterMode === 'overdue' && r.overduePendingPaise <= 0) return false;
      if (filterMode === 'no_mobile' && r.mobile.trim()) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          r.partyName.toLowerCase().includes(q) ||
          r.mobile.toLowerCase().includes(q) ||
          r.email.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [reminders, filterMode, search]);

  const totals = useMemo(() => {
    let pending = 0;
    let overdue = 0;
    let interest = 0;
    let overdueParties = 0;
    for (const r of reminders) {
      pending += r.totalPendingPaise;
      overdue += r.overduePendingPaise;
      interest += r.totalInterestPaise;
      if (r.overduePendingPaise > 0) overdueParties += 1;
    }
    return { pending, overdue, interest, overdueParties };
  }, [reminders]);

  const creditRows = useMemo(() => {
    const balances = computeLedgerBalances(dataset, '1900-01-01', asOfDate);
    const balMap = new Map<string, number>();
    for (const b of balances) balMap.set(b.ledger.id, b.closingSignedDr);

    return dataset.ledgers
      .filter(
        (l) =>
          isGroupDescendant(l.underGroupId, 'grp_debtors', dataset.groups) ||
          isGroupDescendant(l.underGroupId, 'grp_creditors', dataset.groups)
      )
      .map((l) => {
        const isDebtor = isGroupDescendant(l.underGroupId, 'grp_debtors', dataset.groups);
        const signed = balMap.get(l.id) || 0;
        const exposure = isDebtor ? Math.max(0, signed) : Math.max(0, -signed);
        const limit = l.creditLimitPaise || 0;
        const pct = limit > 0 ? Math.round((exposure / limit) * 100) : 0;
        const exceeded = limit > 0 && exposure > limit;
        const near = !exceeded && limit > 0 && pct >= 85;
        return {
          ledger: l,
          isDebtor,
          exposure,
          limit,
          pct,
          exceeded,
          near,
        };
      })
      .filter((r) => {
        if (!search.trim()) return true;
        return r.ledger.name.toLowerCase().includes(search.toLowerCase());
      })
      .sort((a, b) => Number(b.exceeded) - Number(a.exceeded) || b.pct - a.pct || b.exposure - a.exposure);
  }, [dataset, asOfDate, search]);

  const exceededCount = useMemo(
    () => creditRows.filter((r) => r.exceeded).length,
    [creditRows]
  );

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleCopy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onNotify(`Copied ${label} message to clipboard.`);
    } catch {
      onNotify('Copy failed — please copy manually.');
    }
  };

  const handleSaveSettings = () => {
    saveCashflowSettings(company.id, settings);
    onNotify('Cashflow, interest & credit limit settings saved.');
  };

  const handleExportInterest = () => {
    const out: Record<string, unknown>[] = [];
    for (const p of reminders) {
      for (const b of p.bills) {
        if (b.overdueDays <= 0 && tab === 'interest') continue;
        out.push({
          Party: p.partyName,
          Mobile: p.mobile || '',
          Email: p.email || '',
          BillRef: b.bill.billRef,
          BillDate: b.bill.date,
          CreditDays: b.creditPeriodDays,
          DueDate: b.dueDate,
          AgeDays: b.bill.ageDays,
          OverdueDays: b.overdueDays,
          PendingAmount: Number((b.bill.pendingPaise / 100).toFixed(2)),
          RatePercent: b.interestRatePct,
          InterestAmount: Number((b.interestPaise / 100).toFixed(2)),
          TotalWithInterest: Number((b.totalWithInterestPaise / 100).toFixed(2)),
        });
      }
    }
    exportRowsToExcel(out, 'Interest_Overdue', `Party_Interest_${side}_${asOfDate}`);
    onNotify('Exported party-wise overdue & interest report.');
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
              Party Reminders, Interest &amp; Credit Limits
            </h1>
            <p className="text-[12px] text-[var(--sa-muted)]">
              WhatsApp / Email payment reminders, overdue simple interest calculation &amp; credit limit controls
            </p>
          </div>
        </div>
        <div className="inline-flex border border-[var(--sa-border-strong)] rounded-[2px] bg-[var(--sa-surface-alt)] p-0.5">
          {(
            [
              ['reminders', 'Payment Reminders'],
              ['interest', 'Interest Calculation'],
              ['credit_limits', 'Credit Limits & Settings'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`px-3 py-1 text-[12.5px] font-semibold rounded-[2px] cursor-pointer whitespace-nowrap ${
                tab === id
                  ? 'bg-[var(--sa-navy)] text-white'
                  : 'text-[var(--sa-muted)] hover:text-[var(--sa-text)]'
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
            Total {side === 'receivables' ? 'Receivable' : 'Payable'}
          </div>
          <div className="text-[18px] font-mono font-bold text-[var(--sa-text)] tabular-nums">
            {fmt(totals.pending)}
          </div>
        </div>
        <div className="sa-card px-3 py-2">
          <div className="text-[11px] uppercase tracking-wider text-[var(--sa-muted)] font-semibold">
            Overdue Amount ({totals.overdueParties} parties)
          </div>
          <div className="text-[18px] font-mono font-bold text-[var(--sa-danger)] tabular-nums">
            {fmt(totals.overdue)}
          </div>
        </div>
        <div className="sa-card px-3 py-2">
          <div className="text-[11px] uppercase tracking-wider text-[var(--sa-muted)] font-semibold">
            Calculated Interest ({settings.defaultInterestRatePct}% p.a.)
          </div>
          <div className="text-[18px] font-mono font-bold text-amber-700 dark:text-amber-400 tabular-nums">
            {fmt(totals.interest)}
          </div>
        </div>
        <div className="sa-card px-3 py-2">
          <div className="text-[11px] uppercase tracking-wider text-[var(--sa-muted)] font-semibold">
            Credit Limit Exceeded
          </div>
          <div className="text-[18px] font-mono font-bold text-[var(--sa-text)] tabular-nums">
            {exceededCount} {exceededCount > 0 ? 'Alert' : 'OK'}
          </div>
        </div>
      </div>

      {/* Shared Controls Bar */}
      {tab !== 'credit_limits' && (
        <div className="sa-card p-2.5 flex flex-wrap items-center gap-2">
          <div className="inline-flex border border-[var(--sa-border-strong)] rounded-[2px] overflow-hidden">
            <button
              type="button"
              onClick={() => setSide('receivables')}
              className={`px-2.5 py-1 text-[12px] font-semibold cursor-pointer ${
                side === 'receivables'
                  ? 'bg-[var(--sa-navy)] text-white'
                  : 'bg-[var(--sa-surface)] text-[var(--sa-muted)]'
              }`}
            >
              Receivables
            </button>
            <button
              type="button"
              onClick={() => setSide('payables')}
              className={`px-2.5 py-1 text-[12px] font-semibold cursor-pointer ${
                side === 'payables'
                  ? 'bg-[var(--sa-navy)] text-white'
                  : 'bg-[var(--sa-surface)] text-[var(--sa-muted)]'
              }`}
            >
              Payables
            </button>
          </div>
          <div className="relative flex-1 min-w-[180px]">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--sa-muted)]" />
            <input
              className="sa-input w-full pl-8"
              placeholder="Search party name, mobile or email..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <label className="inline-flex items-center gap-1 text-[12px] text-[var(--sa-muted)]">
            <span>As of</span>
            <input
              type="date"
              className="sa-input"
              value={asOfDate}
              onChange={(e) => setAsOfDate(e.target.value)}
            />
          </label>
          {tab === 'reminders' && (
            <select
              className="sa-input"
              value={filterMode}
              onChange={(e) => setFilterMode(e.target.value as 'all' | 'overdue' | 'no_mobile')}
            >
              <option value="all">All Pending</option>
              <option value="overdue">Overdue Only</option>
              <option value="no_mobile">Missing Mobile</option>
            </select>
          )}
          {tab === 'interest' && (
            <>
              <label className="inline-flex items-center gap-1 text-[12px] text-[var(--sa-muted)]">
                <span>Rate % p.a.</span>
                <input
                  type="number"
                  min="0"
                  step="0.5"
                  className="sa-input w-16 font-mono text-right"
                  value={settings.defaultInterestRatePct}
                  onChange={(e) =>
                    setSettings((s) => ({
                      ...s,
                      defaultInterestRatePct: Math.max(0, Number(e.target.value) || 0),
                    }))
                  }
                />
              </label>
              <label className="inline-flex items-center gap-1 text-[12px] text-[var(--sa-muted)]">
                <span>Grace days</span>
                <input
                  type="number"
                  min="0"
                  className="sa-input w-14 font-mono text-right"
                  value={settings.graceDays}
                  onChange={(e) =>
                    setSettings((s) => ({
                      ...s,
                      graceDays: Math.max(0, Math.floor(Number(e.target.value) || 0)),
                    }))
                  }
                />
              </label>
            </>
          )}
          <button type="button" onClick={handleExportInterest} className="sa-btn">
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>Export Excel</span>
          </button>
        </div>
      )}

      {/* TAB 1: PAYMENT REMINDERS */}
      {tab === 'reminders' && (
        <div className="sa-card overflow-x-auto">
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] text-[var(--sa-text-secondary)]">
                <th className="px-3 py-2 text-left">Party / Contact</th>
                <th className="px-3 py-2 text-right">Total Pending</th>
                <th className="px-3 py-2 text-right">Overdue Amt</th>
                <th className="px-3 py-2 text-center">Overdue Bills</th>
                <th className="px-3 py-2 text-right">Interest Est.</th>
                <th className="px-3 py-2 text-right">One-Click Reminder</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--sa-border)]">
              {filteredReminders.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-8 text-center text-[var(--sa-muted)]">
                    No pending parties found for this filter.
                  </td>
                </tr>
              ) : (
                filteredReminders.map((p) => {
                  const isOpen = expandedIds.has(p.ledgerId);
                  return (
                    <Fragment key={p.ledgerId}>
                      <tr className="hover:bg-[var(--sa-surface-hover)]">
                        <td className="px-3 py-2">
                          <div className="flex items-start gap-1.5">
                            <button
                              type="button"
                              onClick={() => toggleExpand(p.ledgerId)}
                              className="mt-0.5 text-[var(--sa-muted)] hover:text-[var(--sa-text)] cursor-pointer"
                            >
                              {isOpen ? (
                                <ChevronDown className="w-4 h-4" />
                              ) : (
                                <ChevronRight className="w-4 h-4" />
                              )}
                            </button>
                            <div>
                              <button
                                type="button"
                                onClick={() => onOpenLedger(p.ledgerId)}
                                className="font-semibold text-[var(--sa-navy)] dark:text-[var(--sa-primary)] hover:underline cursor-pointer"
                              >
                                {p.partyName}
                              </button>
                              <div className="text-[11px] text-[var(--sa-muted)] font-mono">
                                {p.mobile || 'No mobile'} {p.email ? `· ${p.email}` : ''}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold">
                          {fmt(p.totalPendingPaise)}
                        </td>
                        <td
                          className={`px-3 py-2 text-right font-mono tabular-nums font-semibold ${
                            p.overduePendingPaise > 0
                              ? 'text-[var(--sa-danger)]'
                              : 'text-[var(--sa-muted)]'
                          }`}
                        >
                          {fmt(p.overduePendingPaise)}
                        </td>
                        <td className="px-3 py-2 text-center font-mono">
                          {p.overdueBillCount > 0 ? (
                            <span className="text-[var(--sa-danger)] font-semibold">
                              {p.overdueBillCount} ({p.maxOverdueDays}d)
                            </span>
                          ) : (
                            <span className="text-[var(--sa-muted)]">0</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-amber-700 dark:text-amber-400">
                          {p.totalInterestPaise > 0 ? fmt(p.totalInterestPaise) : '—'}
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <a
                              href={buildWhatsAppUrl(p.mobile, p.message, settings.countryCode)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="sa-btn py-1 px-2 text-[11.5px] text-emerald-700 dark:text-emerald-400"
                              title="Send via WhatsApp"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                              <span>WhatsApp</span>
                            </a>
                            <a
                              href={buildMailtoUrl(
                                p.email,
                                `Payment Reminder — ${company.name}`,
                                p.message
                              )}
                              className="sa-btn py-1 px-2 text-[11.5px]"
                              title="Send via Email"
                            >
                              <Mail className="w-3.5 h-3.5" />
                              <span>Email</span>
                            </a>
                            <button
                              type="button"
                              onClick={() => void handleCopy(p.message, p.partyName)}
                              className="sa-btn py-1 px-2 text-[11.5px]"
                              title="Copy reminder text"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                      {isOpen && (
                        <tr key={`${p.ledgerId}_bills`} className="bg-[var(--sa-surface-alt)]/50">
                          <td colSpan={6} className="px-6 py-2">
                            <div className="text-[11.5px] font-semibold text-[var(--sa-muted)] mb-1">
                              Pending Bills Breakdown ({p.bills.length})
                            </div>
                            <table className="w-full text-[12px] border-collapse">
                              <thead>
                                <tr className="text-[var(--sa-muted)] border-b border-[var(--sa-border)]">
                                  <th className="py-1 text-left">Bill Ref</th>
                                  <th className="py-1 text-left">Bill Date</th>
                                  <th className="py-1 text-left">Due Date</th>
                                  <th className="py-1 text-right">Overdue Days</th>
                                  <th className="py-1 text-right">Pending</th>
                                  <th className="py-1 text-right">Interest</th>
                                </tr>
                              </thead>
                              <tbody>
                                {p.bills.map((b, i) => (
                                  <tr key={i} className="border-b border-[var(--sa-border)]/50">
                                    <td className="py-1 font-mono">{b.bill.billRef}</td>
                                    <td className="py-1 font-mono">
                                      {b.bill.date === '2020-01-01'
                                        ? 'Opening'
                                        : formatDateDisplay(b.bill.date, company.dateFormat)}
                                    </td>
                                    <td className="py-1 font-mono">
                                      {formatDateDisplay(b.dueDate, company.dateFormat)}
                                    </td>
                                    <td
                                      className={`py-1 text-right font-mono ${
                                        b.overdueDays > 0 ? 'text-[var(--sa-danger)] font-semibold' : ''
                                      }`}
                                    >
                                      {b.overdueDays > 0 ? `${b.overdueDays} d` : 'Not due'}
                                    </td>
                                    <td className="py-1 text-right font-mono tabular-nums">
                                      {fmt(b.bill.pendingPaise)}
                                    </td>
                                    <td className="py-1 text-right font-mono tabular-nums text-amber-700 dark:text-amber-400">
                                      {b.interestPaise > 0 ? fmt(b.interestPaise) : '—'}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* TAB 2: INTEREST CALCULATION */}
      {tab === 'interest' && (
        <div className="sa-card overflow-x-auto">
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] text-[var(--sa-text-secondary)]">
                <th className="px-3 py-2 text-left">Party</th>
                <th className="px-3 py-2 text-left">Bill Ref / Date</th>
                <th className="px-3 py-2 text-right">Principal Due</th>
                <th className="px-3 py-2 text-center">Credit + Grace</th>
                <th className="px-3 py-2 text-right">Overdue Days</th>
                <th className="px-3 py-2 text-right">Interest ({settings.defaultInterestRatePct}%)</th>
                <th className="px-3 py-2 text-right">Total Payable</th>
                <th className="px-3 py-2 text-right">Share</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--sa-border)]">
              {reminders.flatMap((p) =>
                p.bills
                  .filter((b) => b.overdueDays > 0)
                  .map((b, idx) => {
                    const note = `Namaste ${p.partyName}, overdue interest calculation from ${company.name}:\nBill: ${b.bill.billRef}\nPrincipal: ${fmt(b.bill.pendingPaise)}\nOverdue: ${b.overdueDays} days @ ${b.interestRatePct}% p.a.\nInterest: ${fmt(b.interestPaise)}\nTotal Due: ${fmt(b.totalWithInterestPaise)}`;
                    return (
                      <tr key={`${p.ledgerId}_${idx}`} className="hover:bg-[var(--sa-surface-hover)]">
                        <td className="px-3 py-2 font-medium">{p.partyName}</td>
                        <td className="px-3 py-2 font-mono">
                          <div>{b.bill.billRef}</div>
                          <div className="text-[11px] text-[var(--sa-muted)]">
                            {b.bill.date === '2020-01-01'
                              ? 'Opening'
                              : formatDateDisplay(b.bill.date, company.dateFormat)}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          {fmt(b.bill.pendingPaise)}
                        </td>
                        <td className="px-3 py-2 text-center font-mono text-[var(--sa-muted)]">
                          {b.creditPeriodDays}+{settings.graceDays}d
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-[var(--sa-danger)] font-semibold">
                          {b.overdueDays} d
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold text-amber-700 dark:text-amber-400">
                          {fmt(b.interestPaise)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums font-bold">
                          {fmt(b.totalWithInterestPaise)}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <a
                            href={buildWhatsAppUrl(p.mobile, note, settings.countryCode)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="sa-btn py-1 px-2 text-[11px] text-emerald-700 dark:text-emerald-400"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                            <span>Send</span>
                          </a>
                        </td>
                      </tr>
                    );
                  })
              )}
              {reminders.every((p) => p.bills.every((b) => b.overdueDays <= 0)) && (
                <tr>
                  <td colSpan={8} className="px-3 py-8 text-center text-[var(--sa-muted)]">
                    No overdue bills found as of {formatDateDisplay(asOfDate, company.dateFormat)}.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* TAB 3: CREDIT LIMITS & SETTINGS */}
      {tab === 'credit_limits' && (
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_340px] gap-3">
          <div className="sa-card overflow-x-auto">
            <div className="px-3 py-2 border-b border-[var(--sa-border)] bg-[var(--sa-surface-alt)] flex items-center justify-between gap-2">
              <span className="font-bold text-[13px] text-[var(--sa-text)]">
                Party Credit Limit Utilization
              </span>
              <input
                className="sa-input w-56"
                placeholder="Search party..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <table className="w-full border-collapse text-[13px]">
              <thead>
                <tr className="border-b border-[var(--sa-border-strong)] text-[var(--sa-text-secondary)]">
                  <th className="px-3 py-2 text-left">Party (Group)</th>
                  <th className="px-3 py-2 text-right">Current Bal</th>
                  <th className="px-3 py-2 text-right">Credit Limit</th>
                  <th className="px-3 py-2 text-center">Usage</th>
                  <th className="px-3 py-2 text-left">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--sa-border)]">
                {creditRows.map((r) => (
                  <tr key={r.ledger.id} className="hover:bg-[var(--sa-surface-hover)]">
                    <td className="px-3 py-2">
                      <button
                        type="button"
                        onClick={() => onOpenLedger(r.ledger.id)}
                        className="font-semibold text-[var(--sa-navy)] dark:text-[var(--sa-primary)] hover:underline cursor-pointer"
                      >
                        {r.ledger.name}
                      </button>
                      <div className="text-[11px] text-[var(--sa-muted)]">
                        {r.isDebtor ? 'Debtor' : 'Creditor'}
                        {r.ledger.creditPeriodDays ? ` · ${r.ledger.creditPeriodDays}d terms` : ''}
                      </div>
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                      {fmt(r.exposure)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                      {r.limit > 0 ? fmt(r.limit) : 'No limit'}
                    </td>
                    <td className="px-3 py-2 text-center font-mono">
                      {r.limit > 0 ? `${r.pct}%` : '—'}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {r.exceeded ? (
                        <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-[var(--sa-danger)]">
                          <ShieldAlert className="w-3.5 h-3.5" /> Exceeded
                        </span>
                      ) : r.near ? (
                        <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-amber-700 dark:text-amber-400">
                          <AlertTriangle className="w-3.5 h-3.5" /> Near Limit
                        </span>
                      ) : r.limit > 0 ? (
                        <span className="text-[11.5px] font-semibold text-emerald-700 dark:text-emerald-400">
                          Safe
                        </span>
                      ) : (
                        <span className="text-[11.5px] text-[var(--sa-muted)]">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="sa-card p-4 space-y-3 h-fit">
            <div className="font-bold text-[14px] text-[var(--sa-text)] pb-1.5 border-b border-[var(--sa-border)]">
              Reminder &amp; Credit Controls
            </div>
            <label className="space-y-1 block">
              <span className="sa-form-label">On Credit Limit Exceeded (Voucher Entry)</span>
              <select
                className="sa-input w-full"
                value={settings.creditLimitMode}
                onChange={(e) =>
                  setSettings((s) => ({
                    ...s,
                    creditLimitMode: e.target.value as CreditLimitMode,
                  }))
                }
              >
                <option value="warn">Show Warning Alert (Allow Save)</option>
                <option value="block">Strict Block (Prevent Save)</option>
              </select>
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              <label className="space-y-1 block">
                <span className="sa-form-label">Default Interest % p.a.</span>
                <input
                  type="number"
                  min="0"
                  step="0.5"
                  className="sa-input w-full font-mono"
                  value={settings.defaultInterestRatePct}
                  onChange={(e) =>
                    setSettings((s) => ({
                      ...s,
                      defaultInterestRatePct: Math.max(0, Number(e.target.value) || 0),
                    }))
                  }
                />
              </label>
              <label className="space-y-1 block">
                <span className="sa-form-label">Grace Days</span>
                <input
                  type="number"
                  min="0"
                  className="sa-input w-full font-mono"
                  value={settings.graceDays}
                  onChange={(e) =>
                    setSettings((s) => ({
                      ...s,
                      graceDays: Math.max(0, Math.floor(Number(e.target.value) || 0)),
                    }))
                  }
                />
              </label>
            </div>
            <label className="space-y-1 block">
              <span className="sa-form-label">WhatsApp Country Code</span>
              <input
                className="sa-input w-full font-mono"
                value={settings.countryCode}
                onChange={(e) =>
                  setSettings((s) => ({ ...s, countryCode: e.target.value.replace(/\D/g, '') }))
                }
              />
            </label>
            <label className="space-y-1 block">
              <span className="sa-form-label">Reminder Message Template</span>
              <textarea
                rows={4}
                className="sa-input w-full text-[12px]"
                value={settings.reminderTemplate}
                onChange={(e) =>
                  setSettings((s) => ({ ...s, reminderTemplate: e.target.value }))
                }
              />
              <span className="text-[10.5px] text-[var(--sa-muted)]">
                Variables: {'{party}'}, {'{amount}'}, {'{bills}'}, {'{company}'}, {'{upi_line}'}
              </span>
            </label>
            <button type="button" onClick={handleSaveSettings} className="sa-btn-primary w-full justify-center">
              Save Cashflow Settings
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
