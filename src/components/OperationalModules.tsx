import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Landmark,
  Upload,
  Download,
  Printer,
  CheckCircle2,
  DatabaseBackup,
  ShieldCheck,
  Users,
  Plus,
  FileText,
} from 'lucide-react';
import type {
  Company,
  CompanyDataset,
  PayrollRecord,
  ScreenId,
  Voucher,
} from '../types/accounting';
import type { NavOptions } from '../types/workspace';
import { isGroupDescendant } from '../utils/constants';
import {
  exportJsonFile,
  exportRowsToExcel,
  parseSpreadsheetFile,
  triggerPrint,
} from '../utils/exportUtils';
import { matchesCharKey, moveFocusNextOnEnter } from '../utils/keyboard';
import { formatDateDisplay, formatMoney, makeSafeId, toMinor, todayIso } from '../utils/money';
import { matchBankStatementRows, type ParsedBankStmtRow } from '../utils/bankDocs';
import { SortableTh } from './DesktopControls';
import { SmartConfirmDialog } from './SmartDialogs';

export function BankReconciliationScreen({
  isActive = true,
  company,
  dataset,
  onSaveVoucherDate,
  onBack,
}: {
  isActive?: boolean;
  company: Company;
  dataset: CompanyDataset;
  onSaveVoucherDate: (v: Voucher, bankDate: string) => Promise<void>;
  onBack: () => void;
}) {
  const banks = dataset.ledgers.filter((l) => isGroupDescendant(l.underGroupId, 'grp_bank', dataset.groups));
  const [bankId, setBankId] = useState(banks[0]?.id || '');
  const [stmtMsg, setStmtMsg] = useState('');
  const [stmtPreview, setStmtPreview] = useState<ParsedBankStmtRow[] | null>(null);
  const [applyingMatches, setApplyingMatches] = useState(false);
  const [sortKey, setSortKey] = useState<string>('date');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const handleSort = (key: string) => {
    if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(key);
      setSortDir(key === 'date' || key === 'debit' || key === 'credit' ? 'desc' : 'asc');
    }
  };

  useEffect(() => {
    if (!isActive) return;
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onBack();
      } else if ((e.ctrlKey || e.metaKey) && matchesCharKey(e, 'p')) {
        e.preventDefault();
        e.stopPropagation();
        triggerPrint();
      }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [isActive, onBack]);

  const rows = useMemo(() => {
    if (!bankId) return [];
    const out: { voucher: Voucher; drCr: 'Dr' | 'Cr'; amount: number; chequeNo?: string }[] = [];
    for (const v of dataset.vouchers) {
      if (v.isCancelled) continue;
      for (const e of v.entries) {
        if (e.ledgerId === bankId) {
          out.push({ voucher: v, drCr: e.drCr, amount: e.amountPaise, chequeNo: e.chequeNo || e.billRefName });
        }
      }
    }
    const mult = sortDir === 'asc' ? 1 : -1;
    return [...out].sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'date') cmp = a.voucher.date.localeCompare(b.voucher.date);
      else if (sortKey === 'particulars') {
        cmp = (a.voucher.partyLedgerName || a.voucher.voucherType).localeCompare(
          b.voucher.partyLedgerName || b.voucher.voucherType
        );
      } else if (sortKey === 'voucherNo') {
        cmp = a.voucher.voucherNo.localeCompare(b.voucher.voucherNo, undefined, { numeric: true });
      } else if (sortKey === 'debit') {
        cmp = (a.drCr === 'Dr' ? a.amount : 0) - (b.drCr === 'Dr' ? b.amount : 0);
      } else if (sortKey === 'credit') {
        cmp = (a.drCr === 'Cr' ? a.amount : 0) - (b.drCr === 'Cr' ? b.amount : 0);
      }
      return cmp * mult;
    });
  }, [bankId, dataset.vouchers, sortDir, sortKey]);

  const activeBank = banks.find((b) => b.id === bankId);
  const bookOb = activeBank
    ? activeBank.openingBalanceType === 'Dr'
      ? activeBank.openingBalancePaise
      : -activeBank.openingBalancePaise
    : 0;
  const balanceAsPerBooks = bookOb + rows.reduce((s, r) => s + (r.drCr === 'Dr' ? r.amount : -r.amount), 0);
  const unreconciledDr = rows
    .filter((r) => !r.voucher.reconciledBankDate && r.drCr === 'Dr')
    .reduce((s, r) => s + r.amount, 0);
  const unreconciledCr = rows
    .filter((r) => !r.voucher.reconciledBankDate && r.drCr === 'Cr')
    .reduce((s, r) => s + r.amount, 0);
  const balanceAsPerBank = balanceAsPerBooks - unreconciledDr + unreconciledCr;

  useEffect(() => {
    if (!isActive) return;
    const onExport = () => {
      exportRowsToExcel(
        rows.map((r) => ({
          VoucherDate: r.voucher.date,
          Particulars: r.voucher.partyLedgerName || r.voucher.voucherType,
          VoucherNo: r.voucher.voucherNo,
          ChequeRef: r.chequeNo || '',
          DebitDeposit: r.drCr === 'Dr' ? r.amount / 100 : 0,
          CreditWithdrawal: r.drCr === 'Cr' ? r.amount / 100 : 0,
          BankDate: r.voucher.reconciledBankDate || '',
        })),
        'BankReconciliation',
        `${activeBank?.name || 'Bank'}_Reconciliation`
      );
    };
    window.addEventListener('sa-export-request', onExport);
    window.addEventListener('ca-export-request', onExport);
    return () => {
      window.removeEventListener('sa-export-request', onExport);
      window.removeEventListener('ca-export-request', onExport);
    };
  }, [activeBank?.name, isActive, rows]);

  const handleImportStatement = async (file: File) => {
    try {
      const parsed = await parseSpreadsheetFile(file);
      const matchedRows = matchBankStatementRows(parsed as Record<string, unknown>[], rows);
      setStmtPreview(matchedRows);
      const autoCount = matchedRows.filter((m) => m.selected).length;
      setStmtMsg(
        `Parsed ${matchedRows.length} bank statement row(s) — ${autoCount} ready to auto-match. Review below and click Apply Matches.`
      );
    } catch (err) {
      setStmtPreview(null);
      setStmtMsg(err instanceof Error ? `Failed to parse bank statement: ${err.message}` : 'Failed to parse bank statement file.');
    }
  };

  const handleLoadSampleStatement = () => {
    const sampleRows = rows
      .filter((r) => !r.voucher.reconciledBankDate)
      .slice(0, 5)
      .map((r) => ({
        Date: r.voucher.date,
        Description: r.voucher.partyLedgerName || r.voucher.voucherType,
        'Chq / Ref No': r.chequeNo || r.voucher.voucherNo,
        Debit: r.drCr === 'Cr' ? (r.amount / 100).toFixed(2) : '',
        Credit: r.drCr === 'Dr' ? (r.amount / 100).toFixed(2) : '',
      }));
    sampleRows.push({
      Date: todayIso(),
      Description: 'BANK CHARGES / SMS ALERT',
      'Chq / Ref No': 'CHG-9012',
      Debit: '118.00',
      Credit: '',
    });
    const matchedRows = matchBankStatementRows(sampleRows, rows);
    setStmtPreview(matchedRows);
    setStmtMsg(
      `Loaded sample bank statement (${matchedRows.length} rows) for testing — ${matchedRows.filter((m) => m.selected).length} matched with your books.`
    );
  };

  const handleApplyMatchedRows = async () => {
    if (!stmtPreview) return;
    const toApply = stmtPreview.filter((s) => s.selected && s.matchedVoucherId);
    if (toApply.length === 0) return;
    setApplyingMatches(true);
    try {
      let applied = 0;
      for (const s of toApply) {
        const book = rows.find((r) => r.voucher.id === s.matchedVoucherId);
        if (!book) continue;
        await onSaveVoucherDate(book.voucher, s.date);
        applied++;
      }
      setStmtMsg(`Successfully reconciled ${applied} transaction(s) from bank statement.`);
      setStmtPreview(null);
    } catch (err) {
      setStmtMsg(err instanceof Error ? `Failed to apply matches: ${err.message}` : 'Failed to apply bank matches.');
    } finally {
      setApplyingMatches(false);
    }
  };

  const handleExportUnmatched = () => {
    if (!stmtPreview) return;
    const unmatched = stmtPreview.filter((s) => s.matchReason === 'Unmatched');
    exportRowsToExcel(
      unmatched.map((u) => ({
        Date: u.date,
        Description: u.description,
        RefNo: u.refNo,
        Debit: u.debitPaise / 100,
        Credit: u.creditPaise / 100,
        Status: 'Unmatched in Books',
      })),
      'UnmatchedBankStmt',
      `${activeBank?.name || 'Bank'}_Unmatched_Statement`
    );
  };

  return (
    <div className="h-full flex flex-col bg-[var(--sa-bg)] text-[var(--sa-text)] overflow-hidden">
      <div className="bg-[var(--sa-surface)] border-b border-[var(--sa-border)] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 shrink-0 no-print">
        <div className="flex items-center gap-2.5">
          <Landmark className="w-5 h-5 text-[var(--sa-accent-text)]" />
          <div>
            <h1 className="font-display text-[17px] font-bold">Bank Reconciliation</h1>
            <div className="text-[12.5px] text-[var(--sa-muted)]">{company.name}</div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            className="sa-input w-72 font-medium"
            value={bankId}
            onChange={(e) => setBankId(e.target.value)}
          >
            {banks.length === 0 && <option value="">No Bank Accounts found</option>}
            {banks.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
          <label className="sa-btn cursor-pointer">
            <Upload className="w-4 h-4" />
            <span>Import Statement</span>
            <input
              type="file"
              accept=".csv,.xlsx,.xls"
              className="hidden"
              onChange={(e) => e.target.files?.[0] && void handleImportStatement(e.target.files[0])}
            />
          </label>
          <button type="button" onClick={handleLoadSampleStatement} className="sa-btn">
            <span>Sample Stmt</span>
          </button>
          <button type="button" onClick={triggerPrint} className="sa-btn">
            <Printer className="w-4 h-4" />
            <span>Print</span>
          </button>
        </div>
      </div>

      {stmtMsg && (
        <div className="mx-4 mt-3 rounded-[3px] border border-[var(--sa-accent)] bg-[var(--sa-accent-soft)] px-4 py-2 text-sm font-medium text-[var(--sa-accent-text)] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{stmtMsg}</span>
          </div>
          {stmtPreview && (
            <button
              type="button"
              onClick={() => setStmtPreview(null)}
              className="text-xs underline cursor-pointer"
            >
              Dismiss Preview
            </button>
          )}
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {stmtPreview && (
          <div className="sa-card overflow-hidden border border-[var(--sa-accent)] no-print">
            <div className="px-3.5 py-2 bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] flex flex-wrap items-center justify-between gap-2">
              <div className="text-[13px] font-bold">
                Auto-BRS Match Preview ({stmtPreview.filter((s) => s.selected).length} selected / {stmtPreview.length} rows)
              </div>
              <div className="flex items-center gap-2">
                {stmtPreview.some((s) => s.matchReason === 'Unmatched') && (
                  <button type="button" onClick={handleExportUnmatched} className="sa-btn text-[12px] py-1">
                    <Download className="w-3.5 h-3.5" />
                    <span>Export Unmatched</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={applyingMatches || !stmtPreview.some((s) => s.selected)}
                  onClick={() => void handleApplyMatchedRows()}
                  className="sa-btn-primary text-[12px] py-1"
                >
                  {applyingMatches
                    ? 'Applying...'
                    : `Apply ${stmtPreview.filter((s) => s.selected).length} Matches`}
                </button>
              </div>
            </div>
            <div className="max-h-64 overflow-y-auto">
              <table className="w-full text-[12px] border-collapse">
                <thead className="sticky top-0 bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border)] text-[10.5px] uppercase text-[var(--sa-muted)]">
                  <tr>
                    <th className="px-2.5 py-1.5 text-center w-10">Pick</th>
                    <th className="px-2.5 py-1.5 text-left">Bank Date</th>
                    <th className="px-2.5 py-1.5 text-left">Description / Ref</th>
                    <th className="px-2.5 py-1.5 text-right">Debit</th>
                    <th className="px-2.5 py-1.5 text-right">Credit</th>
                    <th className="px-2.5 py-1.5 text-left">Book Match</th>
                    <th className="px-2.5 py-1.5 text-center">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--sa-border)]">
                  {stmtPreview.map((s) => (
                    <tr key={s.idx} className="hover:bg-[var(--sa-surface-hover)]">
                      <td className="px-2.5 py-1.5 text-center">
                        <input
                          type="checkbox"
                          disabled={!s.matchedVoucherId}
                          checked={s.selected}
                          onChange={(e) =>
                            setStmtPreview((prev) =>
                              prev
                                ? prev.map((r) => (r.idx === s.idx ? { ...r, selected: e.target.checked } : r))
                                : null
                            )
                          }
                        />
                      </td>
                      <td className="px-2.5 py-1.5 font-mono whitespace-nowrap">
                        {formatDateDisplay(s.date, company.dateFormat)}
                      </td>
                      <td className="px-2.5 py-1.5">
                        <div className="font-medium truncate max-w-[220px]">{s.description || '—'}</div>
                        {s.refNo && <div className="font-mono text-[10.5px] text-[var(--sa-muted)]">{s.refNo}</div>}
                      </td>
                      <td className="px-2.5 py-1.5 text-right font-mono text-[var(--sa-danger)]">
                        {s.debitPaise > 0 ? formatMoney(s.debitPaise, { symbol: company.currencySymbol, showZero: true }) : ''}
                      </td>
                      <td className="px-2.5 py-1.5 text-right font-mono text-[var(--sa-accent-text)]">
                        {s.creditPaise > 0 ? formatMoney(s.creditPaise, { symbol: company.currencySymbol, showZero: true }) : ''}
                      </td>
                      <td className="px-2.5 py-1.5">
                        {s.matchedVoucherNo ? (
                          <div>
                            <span className="font-mono font-bold">#{s.matchedVoucherNo}</span>{' '}
                            <span className="text-[var(--sa-muted)]">{s.matchedParty}</span>
                          </div>
                        ) : (
                          <span className="text-[var(--sa-muted)]">—</span>
                        )}
                      </td>
                      <td className="px-2.5 py-1.5 text-center">
                        <span
                          className={`inline-block px-1.5 py-0.5 rounded-[2px] border text-[10px] font-bold ${
                            s.matchReason === 'Ref + Amount' || s.matchReason === 'Amount + Date'
                              ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                              : s.matchReason === 'Unmatched'
                                ? 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border-red-200 dark:border-red-800'
                                : 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                          }`}
                        >
                          {s.matchReason}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
        <div className="sa-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[14px]">
              <thead>
                <tr className="border-b-2 border-[var(--sa-border-strong)] bg-[var(--sa-surface-alt)] text-[var(--sa-text-secondary)]">
                  <SortableTh label="Voucher Date" sortKey="date" activeSortKey={sortKey} sortDir={sortDir} onSort={handleSort} />
                  <SortableTh label="Particulars" sortKey="particulars" activeSortKey={sortKey} sortDir={sortDir} onSort={handleSort} />
                  <SortableTh label="Number" sortKey="voucherNo" activeSortKey={sortKey} sortDir={sortDir} onSort={handleSort} />
                  <th className="px-3 py-2 text-left font-bold">Cheque / Ref</th>
                  <SortableTh label="Debit (Deposit)" sortKey="debit" activeSortKey={sortKey} sortDir={sortDir} onSort={handleSort} align="right" />
                  <SortableTh label="Credit (Withdrawal)" sortKey="credit" activeSortKey={sortKey} sortDir={sortDir} onSort={handleSort} align="right" />
                  <th className="px-3 py-2 text-center font-bold w-44">Bank Clearing Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--sa-border)]">
                {rows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-[var(--sa-muted)]">
                      No bank transactions found for this account.
                    </td>
                  </tr>
                ) : (
                  rows.map((r, i) => (
                    <tr
                      key={`${r.voucher.id}_${i}`}
                      className={
                        r.voucher.reconciledBankDate
                          ? 'bg-[var(--sa-accent-soft)]'
                          : 'hover:bg-[var(--sa-surface-hover)]'
                      }
                    >
                      <td className="px-3 py-2 font-mono text-[var(--sa-muted)] whitespace-nowrap">
                        {formatDateDisplay(r.voucher.date, company.dateFormat)}
                      </td>
                      <td className="px-3 py-2 font-semibold">{r.voucher.partyLedgerName || r.voucher.voucherType}</td>
                      <td className="px-3 py-2 font-mono whitespace-nowrap">{r.voucher.voucherNo}</td>
                      <td className="px-3 py-2 font-mono text-[var(--sa-muted)]">{r.chequeNo || '—'}</td>
                      <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums text-[var(--sa-accent-text)]">
                        {r.drCr === 'Dr' ? formatMoney(r.amount, { showZero: true }) : ''}
                      </td>
                      <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums text-[var(--sa-danger)]">
                        {r.drCr === 'Cr' ? formatMoney(r.amount, { showZero: true }) : ''}
                      </td>
                      <td className="px-3 py-1.5 text-center">
                        <input
                          type="date"
                          className="sa-input font-mono"
                          value={r.voucher.reconciledBankDate || ''}
                          onChange={(e) => {
                            const nextDate = e.target.value;
                            void onSaveVoucherDate(r.voucher, nextDate).catch((err) => {
                              setStmtMsg(err instanceof Error ? `Failed to update bank date: ${err.message}` : 'Failed to update bank clearing date.');
                            });
                          }}
                        />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="max-w-md ml-auto sa-card overflow-hidden">
          <div className="sa-section-head">
            <span>Reconciliation Summary</span>
          </div>
          <div className="p-4 text-[14px] space-y-2 font-mono tabular-nums">
            <div className="flex justify-between">
              <span className="font-sans text-[var(--sa-muted)]">Balance as per Company Books</span>
              <span className="font-semibold">
                {formatMoney(balanceAsPerBooks, { symbol: company.currencySymbol, showZero: true })}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="font-sans text-[var(--sa-muted)]">Amounts not reflected (Dr)</span>
              <span>{formatMoney(unreconciledDr, { symbol: company.currencySymbol, showZero: true })}</span>
            </div>
            <div className="flex justify-between">
              <span className="font-sans text-[var(--sa-muted)]">Amounts not reflected (Cr)</span>
              <span>{formatMoney(unreconciledCr, { symbol: company.currencySymbol, showZero: true })}</span>
            </div>
            <div className="flex justify-between border-t border-[var(--sa-border)] pt-2 text-[15px] font-bold text-[var(--sa-accent-text)]">
              <span className="font-sans text-[var(--sa-text)]">Balance as per Bank</span>
              <span>{formatMoney(balanceAsPerBank, { symbol: company.currencySymbol, showZero: true })}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function PayrollEntryScreen({
  isActive = true,
  company,
  dataset,
  onSavePayroll,
  onNavigate,
  onBack,
}: {
  isActive?: boolean;
  company: Company;
  dataset: CompanyDataset;
  onSavePayroll: (rec: Omit<PayrollRecord, 'companyId' | 'createdBy' | 'createdAt' | 'updatedAt'>) => Promise<void>;
  onNavigate?: (screen: ScreenId, opts?: NavOptions) => void;
  onBack: () => void;
}) {
  const [empId, setEmpId] = useState(dataset.employees[0]?.id || '');
  const [month, setMonth] = useState(todayIso().slice(0, 7));
  const [totalDays, setTotalDays] = useState('30');
  const [daysPresent, setDaysPresent] = useState('30');
  const [overtimeHours, setOvertimeHours] = useState('0');
  const [otherDed, setOtherDed] = useState('0');
  const [notice, setNotice] = useState('');
  const [slip, setSlip] = useState<PayrollRecord | null>(null);
  const formRef = useRef<HTMLDivElement>(null);

  const selectedEmpId =
    empId && dataset.employees.some((e) => e.id === empId)
      ? empId
      : dataset.employees[0]?.id || '';
  const emp = dataset.employees.find((e) => e.id === selectedEmpId);

  const calc = useMemo(() => {
    if (!emp) return null;
    const td = Math.max(1, Number(totalDays) || 30);
    const dp = Math.min(td, Math.max(0, Number(daysPresent) || 0));
    const ratio = dp / td;
    const basic = Math.round(emp.basicSalaryPaise * ratio);
    const hra = Math.round(emp.hraPaise * ratio);
    const allowances = Math.round(emp.allowancesPaise * ratio);
    const otRatePerHr = Math.round((emp.basicSalaryPaise / td / 8) * 1.5);
    const overtime = Math.round(otRatePerHr * (Number(overtimeHours) || 0));
    const gross = basic + hra + allowances + overtime;
    const pf = Math.round((basic * (emp.pfRate || 12)) / 100);
    const esi = gross <= 2100000 ? Math.round((gross * (emp.esiRate || 0.75)) / 100) : 0;
    const pt = emp.ptPaise || 20000;
    const tds = emp.tdsPaise || 0;
    const other = toMinor(otherDed);
    const net = gross - pf - esi - pt - tds - other;
    return { td, dp, basic, hra, allowances, overtime, gross, pf, esi, pt, tds, other, net };
  }, [emp, totalDays, daysPresent, overtimeHours, otherDed]);

  const handleSave = useCallback(async () => {
    if (!emp || !calc) return;
    const prefix = `PRL-${month.replace('-', '')}-`;
    const usedNos = new Set(dataset.payrollRecords.map((r) => r.voucherNo));
    let seq = dataset.payrollRecords.length + 1;
    let voucherNo = `${prefix}${String(seq).padStart(3, '0')}`;
    while (usedNos.has(voucherNo)) {
      seq += 1;
      voucherNo = `${prefix}${String(seq).padStart(3, '0')}`;
    }
    const rec: Omit<PayrollRecord, 'companyId' | 'createdBy' | 'createdAt' | 'updatedAt'> = {
      id: makeSafeId('prl'),
      employeeId: emp.id,
      employeeName: emp.name,
      month,
      voucherNo,
      date: todayIso(),
      daysPresent: calc.dp,
      totalDays: calc.td,
      overtimeHours: Number(overtimeHours) || 0,
      basicPaise: calc.basic,
      hraPaise: calc.hra,
      allowancesPaise: calc.allowances,
      overtimePaise: calc.overtime,
      grossPaise: calc.gross,
      pfPaise: calc.pf,
      esiPaise: calc.esi,
      ptPaise: calc.pt,
      tdsPaise: calc.tds,
      otherDeductionPaise: calc.other,
      netPayPaise: calc.net,
    };
    try {
      await onSavePayroll(rec);
      setNotice(`Posted Payroll Voucher ${rec.voucherNo} for ${emp.name}.`);
      setSlip({ ...rec, companyId: company.id, createdBy: '' });
    } catch (err) {
      setNotice(err instanceof Error ? `Failed to post payroll: ${err.message}` : 'Failed to post payroll voucher.');
    }
  }, [calc, company.id, dataset.payrollRecords, emp, month, onSavePayroll, overtimeHours]);

  useEffect(() => {
    if (!isActive) return;
    const onSaveAct = () => void handleSave();
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (matchesCharKey(e, 's') || matchesCharKey(e, 'a'))) {
        e.preventDefault();
        e.stopPropagation();
        void handleSave();
      } else if ((e.ctrlKey || e.metaKey) && matchesCharKey(e, 'p')) {
        e.preventDefault();
        e.stopPropagation();
        triggerPrint();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onBack();
      } else if (e.key === 'Enter' && formRef.current?.contains(e.target as Node)) {
        moveFocusNextOnEnter(e, formRef.current);
      }
    };
    window.addEventListener('sa-save-active', onSaveAct);
    window.addEventListener('keydown', h, true);
    return () => {
      window.removeEventListener('sa-save-active', onSaveAct);
      window.removeEventListener('keydown', h, true);
    };
  }, [handleSave, isActive, onBack]);

  const recentPayrolls = useMemo(
    () => [...dataset.payrollRecords].sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.voucherNo.localeCompare(a.voucherNo)),
    [dataset.payrollRecords]
  );

  return (
    <div className="h-full flex flex-col bg-[var(--sa-bg)] text-[var(--sa-text)] overflow-hidden">
      <div className="bg-[var(--sa-surface)] border-b border-[var(--sa-border)] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 shrink-0 no-print">
        <div className="flex items-center gap-2.5">
          <Users className="w-5 h-5 text-[var(--sa-accent-text)]" />
          <div>
            <h1 className="font-display text-[17px] font-bold">Payroll Processing &amp; Payslips</h1>
            <div className="text-[12.5px] text-[var(--sa-muted)]">
              {company.name} · {dataset.employees.length} employee(s) · {dataset.payrollRecords.length} payslip(s)
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {onNavigate && (
            <>
              <button
                type="button"
                onClick={() => onNavigate('masters_create', { masterTab: 'employees', masterAutoNew: true })}
                className="sa-btn"
              >
                <Plus className="w-3.5 h-3.5 text-[var(--sa-accent-text)]" />
                <span>Add Employee</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('masters_create', { masterTab: 'employees' })}
                className="sa-btn"
              >
                <Users className="w-3.5 h-3.5" />
                <span>Employees</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('masters_create', { masterTab: 'payHeads' })}
                className="sa-btn"
              >
                <span>Pay Heads</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('report_payroll')}
                className="sa-btn"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Salary Register</span>
              </button>
            </>
          )}
          <button type="button" onClick={triggerPrint} className="sa-btn-primary">
            <Printer className="w-3.5 h-3.5" />
            <span>Print Payslip</span>
          </button>
        </div>
      </div>

      {notice && (
        <div className="mx-4 mt-3 rounded-[3px] border border-[var(--sa-accent)] bg-[var(--sa-accent-soft)] px-4 py-2 text-sm font-medium text-[var(--sa-accent-text)] no-print">
          {notice}
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div ref={formRef} className="sa-classic-sheet max-w-full overflow-hidden text-[13.5px] no-print h-fit">
          <div className="sa-classic-titlebar">
            <div>
              <h2 className="sa-classic-title text-[14px]">Process Monthly Salary</h2>
              <p className="sa-classic-subtitle">Auto-posts Journal voucher on save</p>
            </div>
          </div>
          <div className="p-5 space-y-4">
            {dataset.employees.length === 0 ? (
              <div className="py-5 space-y-4">
                <div className="text-center space-y-1">
                  <div className="font-semibold text-[15px] text-[var(--sa-text)]">
                    No Employees Added Yet
                  </div>
                  <div className="text-[13.5px] text-[var(--sa-muted)]">
                    Follow these 3 quick steps to run monthly payroll:
                  </div>
                </div>
                <div className="divide-y divide-[var(--sa-border)] border border-[var(--sa-border)] rounded-[2px] text-[13.5px]">
                  <div className="p-2.5 flex items-center justify-between gap-2 bg-[var(--sa-surface-alt)]">
                    <span><strong>1. Add Employee:</strong> Enter name, code, Basic, HRA, Allowances &amp; PF/ESI/PT/TDS</span>
                  </div>
                  <div className="p-2.5">
                    <strong>2. Enter Attendance:</strong> Pick Salary Month, Present Days &amp; Overtime Hours
                  </div>
                  <div className="p-2.5">
                    <strong>3. Post Salary:</strong> Saves payslip, updates Salary Register &amp; posts accounting entry
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  {onNavigate && (
                    <button
                      type="button"
                      onClick={() => onNavigate('masters_create', { masterTab: 'employees', masterAutoNew: true })}
                      className="sa-btn-primary"
                    >
                      <Plus className="w-4 h-4" />
                      <span>Add First Employee</span>
                    </button>
                  )}
                  {onNavigate && (
                    <button
                      type="button"
                      onClick={() => onNavigate('masters_create', { masterTab: 'payHeads' })}
                      className="sa-btn"
                    >
                      <span>Configure Pay Heads</span>
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div>
                <div className="sa-classic-group-title">Employee &amp; Attendance</div>
                <div className="sa-form-row">
                  <label className="sa-form-label">Employee</label>
                  <select className="sa-input w-full" value={selectedEmpId} onChange={(e) => setEmpId(e.target.value)}>
                    {dataset.employees.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.name} ({e.code})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sa-form-row">
                  <label className="sa-form-label">Salary Month</label>
                  <input
                    type="month"
                    className="sa-input w-48 font-mono"
                    value={month}
                    onChange={(e) => setMonth(e.target.value)}
                  />
                </div>
                <div className="sa-form-row">
                  <label className="sa-form-label">Total Days</label>
                  <input
                    className="sa-input w-28 font-mono text-right"
                    value={totalDays}
                    onChange={(e) => setTotalDays(e.target.value)}
                  />
                </div>
                <div className="sa-form-row">
                  <label className="sa-form-label">Present Days</label>
                  <input
                    className="sa-input w-28 font-mono text-right"
                    value={daysPresent}
                    onChange={(e) => setDaysPresent(e.target.value)}
                  />
                </div>
                <div className="sa-form-row">
                  <label className="sa-form-label">Overtime Hours</label>
                  <input
                    className="sa-input w-28 font-mono text-right"
                    value={overtimeHours}
                    onChange={(e) => setOvertimeHours(e.target.value)}
                  />
                </div>
                <div className="sa-form-row">
                  <label className="sa-form-label">Other Deductions</label>
                  <input
                    className="sa-input w-36 font-mono text-right"
                    value={otherDed}
                    onChange={(e) => setOtherDed(e.target.value)}
                  />
                </div>
                {calc && (
                  <div className="mt-4 rounded-[2px] border border-[var(--sa-border)] bg-[var(--sa-surface-alt)] px-4 py-3 space-y-1.5 font-mono tabular-nums text-[13px]">
                    <div className="flex justify-between">
                      <span className="font-sans text-[var(--sa-muted)]">Gross Earnings</span>
                      <span className="font-bold text-[var(--sa-accent-text)]">
                        {formatMoney(calc.gross, { symbol: company.currencySymbol, showZero: true })}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="font-sans text-[var(--sa-muted)]">PF + ESI + PT + TDS</span>
                      <span className="text-[var(--sa-danger)]">
                        {formatMoney(calc.pf + calc.esi + calc.pt + calc.tds + calc.other, {
                          symbol: company.currencySymbol,
                          showZero: true,
                        })}
                      </span>
                    </div>
                    <div className="flex justify-between border-t border-[var(--sa-border)] pt-2 text-[14.5px] font-bold">
                      <span className="font-sans">Net Payable</span>
                      <span>{formatMoney(calc.net, { symbol: company.currencySymbol, showZero: true })}</span>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
          {dataset.employees.length > 0 && (
            <div className="sa-classic-footer">
              <span className="text-[12px] text-[var(--sa-muted)]">Press <kbd className="font-mono">Ctrl+S</kbd> to post</span>
              <button type="button" onClick={() => void handleSave()} className="sa-btn-primary">
                Post Salary &amp; Generate Payslip
              </button>
            </div>
          )}
        </div>

        <div className="sa-card p-5 text-[14px] print-surface h-fit">
          <div className="border-b border-[var(--sa-border)] pb-3 mb-4">
            <div className="font-display text-lg font-bold uppercase">{company.name}</div>
            <div className="font-semibold text-[var(--sa-accent-text)] mt-0.5">
              PAYSLIP · {slip?.month || month}
            </div>
          </div>
          {slip ? (
            <div className="space-y-3">
              <div className="flex justify-between">
                <span>
                  <strong>Employee:</strong> {slip.employeeName}
                </span>
                <span className="font-mono text-[var(--sa-muted)]">Ref: {slip.voucherNo}</span>
              </div>
              <table className="w-full border-collapse border border-[var(--sa-border)] font-mono tabular-nums">
                <thead>
                  <tr className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border)] font-sans text-left">
                    <th className="p-2">Earnings</th>
                    <th className="p-2 text-right">Amount</th>
                    <th className="p-2">Deductions</th>
                    <th className="p-2 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--sa-border)]">
                  <tr>
                    <td className="p-2 font-sans">Basic Salary</td>
                    <td className="p-2 text-right">{formatMoney(slip.basicPaise, { showZero: true })}</td>
                    <td className="p-2 font-sans">PF</td>
                    <td className="p-2 text-right">{formatMoney(slip.pfPaise, { showZero: true })}</td>
                  </tr>
                  {(slip.daPaise || 0) > 0 && (
                    <tr>
                      <td className="p-2 font-sans">Dearness Allowance (DA)</td>
                      <td className="p-2 text-right">{formatMoney(slip.daPaise || 0, { showZero: true })}</td>
                      <td className="p-2 font-sans"></td>
                      <td className="p-2 text-right"></td>
                    </tr>
                  )}
                  <tr>
                    <td className="p-2 font-sans">HRA</td>
                    <td className="p-2 text-right">{formatMoney(slip.hraPaise, { showZero: true })}</td>
                    <td className="p-2 font-sans">ESI</td>
                    <td className="p-2 text-right">{formatMoney(slip.esiPaise, { showZero: true })}</td>
                  </tr>
                  <tr>
                    <td className="p-2 font-sans">Allowances</td>
                    <td className="p-2 text-right">{formatMoney(slip.allowancesPaise, { showZero: true })}</td>
                    <td className="p-2 font-sans">Prof. Tax (PT)</td>
                    <td className="p-2 text-right">{formatMoney(slip.ptPaise, { showZero: true })}</td>
                  </tr>
                  {(slip.bonusPaise || 0) > 0 && (
                    <tr>
                      <td className="p-2 font-sans">Bonus / Incentive</td>
                      <td className="p-2 text-right">{formatMoney(slip.bonusPaise || 0, { showZero: true })}</td>
                      <td className="p-2 font-sans">TDS</td>
                      <td className="p-2 text-right">{formatMoney(slip.tdsPaise, { showZero: true })}</td>
                    </tr>
                  )}
                  <tr>
                    <td className="p-2 font-sans">Overtime Pay</td>
                    <td className="p-2 text-right">{formatMoney(slip.overtimePaise, { showZero: true })}</td>
                    <td className="p-2 font-sans">{(slip.bonusPaise || 0) > 0 ? 'Advance / Other' : 'TDS + Other'}</td>
                    <td className="p-2 text-right">
                      {formatMoney(
                        (slip.bonusPaise || 0) > 0 ? slip.otherDeductionPaise : slip.tdsPaise + slip.otherDeductionPaise,
                        { showZero: true }
                      )}
                    </td>
                  </tr>
                  <tr className="font-bold bg-[var(--sa-surface-alt)]">
                    <td className="p-2 font-sans">Gross Pay</td>
                    <td className="p-2 text-right">{formatMoney(slip.grossPaise, { showZero: true })}</td>
                    <td className="p-2 font-sans">Net Pay</td>
                    <td className="p-2 text-right text-[var(--sa-accent-text)]">
                      {formatMoney(slip.netPayPaise, { showZero: true })}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          ) : (
            <div className="py-12 text-center text-[var(--sa-muted)]">
              Select an employee and click Post Salary &amp; Generate Payslip to preview.
            </div>
          )}
        </div>
        </div>

        {/* Recent Processed Payrolls Table */}
        <div className="sa-card overflow-hidden no-print">
          <div className="sa-section-head">
            <span>Recent Processed Salaries ({recentPayrolls.length})</span>
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('report_payroll')}
                className="text-[12.5px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer"
              >
                Open Full Salary Register
              </button>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[13.5px]">
              <thead>
                <tr className="border-b-2 border-[var(--sa-border-strong)] bg-[var(--sa-surface-alt)] text-[var(--sa-text-secondary)] text-left">
                  <th className="px-3 py-1.5 font-bold">Ref No.</th>
                  <th className="px-3 py-1.5 font-bold">Month</th>
                  <th className="px-3 py-1.5 font-bold">Employee</th>
                  <th className="px-3 py-1.5 text-right font-bold">Days</th>
                  <th className="px-3 py-1.5 text-right font-bold">Gross Pay</th>
                  <th className="px-3 py-1.5 text-right font-bold">Net Pay</th>
                  <th className="px-3 py-1.5 text-right font-bold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--sa-border)]">
                {recentPayrolls.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-6 text-center text-[var(--sa-muted)]">
                      No salaries processed yet.
                    </td>
                  </tr>
                ) : (
                  recentPayrolls.slice(0, 12).map((pr) => (
                    <tr key={pr.id} className="hover:bg-[var(--sa-surface-hover)]">
                      <td className="px-3 py-1.5 font-mono">{pr.voucherNo}</td>
                      <td className="px-3 py-1.5 font-mono">{pr.month}</td>
                      <td className="px-3 py-1.5 font-semibold">{pr.employeeName}</td>
                      <td className="px-3 py-1.5 text-right font-mono">{pr.daysPresent}/{pr.totalDays}</td>
                      <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                        {formatMoney(pr.grossPaise, { symbol: company.currencySymbol, showZero: true })}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono font-bold tabular-nums text-[var(--sa-accent-text)]">
                        {formatMoney(pr.netPayPaise, { symbol: company.currencySymbol, showZero: true })}
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        <button
                          type="button"
                          onClick={() => setSlip(pr)}
                          className="text-[12.5px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer"
                        >
                          View Slip
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}

export function ImportExportScreen({
  isActive = true,
  company,
  dataset,
  demoRestricted = false,
  onSaveMaster,
  onBack,
}: {
  isActive?: boolean;
  company: Company;
  dataset: CompanyDataset;
  demoRestricted?: boolean;
  onSaveMaster: (
    subCol: string,
    data: Record<string, unknown>,
    label: string,
    options?: { skipRefresh?: boolean }
  ) => Promise<string>;
  onBack: () => void;
}) {
  const [target, setTarget] = useState<'ledgers' | 'stockItems'>('ledgers');
  const [previewRows, setPreviewRows] = useState<Record<string, unknown>[]>([]);
  const [status, setStatus] = useState('');
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    if (!isActive) return;
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onBack();
      }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [isActive, onBack]);

  const handleFile = async (file: File) => {
    try {
      const rows = await parseSpreadsheetFile(file);
      setPreviewRows(rows.slice(0, 100));
      setStatus(`Loaded ${rows.length} row(s) for preview. Review before confirming import.`);
    } catch (err) {
      setPreviewRows([]);
      setStatus(err instanceof Error ? `Failed to read file: ${err.message}` : 'Failed to parse spreadsheet file.');
    }
  };

  const commitImport = async () => {
    if (importing) return;
    setImporting(true);
    try {
      let skipped = 0;
      const seenNames = new Set<string>(
        target === 'ledgers'
          ? dataset.ledgers.map((l) => l.name.toLowerCase())
          : dataset.stockItems.map((i) => i.name.toLowerCase())
      );
      const validRows: { name: string; row: Record<string, unknown> }[] = [];
      for (const r of previewRows) {
        const name = String(r.Name || r.name || '').trim();
        if (!name || seenNames.has(name.toLowerCase())) {
          skipped++;
          continue;
        }
        seenNames.add(name.toLowerCase());
        validRows.push({ name, row: r });
      }
      let imported = 0;
      for (let idx = 0; idx < validRows.length; idx++) {
        const { name, row: r } = validRows[idx];
        const isLast = idx === validRows.length - 1;
        if (target === 'ledgers') {
          const grpName = String(r.Group || r.Under || 'Sundry Debtors');
          const grp = dataset.groups.find((g) => g.name.toLowerCase() === grpName.toLowerCase()) || dataset.groups[0];
          await onSaveMaster(
            'ledgers',
            {
              id: makeSafeId('ldg'),
              name,
              underGroupId: grp.id,
              underGroupName: grp.name,
              openingBalancePaise: toMinor(String(r.OpeningBalance || 0)),
              openingBalanceType: String(r.DrCr || 'Dr').toUpperCase() === 'CR' ? 'Cr' : 'Dr',
              gstin: String(r.GSTIN || '').toUpperCase(),
              state: String(r.State || company.state || 'Maharashtra'),
            },
            name,
            { skipRefresh: !isLast }
          );
        } else {
          await onSaveMaster(
            'stockItems',
            {
              id: makeSafeId('itm'),
              name,
              hsnCode: String(r.HSN || ''),
              unitSymbol: String(r.Unit || 'Nos'),
              gstRate: Number(r.GSTRate || 18),
              purchaseRatePaise: toMinor(String(r.PurchaseRate || 0)),
              salesRatePaise: toMinor(String(r.SalesRate || 0)),
              openingQty: Number(r.OpeningQty || 0),
              openingRatePaise: toMinor(String(r.PurchaseRate || 0)),
              openingValuePaise: Math.round(Number(r.OpeningQty || 0) * toMinor(String(r.PurchaseRate || 0))),
            },
            name,
            { skipRefresh: !isLast }
          );
        }
        imported++;
      }
      setStatus(`Import complete: ${imported} imported, ${skipped} skipped (empty or duplicate).`);
      setPreviewRows([]);
    } catch (err) {
      setStatus(err instanceof Error ? `Import stopped: ${err.message}` : 'Import failed.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="h-full flex flex-col bg-[var(--sa-bg)] text-[var(--sa-text)] overflow-hidden">
      <div className="bg-[var(--sa-surface)] border-b border-[var(--sa-border)] px-4 py-2.5 flex items-center justify-between shrink-0">
        <div>
          <h1 className="font-display text-[17px] font-bold">Data Import &amp; Export</h1>
          <div className="text-[12.5px] text-[var(--sa-muted)]">Spreadsheet registers and bulk master onboarding</div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4 w-full">
        <div className="sa-card overflow-hidden">
          <div className="sa-section-head">
            <span>Export Registers (Excel .xlsx)</span>
            {demoRestricted && (
              <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                Disabled in Demo Mode
              </span>
            )}
          </div>
          {demoRestricted && (
            <div className="mx-4 mt-3 rounded-[2px] border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-[12px] text-amber-900 dark:text-amber-200">
              Excel register exports are locked in Demo / Free Workspace. Activate a license to export Ledgers, Stock Items, and Vouchers.
            </div>
          )}
          <div className="p-4 flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={() => {
                if (demoRestricted) {
                  setStatus('Export is disabled in Demo / Free Workspace. Activate a license to export Excel files.');
                  return;
                }
                exportRowsToExcel(
                  dataset.ledgers.map((l) => ({
                    Name: l.name,
                    Group: l.underGroupName,
                    OpeningBalance: l.openingBalancePaise / 100,
                    DrCr: l.openingBalanceType,
                    GSTIN: l.gstin || '',
                    State: l.state || '',
                  })),
                  'Ledgers',
                  `${company.name}_Ledgers`
                );
              }}
              className={`sa-btn ${demoRestricted ? 'opacity-60' : ''}`}
            >
              <Download className="w-4 h-4" />
              <span>Export Ledgers ({dataset.ledgers.length})</span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (demoRestricted) {
                  setStatus('Export is disabled in Demo / Free Workspace. Activate a license to export Excel files.');
                  return;
                }
                exportRowsToExcel(
                  dataset.stockItems.map((i) => ({
                    Name: i.name,
                    HSN: i.hsnCode || '',
                    Unit: i.unitSymbol,
                    GSTRate: i.gstRate,
                    PurchaseRate: i.purchaseRatePaise / 100,
                    SalesRate: i.salesRatePaise / 100,
                    OpeningQty: i.openingQty,
                  })),
                  'StockItems',
                  `${company.name}_StockItems`
                );
              }}
              className={`sa-btn ${demoRestricted ? 'opacity-60' : ''}`}
            >
              <Download className="w-4 h-4" />
              <span>Export Stock Items ({dataset.stockItems.length})</span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (demoRestricted) {
                  setStatus('Export is disabled in Demo / Free Workspace. Activate a license to export Excel files.');
                  return;
                }
                exportRowsToExcel(
                  dataset.vouchers.map((v) => ({
                    Date: v.date,
                    Type: v.voucherType,
                    No: v.voucherNo,
                    Party: v.partyLedgerName || '',
                    TotalDr: v.totalDebitPaise / 100,
                    TotalCr: v.totalCreditPaise / 100,
                    Narration: v.narration || '',
                  })),
                  'Vouchers',
                  `${company.name}_Vouchers`
                );
              }}
              className={`sa-btn ${demoRestricted ? 'opacity-60' : ''}`}
            >
              <Download className="w-4 h-4" />
              <span>Export All Transactions ({dataset.vouchers.length})</span>
            </button>
          </div>
        </div>

        <div className="sa-card overflow-hidden">
          <div className="sa-section-head">
            <span>Import Masters from Excel / CSV</span>
          </div>
          <div className="p-4 space-y-3.5">
            <div className="flex flex-wrap items-center gap-2.5 text-[14px]">
              <select
                className="sa-input"
                value={target}
                onChange={(e) => setTarget(e.target.value as 'ledgers' | 'stockItems')}
              >
                <option value="ledgers">Ledgers (Cols: Name, Group, OpeningBalance, DrCr, GSTIN, State)</option>
                <option value="stockItems">
                  Stock Items (Cols: Name, HSN, Unit, GSTRate, PurchaseRate, SalesRate, OpeningQty)
                </option>
              </select>
              <label className="sa-btn cursor-pointer">
                <Upload className="w-4 h-4" />
                <span>Select .xlsx / .csv File</span>
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  className="hidden"
                  onChange={(e) => e.target.files?.[0] && void handleFile(e.target.files[0])}
                />
              </label>
              {previewRows.length > 0 && (
                <button
                  type="button"
                  disabled={importing}
                  onClick={() => void commitImport()}
                  className="sa-btn-primary"
                >
                  {importing ? 'Importing...' : `Confirm & Import (${previewRows.length} rows)`}
                </button>
              )}
            </div>
            {status && <div className="text-[13.5px] font-medium text-[var(--sa-accent-text)]">{status}</div>}
            {previewRows.length > 0 && (
              <div className="max-h-72 overflow-auto rounded-[3px] border border-[var(--sa-border)]">
                <table className="w-full text-[13.5px] border-collapse">
                  <thead>
                    <tr className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border)]">
                      {Object.keys(previewRows[0]).map((k) => (
                        <th key={k} className="px-3 py-2 text-left font-bold">
                          {k}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--sa-border)]">
                    {previewRows.slice(0, 20).map((r, i) => (
                      <tr key={i}>
                        {Object.values(r).map((v, j) => (
                          <td key={j} className="px-3 py-1.5">
                            {String(v)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function BackupRestoreScreen({
  isActive = true,
  company,
  dataset,
  demoRestricted = false,
  onLogBackup,
  onRestoreBackup,
  onBack,
}: {
  isActive?: boolean;
  company: Company;
  dataset: CompanyDataset;
  demoRestricted?: boolean;
  onLogBackup: (fileName: string) => Promise<void>;
  onRestoreBackup: (payload: Record<string, Record<string, unknown>[]>) => Promise<{ restoredCount: number }>;
  onBack: () => void;
}) {
  const [pendingPayload, setPendingPayload] = useState<Record<string, Record<string, unknown>[]> | null>(null);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    if (!isActive) return;
    const h = (e: KeyboardEvent) => {
      if (pendingPayload) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onBack();
      }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [isActive, onBack, pendingPayload]);

  const downloadBackup = async () => {
    if (demoRestricted) {
      setMsg('Full Backup download is disabled in Demo / Free Workspace. Activate a license to unlock backups.');
      return;
    }
    try {
      const fileName = `${company.name.replace(/[^a-zA-Z0-9]/g, '_')}_Backup_${todayIso()}.json`;
      exportJsonFile({ version: '1.0', exportedAt: new Date().toISOString(), company: company.name, data: dataset }, fileName);
      await onLogBackup(fileName);
      setMsg(`Backup downloaded: ${fileName}`);
    } catch (err) {
      setMsg(err instanceof Error ? `Backup downloaded, but logging failed: ${err.message}` : 'Backup downloaded, but history log could not be saved.');
    }
  };

  const handleRestoreFile = async (file: File) => {
    if (demoRestricted) {
      setMsg('Backup restore is disabled in Demo / Free Workspace. Activate a license to restore company data.');
      return;
    }
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const data = parsed?.data || parsed;
      if (!data || typeof data !== 'object') {
        setMsg('Invalid backup JSON file.');
        return;
      }
      setPendingPayload(data);
    } catch {
      setMsg('Could not parse backup file.');
    }
  };

  return (
    <div className="h-full flex flex-col bg-[var(--sa-bg)] text-[var(--sa-text)] overflow-hidden">
      <div className="bg-[var(--sa-surface)] border-b border-[var(--sa-border)] px-4 py-2.5 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2.5">
          <DatabaseBackup className="w-5 h-5 text-[var(--sa-accent-text)]" />
          <div>
            <h1 className="font-display text-[17px] font-bold">Backup &amp; Restore</h1>
            <div className="text-[12.5px] text-[var(--sa-muted)]">{company.name}</div>
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4 w-full">
        {msg && (
          <div className="rounded-[3px] border border-[var(--sa-accent)] bg-[var(--sa-accent-soft)] px-4 py-2 text-sm font-medium text-[var(--sa-accent-text)]">
            {msg}
          </div>
        )}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="sa-card overflow-hidden">
            <div className="sa-section-head">
              <span>Full Company Backup</span>
            </div>
            <div className="p-4 space-y-3">
              <p className="text-[14px] text-[var(--sa-muted)] leading-relaxed">
                Downloads a complete JSON snapshot of {dataset.ledgers.length} ledgers, {dataset.vouchers.length}{' '}
                transactions, {dataset.stockItems.length} stock items, employees, and settings.
              </p>
              <button type="button" onClick={() => void downloadBackup()} className="sa-btn-primary">
                <Download className="w-4 h-4" />
                <span>Download Backup (.json)</span>
              </button>
            </div>
          </div>
          <div className="sa-card overflow-hidden">
            <div className="sa-section-head">
              <span>Restore from Backup</span>
            </div>
            <div className="p-4 space-y-3">
              <p className="text-[14px] text-[var(--sa-muted)] leading-relaxed">
                Select a Smart Accounting JSON backup archive to restore or merge records into this company.
              </p>
              <label className="sa-btn inline-flex cursor-pointer">
                <Upload className="w-4 h-4" />
                <span>Select Backup File (.json)</span>
                <input
                  type="file"
                  accept=".json"
                  className="hidden"
                  onChange={(e) => e.target.files?.[0] && void handleRestoreFile(e.target.files[0])}
                />
              </label>
            </div>
          </div>
        </div>

        <div className="sa-card overflow-hidden">
          <div className="sa-section-head">
            <span>Backup History</span>
          </div>
          <table className="w-full text-[14px] border-collapse">
            <thead>
              <tr className="border-b-2 border-[var(--sa-border-strong)] bg-[var(--sa-surface-alt)] text-left text-[var(--sa-text-secondary)]">
                <th className="px-3 py-2 font-bold">Timestamp</th>
                <th className="px-3 py-2 font-bold">File Name</th>
                <th className="px-3 py-2 font-bold text-right">Ledgers</th>
                <th className="px-3 py-2 font-bold text-right">Transactions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--sa-border)]">
              {dataset.backups.length === 0 ? (
                <tr>
                  <td colSpan={4} className="p-6 text-center text-[var(--sa-muted)]">
                    No backups recorded yet.
                  </td>
                </tr>
              ) : (
                dataset.backups.map((b) => (
                  <tr key={b.id} className="hover:bg-[var(--sa-surface-hover)]">
                    <td className="px-3 py-2 font-mono text-[var(--sa-muted)]">
                      {b.timestampIso.slice(0, 19).replace('T', ' ')}
                    </td>
                    <td className="px-3 py-2 font-mono">{b.fileName}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{b.ledgerCount}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{b.voucherCount}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {pendingPayload && (
        <SmartConfirmDialog
          title="Confirm Restore Backup"
          message={`Restore records into "${company.name}"?\nExisting records with identical IDs will be updated.`}
          confirmLabel="Restore Backup"
          onConfirm={async () => {
            const payload = pendingPayload;
            setPendingPayload(null);
            try {
              const res = await onRestoreBackup(payload);
              setMsg(`Successfully restored ${res.restoredCount} records.`);
            } catch (err) {
              setMsg(err instanceof Error ? `Restore failed: ${err.message}` : 'Failed to restore backup.');
            }
          }}
          onCancel={() => setPendingPayload(null)}
        />
      )}
    </div>
  );
}

export function AuditLogScreen({
  isActive = true,
  company,
  dataset,
  onBack,
}: {
  isActive?: boolean;
  company: Company;
  dataset: CompanyDataset;
  onBack: () => void;
}) {
  const [sortKey, setSortKey] = useState<string>('timestamp');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const handleSort = (key: string) => {
    if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(key);
      setSortDir(key === 'timestamp' ? 'desc' : 'asc');
    }
  };

  const sortedLogs = useMemo(() => {
    const mult = sortDir === 'asc' ? 1 : -1;
    return [...dataset.auditLogs].sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'timestamp') cmp = a.timestampIso.localeCompare(b.timestampIso);
      else if (sortKey === 'action') cmp = a.action.localeCompare(b.action);
      else if (sortKey === 'entity') cmp = a.entityType.localeCompare(b.entityType);
      else if (sortKey === 'summary') cmp = a.summary.localeCompare(b.summary);
      else if (sortKey === 'user') cmp = (a.userName || a.userEmail).localeCompare(b.userName || b.userEmail);
      return cmp * mult;
    });
  }, [dataset.auditLogs, sortDir, sortKey]);

  useEffect(() => {
    if (!isActive) return;
    const onExport = () => {
      exportRowsToExcel(
        sortedLogs.map((l) => ({
          Timestamp: l.timestampIso,
          Action: l.action,
          Entity: l.entityType,
          Summary: l.summary,
          User: l.userName || l.userEmail,
        })),
        'AuditLog',
        `${company.name}_AuditLog`
      );
    };
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onBack();
      } else if ((e.ctrlKey || e.metaKey) && matchesCharKey(e, 'p')) {
        e.preventDefault();
        e.stopPropagation();
        triggerPrint();
      }
    };
    window.addEventListener('sa-export-request', onExport);
    window.addEventListener('ca-export-request', onExport);
    window.addEventListener('keydown', h, true);
    return () => {
      window.removeEventListener('sa-export-request', onExport);
      window.removeEventListener('ca-export-request', onExport);
      window.removeEventListener('keydown', h, true);
    };
  }, [company.name, isActive, onBack, sortedLogs]);

  return (
    <div className="h-full flex flex-col bg-[var(--sa-bg)] text-[var(--sa-text)] overflow-hidden">
      <div className="bg-[var(--sa-surface)] border-b border-[var(--sa-border)] px-4 py-2.5 flex items-center justify-between shrink-0 no-print">
        <div className="flex items-center gap-2.5">
          <ShieldCheck className="w-5 h-5 text-[var(--sa-accent-text)]" />
          <div>
            <h1 className="font-display text-[17px] font-bold">Audit Trail Log</h1>
            <div className="text-[12.5px] text-[var(--sa-muted)]">{company.name}</div>
          </div>
        </div>
        <button type="button" onClick={triggerPrint} className="sa-btn">
          <Printer className="w-4 h-4" />
          <span>Print</span>
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4">
        <div className="sa-card overflow-hidden">
          <table className="w-full border-collapse text-[14px]">
            <thead>
              <tr className="border-b-2 border-[var(--sa-border-strong)] bg-[var(--sa-surface-alt)] text-left text-[var(--sa-text-secondary)]">
                <SortableTh label="Timestamp" sortKey="timestamp" activeSortKey={sortKey} sortDir={sortDir} onSort={handleSort} className="w-48" />
                <SortableTh label="Action" sortKey="action" activeSortKey={sortKey} sortDir={sortDir} onSort={handleSort} className="w-36" />
                <SortableTh label="Entity" sortKey="entity" activeSortKey={sortKey} sortDir={sortDir} onSort={handleSort} className="w-28" />
                <SortableTh label="Summary" sortKey="summary" activeSortKey={sortKey} sortDir={sortDir} onSort={handleSort} />
                <SortableTh label="User" sortKey="user" activeSortKey={sortKey} sortDir={sortDir} onSort={handleSort} className="w-48" />
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--sa-border)]">
              {sortedLogs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="p-8 text-center text-[var(--sa-muted)]">
                    No audit activity recorded yet.
                  </td>
                </tr>
              ) : (
                sortedLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-[var(--sa-surface-hover)]">
                    <td className="px-3 py-2 font-mono text-[var(--sa-muted)] whitespace-nowrap">
                      {log.timestampIso.slice(0, 19).replace('T', ' ')}
                    </td>
                    <td className="px-3 py-2 font-bold text-[var(--sa-accent-text)] whitespace-nowrap">{log.action}</td>
                    <td className="px-3 py-2 whitespace-nowrap">{log.entityType}</td>
                    <td className="px-3 py-2">{log.summary}</td>
                    <td className="px-3 py-2 text-[var(--sa-muted)]">{log.userName || log.userEmail}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
