import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  FileWarning,
  History,
  MessageCircle,
  Search,
  ShieldAlert,
} from 'lucide-react';
import type { Company, CompanyDataset, ScreenId, Voucher, VoucherKind } from '../types/accounting';
import type { NavOptions } from '../types/workspace';
import {
  computeLedgerBalances,
  computeOutstandings,
  computeStockSummary,
} from '../utils/accountingEngine';
import { isGroupDescendant } from '../utils/constants';
import {
  getMsmeStatutoryLimitDays,
  loadMsmeConfigs,
  loadVoucherEditLogs,
  saveMsmeConfigs,
  type EditLogAction,
  type MsmeSupplierConfig,
} from '../utils/editLogStore';
import { exportRowsToExcel } from '../utils/exportUtils';
import { formatDateDisplay, formatMoney } from '../utils/money';
import { buildWhatsAppUrl } from '../utils/partyCashflow';

type ExceptionTab = 'negative' | 'registers' | 'edit_log' | 'msme_overdue';

interface ExceptionAuditScreenProps {
  company: Company;
  dataset: CompanyDataset;
  fromDate: string;
  toDate: string;
  initialTab?: ExceptionTab;
  onNavigate: (screen: ScreenId, opts?: NavOptions) => void;
  onOpenVoucher: (v: Voucher) => void;
  onBack: () => void;
}

export function ExceptionAuditScreen({
  company,
  dataset,
  fromDate,
  toDate,
  initialTab = 'negative',
  onNavigate,
  onOpenVoucher,
  onBack,
}: ExceptionAuditScreenProps) {
  const [tab, setTab] = useState<ExceptionTab>(initialTab);
  const [search, setSearch] = useState('');
  const [regFilter, setRegFilter] = useState<'all' | 'optional' | 'memo' | 'cancelled' | 'deleted'>('all');
  const [logFilter, setLogFilter] = useState<'all' | EditLogAction>('all');
  const [expandedLogId, setExpandedLogId] = useState<string | null>(null);
  const [msmeFilter, setMsmeFilter] = useState<'all' | 'msme' | 'overdue_rec' | 'overdue_pay'>('all');
  const [msmeConfigs, setMsmeConfigs] = useState<Record<string, MsmeSupplierConfig>>(() =>
    loadMsmeConfigs(company.id)
  );
  const [editingSupplierId, setEditingSupplierId] = useState<string | null>(null);

  const sym = company.currencySymbol || '₹';
  const dec = company.decimalPlaces ?? 2;
  const fmt = (paise: number) => formatMoney(paise, { symbol: sym, decimals: dec, showZero: true });
  const asOf = toDate || company.fyEnd;

  // 1. Negative Stock & Negative Ledgers
  const negativeStockRows = useMemo(() => {
    const summary = computeStockSummary(dataset, fromDate || company.fyStart, asOf);
    return summary.filter((r) => r.closingQty < 0 || r.isNegative);
  }, [dataset, fromDate, company.fyStart, asOf]);

  const negativeLedgerRows = useMemo(() => {
    const rows = computeLedgerBalances(dataset, fromDate || company.fyStart, asOf);
    const balMap = new Map(rows.map((r) => [r.ledger.id, r.closingSignedDr]));
    const issues: Array<{
      ledgerId: string;
      ledgerName: string;
      groupName: string;
      balancePaise: number;
      side: 'Dr' | 'Cr';
      reason: string;
      severity: 'critical' | 'warning';
    }> = [];

    for (const l of dataset.ledgers) {
      const signedDr = balMap.get(l.id) || 0;
      if (signedDr === 0) continue;
      const side: 'Dr' | 'Cr' = signedDr >= 0 ? 'Dr' : 'Cr';
      const absPaise = Math.abs(signedDr);
      const isCashBank =
        isGroupDescendant(l.underGroupId, 'grp_cash', dataset.groups) ||
        isGroupDescendant(l.underGroupId, 'grp_bank', dataset.groups);
      const isDebtor = isGroupDescendant(l.underGroupId, 'grp_debtors', dataset.groups);
      const isCreditor = isGroupDescendant(l.underGroupId, 'grp_creditors', dataset.groups);
      const isFixedAsset = isGroupDescendant(l.underGroupId, 'grp_fixed_assets', dataset.groups);
      const isExpense =
        isGroupDescendant(l.underGroupId, 'grp_direct_exp', dataset.groups) ||
        isGroupDescendant(l.underGroupId, 'grp_indirect_exp', dataset.groups) ||
        isGroupDescendant(l.underGroupId, 'grp_purchase', dataset.groups);
      const isIncome =
        isGroupDescendant(l.underGroupId, 'grp_direct_inc', dataset.groups) ||
        isGroupDescendant(l.underGroupId, 'grp_indirect_inc', dataset.groups) ||
        isGroupDescendant(l.underGroupId, 'grp_sales', dataset.groups);

      if (isCashBank && side === 'Cr') {
        issues.push({
          ledgerId: l.id,
          ledgerName: l.name,
          groupName: l.underGroupName,
          balancePaise: absPaise,
          side,
          reason: 'Negative Cash / Bank Balance (Credit)',
          severity: 'critical',
        });
      } else if (isDebtor && side === 'Cr') {
        issues.push({
          ledgerId: l.id,
          ledgerName: l.name,
          groupName: l.underGroupName,
          balancePaise: absPaise,
          side,
          reason: 'Debtor has Credit balance (Advance / Overpaid)',
          severity: 'warning',
        });
      } else if (isCreditor && side === 'Dr') {
        issues.push({
          ledgerId: l.id,
          ledgerName: l.name,
          groupName: l.underGroupName,
          balancePaise: absPaise,
          side,
          reason: 'Creditor has Debit balance (Advance / Overpaid)',
          severity: 'warning',
        });
      } else if (isFixedAsset && side === 'Cr') {
        issues.push({
          ledgerId: l.id,
          ledgerName: l.name,
          groupName: l.underGroupName,
          balancePaise: absPaise,
          side,
          reason: 'Fixed Asset has abnormal Credit balance',
          severity: 'critical',
        });
      } else if (isExpense && side === 'Cr') {
        issues.push({
          ledgerId: l.id,
          ledgerName: l.name,
          groupName: l.underGroupName,
          balancePaise: absPaise,
          side,
          reason: 'Expense / Purchase ledger in Credit',
          severity: 'warning',
        });
      } else if (isIncome && side === 'Dr') {
        issues.push({
          ledgerId: l.id,
          ledgerName: l.name,
          groupName: l.underGroupName,
          balancePaise: absPaise,
          side,
          reason: 'Sales / Income ledger in Debit',
          severity: 'warning',
        });
      }
    }
    return issues;
  }, [dataset, fromDate, company.fyStart, asOf]);

  // 2. Edit Log (Before vs After Diff)
  const editLogs = useMemo(() => loadVoucherEditLogs(company.id), [company.id, dataset.vouchers.length, dataset.auditLogs.length]);

  const filteredEditLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return editLogs.filter((l) => {
      if (logFilter !== 'all' && l.action !== logFilter) return false;
      if (!q) return true;
      return (
        l.voucherNo.toLowerCase().includes(q) ||
        l.voucherType.toLowerCase().includes(q) ||
        l.summary.toLowerCase().includes(q) ||
        l.partyName.toLowerCase().includes(q) ||
        l.userName.toLowerCase().includes(q)
      );
    });
  }, [editLogs, logFilter, search]);

  // 3. Optional / Memorandum / Cancelled / Deleted Register
  const specialRegisterRows = useMemo(() => {
    const rows: Array<{
      key: string;
      status: 'optional' | 'memo' | 'cancelled' | 'deleted';
      date: string;
      voucherType: string;
      voucherNo: string;
      party: string;
      amountPaise: number;
      narration: string;
      voucher?: Voucher;
    }> = [];

    for (const v of dataset.vouchers) {
      let status: 'optional' | 'memo' | 'cancelled' | null = null;
      if (v.isCancelled) status = 'cancelled';
      else if (v.voucherType === 'Memorandum') status = 'memo';
      else if (v.isOptional || v.voucherType === 'Optional') status = 'optional';
      if (!status) continue;
      rows.push({
        key: v.id,
        status,
        date: v.date,
        voucherType: v.voucherType,
        voucherNo: v.voucherNo,
        party: v.partyLedgerName || v.entries[0]?.ledgerName || '—',
        amountPaise: v.totalDebitPaise || v.totalCreditPaise || 0,
        narration: v.narration || '',
        voucher: v,
      });
    }

    for (const el of editLogs) {
      if (el.action !== 'DELETE' || !el.snapshot) continue;
      rows.push({
        key: el.id,
        status: 'deleted',
        date: el.snapshot.date,
        voucherType: el.snapshot.voucherType,
        voucherNo: el.snapshot.voucherNo,
        party: el.snapshot.partyLedgerName || '—',
        amountPaise: el.snapshot.totalDebitPaise || 0,
        narration: el.snapshot.narration || `Deleted by ${el.userName}`,
      });
    }

    return rows.sort((a, b) => b.date.localeCompare(a.date));
  }, [dataset.vouchers, editLogs]);

  const filteredSpecialRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return specialRegisterRows.filter((r) => {
      if (regFilter !== 'all' && r.status !== regFilter) return false;
      if (!q) return true;
      return (
        r.voucherNo.toLowerCase().includes(q) ||
        r.voucherType.toLowerCase().includes(q) ||
        r.party.toLowerCase().includes(q) ||
        r.narration.toLowerCase().includes(q)
      );
    });
  }, [specialRegisterRows, regFilter, search]);

  // 4. Overdue Receivables / Payables & MSME 43B(h) Tracker
  const creditorLedgers = useMemo(
    () =>
      dataset.ledgers
        .filter((l) => isGroupDescendant(l.underGroupId, 'grp_creditors', dataset.groups))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [dataset.ledgers, dataset.groups]
  );

  const ledgerById = useMemo(
    () => new Map(dataset.ledgers.map((l) => [l.id, l])),
    [dataset.ledgers]
  );

  const receivables = useMemo(
    () => computeOutstandings(dataset, 'receivables', asOf),
    [dataset, asOf]
  );
  const payables = useMemo(
    () => computeOutstandings(dataset, 'payables', asOf),
    [dataset, asOf]
  );

  const combinedOverdue = useMemo(() => {
    const rows: Array<{
      kind: 'receivable' | 'payable';
      voucherType: VoucherKind;
      voucherNo: string;
      date: string;
      billRef: string;
      partyLedgerId: string;
      partyName: string;
      pendingPaise: number;
      ageDays: number;
      isMsme: boolean;
      msmeLimitDays: number;
      msmeStatus: 'disallowed' | 'due_soon' | 'ok' | 'na';
      udyamNo?: string;
    }> = [];

    for (const r of receivables) {
      rows.push({
        kind: 'receivable',
        voucherType: r.voucherType,
        voucherNo: r.voucherNo,
        date: r.date,
        billRef: r.billRef,
        partyLedgerId: r.partyLedgerId,
        partyName: r.partyLedgerName,
        pendingPaise: r.pendingPaise,
        ageDays: r.ageDays,
        isMsme: false,
        msmeLimitDays: 0,
        msmeStatus: 'na',
      });
    }

    for (const p of payables) {
      const cfg = msmeConfigs[p.partyLedgerId];
      const limitDays = getMsmeStatutoryLimitDays(cfg);
      let msmeStatus: 'disallowed' | 'due_soon' | 'ok' | 'na' = 'na';
      if (cfg?.isMsme && limitDays > 0) {
        if (p.ageDays > limitDays) msmeStatus = 'disallowed';
        else if (limitDays - p.ageDays <= 7) msmeStatus = 'due_soon';
        else msmeStatus = 'ok';
      }
      rows.push({
        kind: 'payable',
        voucherType: p.voucherType,
        voucherNo: p.voucherNo,
        date: p.date,
        billRef: p.billRef,
        partyLedgerId: p.partyLedgerId,
        partyName: p.partyLedgerName,
        pendingPaise: p.pendingPaise,
        ageDays: p.ageDays,
        isMsme: Boolean(cfg?.isMsme),
        msmeLimitDays: limitDays,
        msmeStatus,
        udyamNo: cfg?.udyamNo,
      });
    }

    return rows.sort((a, b) => b.ageDays - a.ageDays);
  }, [receivables, payables, msmeConfigs]);

  const filteredOverdue = useMemo(() => {
    const q = search.trim().toLowerCase();
    return combinedOverdue.filter((r) => {
      if (msmeFilter === 'msme' && !r.isMsme) return false;
      if (msmeFilter === 'overdue_rec' && (r.kind !== 'receivable' || r.ageDays <= 30)) return false;
      if (msmeFilter === 'overdue_pay' && (r.kind !== 'payable' || r.ageDays <= 30)) return false;
      if (!q) return true;
      return (
        r.partyName.toLowerCase().includes(q) ||
        r.billRef.toLowerCase().includes(q) ||
        r.voucherNo.toLowerCase().includes(q)
      );
    });
  }, [combinedOverdue, msmeFilter, search]);

  const msmeAtRiskPaise = combinedOverdue
    .filter((r) => r.msmeStatus === 'disallowed')
    .reduce((s, r) => s + r.pendingPaise, 0);
  const msmeDueSoonCount = combinedOverdue.filter((r) => r.msmeStatus === 'due_soon').length;
  const overdueRecPaise = receivables
    .filter((r) => r.ageDays > 30)
    .reduce((s, r) => s + r.pendingPaise, 0);
  const overduePayPaise = payables
    .filter((r) => r.ageDays > 30)
    .reduce((s, r) => s + r.pendingPaise, 0);

  const updateSupplierConfig = (ledgerId: string, patch: Partial<MsmeSupplierConfig>) => {
    const current = msmeConfigs[ledgerId] || {
      ledgerId,
      isMsme: false,
      category: 'Micro',
      hasWrittenAgreement: true,
      agreedDays: 45,
    };
    const next: Record<string, MsmeSupplierConfig> = {
      ...msmeConfigs,
      [ledgerId]: { ...current, ...patch, ledgerId },
    };
    setMsmeConfigs(next);
    saveMsmeConfigs(company.id, next);
  };

  const handleExport = () => {
    if (tab === 'negative') {
      exportRowsToExcel(
        [
          ...negativeStockRows.map((s) => ({
            Type: 'Negative Stock',
            Name: s.item.name,
            Group: s.item.stockGroupName || '',
            Balance: `${s.closingQty} ${s.item.unitSymbol}`,
            Reason: 'Closing stock quantity below zero',
          })),
          ...negativeLedgerRows.map((l) => ({
            Type: 'Abnormal Ledger',
            Name: l.ledgerName,
            Group: l.groupName,
            Balance: `${fmt(l.balancePaise)} ${l.side}`,
            Reason: l.reason,
          })),
        ],
        'Exceptions',
        `${company.name}_Negative_Stock_Ledgers`
      );
    } else if (tab === 'registers') {
      exportRowsToExcel(
        filteredSpecialRows.map((r) => ({
          Status: r.status.toUpperCase(),
          Date: formatDateDisplay(r.date),
          VoucherType: r.voucherType,
          VoucherNo: r.voucherNo,
          Party: r.party,
          Amount: r.amountPaise / 100,
          Narration: r.narration,
        })),
        'SpecialRegister',
        `${company.name}_Optional_Memo_Cancelled`
      );
    } else if (tab === 'edit_log') {
      exportRowsToExcel(
        filteredEditLogs.flatMap((l) =>
          l.diffs.map((d) => ({
            Timestamp: l.timestampIso,
            Action: l.action,
            Rev: l.revision,
            Voucher: `${l.voucherType} #${l.voucherNo}`,
            User: l.userName,
            Field: d.field,
            Before: d.before,
            After: d.after,
          }))
        ),
        'EditLogDiff',
        `${company.name}_MCA_Edit_Log`
      );
    } else {
      exportRowsToExcel(
        filteredOverdue.map((r) => ({
          Kind: r.kind === 'receivable' ? 'Receivable' : 'Payable',
          Party: r.partyName,
          BillRef: r.billRef,
          Date: formatDateDisplay(r.date),
          AgeDays: r.ageDays,
          Pending: r.pendingPaise / 100,
          MSME: r.isMsme ? `Yes (${r.msmeLimitDays}d limit)` : 'No',
          MSME_Status:
            r.msmeStatus === 'disallowed'
              ? '43B(h) Overdue'
              : r.msmeStatus === 'due_soon'
                ? 'Due Soon'
                : r.msmeStatus === 'ok'
                  ? 'Within Limit'
                  : 'N/A',
          UdyamNo: r.udyamNo || '',
        })),
        'MSME_43Bh',
        `${company.name}_Overdue_MSME_43Bh`
      );
    }
  };

  const tabBtn = (id: ExceptionTab, label: string, count: number, icon: React.ReactNode) => (
    <button
      key={id}
      type="button"
      onClick={() => setTab(id)}
      className={`px-3 py-2 text-[12.5px] font-semibold inline-flex items-center gap-1.5 border-b-2 cursor-pointer whitespace-nowrap transition-colors ${
        tab === id
          ? 'border-[var(--sa-navy)] text-[var(--sa-navy)] dark:border-[var(--sa-accent)] dark:text-[var(--sa-accent-text)] bg-[var(--sa-surface)]'
          : 'border-transparent text-[var(--sa-muted)] hover:text-[var(--sa-text)]'
      }`}
    >
      {icon}
      <span>{label}</span>
      <span className="font-mono text-[10.5px] px-1.5 py-0.2 rounded-[2px] bg-[var(--sa-bg)] border border-[var(--sa-border)]">
        {count}
      </span>
    </button>
  );

  return (
    <div className="h-full w-full flex flex-col bg-[var(--sa-bg)] overflow-hidden">
      {/* Top Bar */}
      <div className="px-4 py-2.5 bg-[var(--sa-surface)] border-b border-[var(--sa-border-strong)] flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <button type="button" onClick={onBack} className="sa-btn px-2 py-1">
            <ArrowLeft className="w-3.5 h-3.5" />
          </button>
          <div className="min-w-0">
            <h1 className="font-display text-[15px] font-bold text-[var(--sa-navy)] dark:text-[var(--sa-accent-text)] truncate">
              Exception Reports &amp; Audit Control
            </h1>
            <p className="text-[11px] text-[var(--sa-muted)] truncate">
              {company.name} · As of {formatDateDisplay(asOf)} · MCA Edit Log &amp; MSME 43B(h)
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[var(--sa-muted)] absolute left-2 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search bills, vouchers, parties..."
              className="sa-input pl-7 text-[12px] w-56"
            />
          </div>
          <button type="button" onClick={handleExport} className="sa-btn inline-flex items-center gap-1.5 text-[12px]">
            <Download className="w-3.5 h-3.5" />
            Excel
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="px-3 bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] flex items-center gap-1 overflow-x-auto shrink-0">
        {tabBtn(
          'negative',
          'Negative Stock & Ledgers',
          negativeStockRows.length + negativeLedgerRows.length,
          <AlertTriangle className="w-3.5 h-3.5" />
        )}
        {tabBtn(
          'registers',
          'Optional / Memo / Cancelled',
          specialRegisterRows.length,
          <FileWarning className="w-3.5 h-3.5" />
        )}
        {tabBtn(
          'edit_log',
          'Edit Log (Before vs After)',
          editLogs.length,
          <History className="w-3.5 h-3.5" />
        )}
        {tabBtn(
          'msme_overdue',
          'Overdue & MSME 43B(h)',
          combinedOverdue.length,
          <Clock className="w-3.5 h-3.5" />
        )}
      </div>

      {/* Body */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-3.5">
        {tab === 'negative' && (
          <div className="space-y-3.5">
            {/* KPI strip */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              <div className="sa-card p-3 border-l-[3px] border-l-red-600">
                <div className="text-[11px] uppercase tracking-wider text-[var(--sa-muted)] font-semibold">
                  Negative Stock Items
                </div>
                <div className="text-[20px] font-mono font-bold text-red-700 dark:text-red-300 mt-0.5">
                  {negativeStockRows.length}
                </div>
              </div>
              <div className="sa-card p-3 border-l-[3px] border-l-amber-600">
                <div className="text-[11px] uppercase tracking-wider text-[var(--sa-muted)] font-semibold">
                  Abnormal / Negative Ledgers
                </div>
                <div className="text-[20px] font-mono font-bold text-amber-700 dark:text-amber-300 mt-0.5">
                  {negativeLedgerRows.length}
                </div>
              </div>
              <div className="sa-card p-3 border-l-[3px] border-l-[var(--sa-navy)]">
                <div className="text-[11px] uppercase tracking-wider text-[var(--sa-muted)] font-semibold">
                  Audit Health Status
                </div>
                <div className="text-[14px] font-bold text-[var(--sa-text)] mt-1.5">
                  {negativeStockRows.length + negativeLedgerRows.length === 0
                    ? 'Clean — No exceptions found'
                    : 'Review flagged balances below'}
                </div>
              </div>
            </div>

            {/* Negative Stock */}
            <section className="sa-card overflow-hidden">
              <div className="sa-section-head">
                <span>Negative Stock Items</span>
                <span className="font-mono text-[11px] text-[var(--sa-muted)]">
                  {negativeStockRows.length} item(s)
                </span>
              </div>
              {negativeStockRows.length === 0 ? (
                <div className="p-5 text-center text-[12.5px] text-[var(--sa-muted)]">
                  No negative stock items detected as of {formatDateDisplay(asOf)}.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-[12.5px] border-collapse">
                    <thead className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border)] text-[11px] uppercase text-[var(--sa-muted)]">
                      <tr>
                        <th className="px-3 py-2 text-left">Item Name</th>
                        <th className="px-3 py-2 text-left">Group</th>
                        <th className="px-3 py-2 text-right">Inward</th>
                        <th className="px-3 py-2 text-right">Outward</th>
                        <th className="px-3 py-2 text-right">Closing Qty</th>
                        <th className="px-3 py-2 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--sa-border)]">
                      {negativeStockRows.map((s) => (
                        <tr key={s.item.id} className="hover:bg-[var(--sa-surface-alt)]/60">
                          <td className="px-3 py-2 font-semibold">{s.item.name}</td>
                          <td className="px-3 py-2 text-[var(--sa-muted)]">{s.item.stockGroupName || '—'}</td>
                          <td className="px-3 py-2 text-right font-mono">{s.inwardQty} {s.item.unitSymbol}</td>
                          <td className="px-3 py-2 text-right font-mono">{s.outwardQty} {s.item.unitSymbol}</td>
                          <td className="px-3 py-2 text-right font-mono font-bold text-red-700 dark:text-red-300">
                            {s.closingQty} {s.item.unitSymbol}
                          </td>
                          <td className="px-3 py-2 text-right">
                            <button
                              type="button"
                              onClick={() => onNavigate('report_stock_ledger')}
                              className="sa-btn text-[11px] py-0.5 px-2"
                            >
                              Inspect
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Negative / Abnormal Ledgers */}
            <section className="sa-card overflow-hidden">
              <div className="sa-section-head">
                <span>Negative &amp; Abnormal Ledger Balances</span>
                <span className="font-mono text-[11px] text-[var(--sa-muted)]">
                  {negativeLedgerRows.length} ledger(s)
                </span>
              </div>
              {negativeLedgerRows.length === 0 ? (
                <div className="p-5 text-center text-[12.5px] text-[var(--sa-muted)]">
                  All Cash, Bank, Party, Asset, Income, and Expense ledgers have normal balances.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-[12.5px] border-collapse">
                    <thead className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border)] text-[11px] uppercase text-[var(--sa-muted)]">
                      <tr>
                        <th className="px-3 py-2 text-left">Ledger</th>
                        <th className="px-3 py-2 text-left">Group</th>
                        <th className="px-3 py-2 text-left">Issue</th>
                        <th className="px-3 py-2 text-right">Balance</th>
                        <th className="px-3 py-2 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--sa-border)]">
                      {negativeLedgerRows.map((l) => (
                        <tr key={l.ledgerId} className="hover:bg-[var(--sa-surface-alt)]/60">
                          <td className="px-3 py-2 font-semibold">{l.ledgerName}</td>
                          <td className="px-3 py-2 text-[var(--sa-muted)]">{l.groupName}</td>
                          <td className="px-3 py-2">
                            <span
                              className={`inline-block px-1.5 py-0.5 text-[11px] rounded-[2px] border font-medium ${
                                l.severity === 'critical'
                                  ? 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border-red-200 dark:border-red-800'
                                  : 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                              }`}
                            >
                              {l.reason}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-right font-mono font-bold">
                            {fmt(l.balancePaise)} {l.side}
                          </td>
                          <td className="px-3 py-2 text-right">
                            <button
                              type="button"
                              onClick={() => onNavigate('report_ledger')}
                              className="sa-btn text-[11px] py-0.5 px-2"
                            >
                              Ledger
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        )}

        {tab === 'registers' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(['all', 'optional', 'memo', 'cancelled', 'deleted'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setRegFilter(f)}
                  className={`px-2.5 py-1 text-[12px] font-semibold rounded-[2px] border cursor-pointer capitalize ${
                    regFilter === f
                      ? 'bg-[var(--sa-navy)] text-white border-[var(--sa-navy)]'
                      : 'bg-[var(--sa-surface)] border-[var(--sa-border-strong)] text-[var(--sa-text)]'
                  }`}
                >
                  {f === 'memo' ? 'Memorandum' : f}
                </button>
              ))}
            </div>

            <section className="sa-card overflow-hidden">
              {filteredSpecialRows.length === 0 ? (
                <div className="p-8 text-center text-[13px] text-[var(--sa-muted)]">
                  No Optional, Memorandum, Cancelled, or Deleted vouchers found.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-[12.5px] border-collapse">
                    <thead className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border)] text-[11px] uppercase text-[var(--sa-muted)]">
                      <tr>
                        <th className="px-3 py-2 text-left">Status</th>
                        <th className="px-3 py-2 text-left">Date</th>
                        <th className="px-3 py-2 text-left">Voucher</th>
                        <th className="px-3 py-2 text-left">Party / Account</th>
                        <th className="px-3 py-2 text-right">Amount</th>
                        <th className="px-3 py-2 text-left">Narration</th>
                        <th className="px-3 py-2 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--sa-border)]">
                      {filteredSpecialRows.map((r) => (
                        <tr key={r.key} className="hover:bg-[var(--sa-surface-alt)]/60">
                          <td className="px-3 py-2">
                            <span
                              className={`inline-block px-1.5 py-0.5 text-[10.5px] font-mono font-bold uppercase rounded-[2px] border ${
                                r.status === 'deleted' || r.status === 'cancelled'
                                  ? 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border-red-200 dark:border-red-800'
                                  : r.status === 'memo'
                                    ? 'bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800'
                                    : 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                              }`}
                            >
                              {r.status}
                            </span>
                          </td>
                          <td className="px-3 py-2 font-mono text-[12px] whitespace-nowrap">
                            {formatDateDisplay(r.date)}
                          </td>
                          <td className="px-3 py-2 font-mono font-semibold whitespace-nowrap">
                            {r.voucherType} #{r.voucherNo}
                          </td>
                          <td className="px-3 py-2">{r.party}</td>
                          <td className="px-3 py-2 text-right font-mono font-bold">
                            {fmt(r.amountPaise)}
                          </td>
                          <td className="px-3 py-2 text-[var(--sa-muted)] max-w-xs truncate">
                            {r.narration || '—'}
                          </td>
                          <td className="px-3 py-2 text-right">
                            {r.voucher ? (
                              <button
                                type="button"
                                onClick={() => onOpenVoucher(r.voucher!)}
                                className="sa-btn text-[11px] py-0.5 px-2"
                              >
                                Open
                              </button>
                            ) : (
                              <span className="text-[11px] text-[var(--sa-muted)] font-mono">
                                Archived
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        )}

        {tab === 'edit_log' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {(['all', 'CREATE', 'ALTER', 'CANCEL', 'RESTORE', 'DELETE'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setLogFilter(f)}
                    className={`px-2.5 py-1 text-[11.5px] font-mono font-semibold rounded-[2px] border cursor-pointer ${
                      logFilter === f
                        ? 'bg-[var(--sa-navy)] text-white border-[var(--sa-navy)]'
                        : 'bg-[var(--sa-surface)] border-[var(--sa-border-strong)] text-[var(--sa-text)]'
                    }`}
                  >
                    {f === 'all' ? 'ALL' : f}
                  </button>
                ))}
              </div>
              <span className="text-[11.5px] text-[var(--sa-muted)]">
                MCA Rule 3(1) style Before vs After tracking on every voucher save/delete
              </span>
            </div>

            <section className="sa-card overflow-hidden">
              {filteredEditLogs.length === 0 ? (
                <div className="p-8 text-center text-[13px] text-[var(--sa-muted)]">
                  No Before vs After voucher edit logs captured yet. Save, alter, cancel, or delete any voucher to record an MCA-style diff automatically.
                </div>
              ) : (
                <div className="divide-y divide-[var(--sa-border)]">
                  {filteredEditLogs.map((log) => {
                    const isOpen = expandedLogId === log.id;
                    return (
                      <div key={log.id}>
                        <button
                          type="button"
                          onClick={() => setExpandedLogId(isOpen ? null : log.id)}
                          className="w-full px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-left hover:bg-[var(--sa-surface-alt)]/70 cursor-pointer"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            {isOpen ? (
                              <ChevronDown className="w-4 h-4 shrink-0 text-[var(--sa-muted)]" />
                            ) : (
                              <ChevronRight className="w-4 h-4 shrink-0 text-[var(--sa-muted)]" />
                            )}
                            <span
                              className={`px-1.5 py-0.5 text-[10px] font-mono font-bold rounded-[2px] border shrink-0 ${
                                log.action === 'DELETE' || log.action === 'CANCEL'
                                  ? 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border-red-200 dark:border-red-800'
                                  : log.action === 'ALTER'
                                    ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                                    : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                              }`}
                            >
                              {log.action} · v{log.revision}
                            </span>
                            <div className="min-w-0">
                              <div className="text-[12.5px] font-semibold truncate">
                                {log.summary}
                              </div>
                              <div className="text-[11px] text-[var(--sa-muted)] font-mono truncate">
                                {new Date(log.timestampIso).toLocaleString('en-IN')} · By {log.userName}
                                {log.partyName ? ` · ${log.partyName}` : ''}
                              </div>
                            </div>
                          </div>
                          <span className="font-mono text-[11px] text-[var(--sa-muted)] shrink-0">
                            {log.diffs.length} field{log.diffs.length === 1 ? '' : 's'}
                          </span>
                        </button>

                        {isOpen && (
                          <div className="px-4 pb-3 pt-1 bg-[var(--sa-surface-alt)]/40 border-t border-[var(--sa-border)]">
                            <table className="w-full text-[12px] border-collapse">
                              <thead>
                                <tr className="text-[10.5px] uppercase text-[var(--sa-muted)] border-b border-[var(--sa-border)]">
                                  <th className="py-1.5 pr-3 text-left w-40">Field</th>
                                  <th className="py-1.5 px-3 text-left bg-red-50/50 dark:bg-red-950/20">
                                    Before
                                  </th>
                                  <th className="py-1.5 pl-3 text-left bg-emerald-50/50 dark:bg-emerald-950/20">
                                    After
                                  </th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-[var(--sa-border)]">
                                {log.diffs.map((d, i) => (
                                  <tr key={i}>
                                    <td className="py-1.5 pr-3 font-semibold text-[var(--sa-text)] align-top">
                                      {d.field}
                                    </td>
                                    <td className="py-1.5 px-3 font-mono text-red-700 dark:text-red-300 bg-red-50/30 dark:bg-red-950/10 align-top break-words">
                                      {d.before}
                                    </td>
                                    <td className="py-1.5 pl-3 font-mono text-emerald-700 dark:text-emerald-300 bg-emerald-50/30 dark:bg-emerald-950/10 align-top break-words">
                                      {d.after}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        )}

        {tab === 'msme_overdue' && (
          <div className="space-y-3.5">
            {/* Summary KPIs */}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2.5">
              <div className="sa-card p-3 border-l-[3px] border-l-red-600">
                <div className="text-[11px] uppercase tracking-wider text-[var(--sa-muted)] font-semibold">
                  MSME 43B(h) Disallowed
                </div>
                <div className="text-[18px] font-mono font-bold text-red-700 dark:text-red-300 mt-0.5">
                  {fmt(msmeAtRiskPaise)}
                </div>
              </div>
              <div className="sa-card p-3 border-l-[3px] border-l-amber-600">
                <div className="text-[11px] uppercase tracking-wider text-[var(--sa-muted)] font-semibold">
                  MSME Due in 7 Days
                </div>
                <div className="text-[18px] font-mono font-bold text-amber-700 dark:text-amber-300 mt-0.5">
                  {msmeDueSoonCount} bill(s)
                </div>
              </div>
              <div className="sa-card p-3 border-l-[3px] border-l-sky-600">
                <div className="text-[11px] uppercase tracking-wider text-[var(--sa-muted)] font-semibold">
                  Overdue Receivables (&gt;30d)
                </div>
                <div className="text-[18px] font-mono font-bold text-[var(--sa-navy)] dark:text-[var(--sa-primary)] mt-0.5">
                  {fmt(overdueRecPaise)}
                </div>
              </div>
              <div className="sa-card p-3 border-l-[3px] border-l-[var(--sa-navy)]">
                <div className="text-[11px] uppercase tracking-wider text-[var(--sa-muted)] font-semibold">
                  Overdue Payables (&gt;30d)
                </div>
                <div className="text-[18px] font-mono font-bold text-[var(--sa-text)] mt-0.5">
                  {fmt(overduePayPaise)}
                </div>
              </div>
            </div>

            {/* Filters */}
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { id: 'all', label: 'All Bills' },
                { id: 'msme', label: 'MSME 43B(h) Only' },
                { id: 'overdue_rec', label: 'Overdue Receivables (>30d)' },
                { id: 'overdue_pay', label: 'Overdue Payables (>30d)' },
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setMsmeFilter(f.id as typeof msmeFilter)}
                  className={`px-2.5 py-1 text-[12px] font-semibold rounded-[2px] border cursor-pointer ${
                    msmeFilter === f.id
                      ? 'bg-[var(--sa-navy)] text-white border-[var(--sa-navy)]'
                      : 'bg-[var(--sa-surface)] border-[var(--sa-border-strong)] text-[var(--sa-text)]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {/* MSME Supplier Tagging Panel */}
            <section className="sa-card overflow-hidden">
              <div className="sa-section-head">
                <span className="inline-flex items-center gap-1.5">
                  <ShieldAlert className="w-3.5 h-3.5 text-[var(--sa-accent-text)]" />
                  Mark MSME Suppliers (Sec 43B(h): 45 days w/ agreement · 15 days w/o)
                </span>
              </div>
              {creditorLedgers.length === 0 ? (
                <div className="p-4 text-[12px] text-[var(--sa-muted)]">
                  No Sundry Creditor ledgers created yet.
                </div>
              ) : (
                <div className="p-3 flex flex-wrap gap-2">
                  {creditorLedgers.map((sup) => {
                    const cfg = msmeConfigs[sup.id];
                    const isTagged = Boolean(cfg?.isMsme);
                    const isEditing = editingSupplierId === sup.id;
                    return (
                      <div key={sup.id} className="inline-flex flex-col">
                        <button
                          type="button"
                          onClick={() => setEditingSupplierId(isEditing ? null : sup.id)}
                          className={`px-2.5 py-1 rounded-[2px] border text-[11.5px] font-semibold cursor-pointer inline-flex items-center gap-1.5 ${
                            isTagged
                              ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-400 text-amber-900 dark:text-amber-200'
                              : 'bg-[var(--sa-surface-alt)] border-[var(--sa-border-strong)] text-[var(--sa-text)]'
                          }`}
                        >
                          <span>{sup.name}</span>
                          {isTagged && (
                            <span className="font-mono text-[10px]">
                              MSME · {getMsmeStatutoryLimitDays(cfg)}d
                            </span>
                          )}
                        </button>
                        {isEditing && (
                          <div className="mt-1.5 p-2.5 rounded-[3px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] shadow-md space-y-2 text-[11.5px] w-64 z-10">
                            <label className="flex items-center gap-2 font-semibold cursor-pointer">
                              <input
                                type="checkbox"
                                checked={isTagged}
                                onChange={(e) =>
                                  updateSupplierConfig(sup.id, { isMsme: e.target.checked })
                                }
                              />
                              MSME Micro / Small Enterprise
                            </label>
                            {isTagged && (
                              <>
                                <input
                                  placeholder="Udyam Reg. No (optional)"
                                  value={cfg?.udyamNo || ''}
                                  onChange={(e) =>
                                    updateSupplierConfig(sup.id, { udyamNo: e.target.value })
                                  }
                                  className="sa-input w-full text-[11.5px] py-1"
                                />
                                <label className="flex items-center gap-2 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={cfg?.hasWrittenAgreement ?? true}
                                    onChange={(e) =>
                                      updateSupplierConfig(sup.id, {
                                        hasWrittenAgreement: e.target.checked,
                                        agreedDays: e.target.checked ? cfg?.agreedDays || 45 : 15,
                                      })
                                    }
                                  />
                                  Written credit agreement (max 45d)
                                </label>
                                {(cfg?.hasWrittenAgreement ?? true) && (
                                  <div className="flex items-center justify-between gap-2">
                                    <span>Agreed days:</span>
                                    <input
                                      type="number"
                                      min={1}
                                      max={45}
                                      value={cfg?.agreedDays ?? 45}
                                      onChange={(e) =>
                                        updateSupplierConfig(sup.id, {
                                          agreedDays: Math.min(45, Math.max(1, Number(e.target.value) || 45)),
                                        })
                                      }
                                      className="sa-input w-20 text-right font-mono py-0.5"
                                    />
                                  </div>
                                )}
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Bills Table */}
            <section className="sa-card overflow-hidden">
              {filteredOverdue.length === 0 ? (
                <div className="p-8 text-center text-[13px] text-[var(--sa-muted)]">
                  No matching pending bills found.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-[12.5px] border-collapse">
                    <thead className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border)] text-[11px] uppercase text-[var(--sa-muted)]">
                      <tr>
                        <th className="px-3 py-2 text-left">Type</th>
                        <th className="px-3 py-2 text-left">Party / Bill Ref</th>
                        <th className="px-3 py-2 text-left">Date</th>
                        <th className="px-3 py-2 text-center">Age</th>
                        <th className="px-3 py-2 text-left">43B(h) Status</th>
                        <th className="px-3 py-2 text-right">Pending</th>
                        <th className="px-3 py-2 text-right">Remind</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--sa-border)]">
                      {filteredOverdue.map((r, i) => {
                        const party = ledgerById.get(r.partyLedgerId);
                        const phone = (party?.mobile || '').replace(/\D/g, '');
                        return (
                          <tr key={`${r.kind}_${r.partyLedgerId}_${r.billRef}_${i}`} className="hover:bg-[var(--sa-surface-alt)]/60">
                            <td className="px-3 py-2">
                              <span
                                className={`inline-block px-1.5 py-0.5 text-[10.5px] font-mono font-semibold rounded-[2px] border ${
                                  r.kind === 'receivable'
                                    ? 'bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                                    : 'bg-sky-50 dark:bg-sky-950/30 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800'
                                }`}
                              >
                                {r.kind === 'receivable' ? 'REC' : 'PAY'}
                              </span>
                            </td>
                            <td className="px-3 py-2">
                              <div className="font-semibold">{r.partyName}</div>
                              <div className="text-[11px] font-mono text-[var(--sa-muted)]">
                                {r.billRef}
                                {r.udyamNo ? ` · Udyam: ${r.udyamNo}` : ''}
                              </div>
                            </td>
                            <td className="px-3 py-2 font-mono text-[12px] whitespace-nowrap">
                              {r.voucherNo === 'Opening' ? 'Opening' : formatDateDisplay(r.date)}
                            </td>
                            <td className="px-3 py-2 text-center font-mono font-bold">
                              {r.ageDays}d
                            </td>
                            <td className="px-3 py-2">
                              {r.msmeStatus === 'disallowed' ? (
                                <span className="inline-block px-1.5 py-0.5 text-[10.5px] font-bold rounded-[2px] bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800">
                                  Overdue (&gt;{r.msmeLimitDays}d MSME)
                                </span>
                              ) : r.msmeStatus === 'due_soon' ? (
                                <span className="inline-block px-1.5 py-0.5 text-[10.5px] font-bold rounded-[2px] bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                                  Due in {Math.max(0, r.msmeLimitDays - r.ageDays)}d
                                </span>
                              ) : r.msmeStatus === 'ok' ? (
                                <span className="inline-block px-1.5 py-0.5 text-[10.5px] font-semibold rounded-[2px] bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                                  Within {r.msmeLimitDays}d
                                </span>
                              ) : r.ageDays > 30 ? (
                                <span className="text-[11px] text-amber-700 dark:text-amber-300 font-medium">
                                  Overdue &gt;30d
                                </span>
                              ) : (
                                <span className="text-[11px] text-[var(--sa-muted)]">Regular</span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-right font-mono font-bold">
                              {fmt(r.pendingPaise)}
                            </td>
                            <td className="px-3 py-2 text-right">
                              {r.kind === 'receivable' && phone ? (
                                <a
                                  href={buildWhatsAppUrl(
                                    phone,
                                    `Dear ${r.partyName}, friendly reminder: Bill ${r.billRef} for ${fmt(r.pendingPaise)} (${r.ageDays} days) is pending with ${company.name}. Please arrange payment.`
                                  )}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="sa-btn py-0.5 px-2 inline-flex items-center gap-1 text-[11px]"
                                >
                                  <MessageCircle className="w-3 h-3" />
                                  WA
                                </a>
                              ) : (
                                <span className="text-[11px] text-[var(--sa-muted)]">—</span>
                              )}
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
