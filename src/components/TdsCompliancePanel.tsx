import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Landmark,
  Printer,
  Trash2,
} from 'lucide-react';
import type { Company, CompanyDataset, Voucher } from '../types/accounting';
import { exportRowsToExcel, printElementHtml } from '../utils/exportUtils';
import { formatDateDisplay, formatMoney, numberToWordsINR, toMinor } from '../utils/money';
import {
  buildChallanFromDeductions,
  collectTdsDeductions,
  generateForm26QText,
  getAggregateThresholdPaise,
  getIndianFyBounds,
  getQuarterBounds,
  loadTdsChallans,
  loadTdsDeductorMeta,
  saveTdsChallans,
  saveTdsDeductorMeta,
  type TdsChallan,
  type TdsDeductorMeta,
  type TdsQuarter,
} from '../utils/tdsEngine';

type PanelTab = 'summary' | 'challan' | 'form26q' | 'rules';

interface TdsCompliancePanelProps {
  company: Company;
  dataset: CompanyDataset;
  fromDate: string;
  toDate: string;
  initialTab?: PanelTab;
  onOpenVoucher: (v: Voucher) => void;
}

function downloadTextFile(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function TdsCompliancePanel({
  company,
  dataset,
  fromDate,
  toDate,
  initialTab = 'summary',
  onOpenVoucher,
}: TdsCompliancePanelProps) {
  const [tab, setTab] = useState<PanelTab>(initialTab);
  const [challans, setChallans] = useState<TdsChallan[]>(() => loadTdsChallans(company.id));
  const [deductor, setDeductor] = useState<TdsDeductorMeta>(() => loadTdsDeductorMeta(company.id));
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [notice, setNotice] = useState('');

  // Challan generator form state
  const fyInfo = useMemo(
    () => getIndianFyBounds(fromDate || company.fyStart, company.fyStart, company.fyEnd),
    [fromDate, company.fyStart, company.fyEnd]
  );
  const [challanQuarter, setChallanQuarter] = useState<TdsQuarter>('Q1');
  const [majorHead, setMajorHead] = useState<'0020' | '0021'>('0021');
  const [minorHead, setMinorHead] = useState<'200' | '400'>('200');
  const [bankName, setBankName] = useState('');
  const [bsrCode, setBsrCode] = useState('');
  const [bankChallanSerial, setBankChallanSerial] = useState('');
  const [depositDate, setDepositDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [interestRs, setInterestRs] = useState('0');
  const [penaltyRs, setPenaltyRs] = useState('0');
  const [surchargeRs, setSurchargeRs] = useState('0');
  const [cessRs, setCessRs] = useState('0');
  const [previewChallan, setPreviewChallan] = useState<TdsChallan | null>(null);

  // Mark deposited modal-less inline state
  const [depositEditId, setDepositEditId] = useState<string | null>(null);
  const [editBsr, setEditBsr] = useState('');
  const [editSerial, setEditSerial] = useState('');
  const [editDepDate, setEditDepDate] = useState('');

  // Form 26Q filter
  const [q26Filter, setQ26Filter] = useState<TdsQuarter | 'ALL'>('ALL');

  const challanPrintRef = useRef<HTMLDivElement>(null);
  const form26qPrintRef = useRef<HTMLDivElement>(null);

  const sym = company.currencySymbol || '₹';
  const dec = company.decimalPlaces ?? 2;
  const fmt = (p: number) => formatMoney(p, { symbol: sym, decimals: dec, showZero: true });
  const pFrom = fromDate || company.fyStart;
  const pTo = toDate || company.fyEnd;

  const allDeductions = useMemo(
    () => collectTdsDeductions(dataset, pFrom, pTo, challans),
    [dataset, pFrom, pTo, challans]
  );

  const pendingDeductions = useMemo(
    () => allDeductions.filter((d) => d.status === 'Pending'),
    [allDeductions]
  );

  const kpis = useMemo(() => {
    const total = allDeductions.reduce((s, d) => s + d.tdsAmountPaise, 0);
    const deposited = allDeductions
      .filter((d) => d.status === 'Deposited')
      .reduce((s, d) => s + d.tdsAmountPaise, 0);
    const pending = Math.max(0, total - deposited);
    const missingPanCount = allDeductions.filter((d) => d.missingPan).length;
    return { total, deposited, pending, missingPanCount };
  }, [allDeductions]);

  const selectedPending = useMemo(() => {
    if (selectedKeys.length === 0) return pendingDeductions;
    const set = new Set(selectedKeys);
    return pendingDeductions.filter((d) => set.has(d.key));
  }, [pendingDeductions, selectedKeys]);

  const active26QBounds = useMemo(() => {
    if (q26Filter === 'ALL') {
      return { from: fyInfo.fyStart, to: fyInfo.fyEnd, label: `Full FY ${fyInfo.fyLabel}` };
    }
    return getQuarterBounds(fyInfo.fyStart, q26Filter);
  }, [fyInfo.fyStart, fyInfo.fyLabel, fyInfo.fyEnd, q26Filter]);

  const form26qDeductions = useMemo(
    () => collectTdsDeductions(dataset, active26QBounds.from, active26QBounds.to, challans),
    [dataset, active26QBounds, challans]
  );

  const form26qChallans = useMemo(
    () =>
      challans.filter((c) => {
        if (q26Filter === 'ALL') return c.fyLabel === fyInfo.fyLabel;
        return c.fyLabel === fyInfo.fyLabel && c.quarter === q26Filter;
      }),
    [challans, q26Filter, fyInfo.fyLabel]
  );

  const toggleKey = (key: string) => {
    setSelectedKeys((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  };

  const handlePersistDeductor = (patch: Partial<TdsDeductorMeta>) => {
    const next = { ...deductor, ...patch };
    setDeductor(next);
    saveTdsDeductorMeta(company.id, next);
  };

  const handleGenerateChallan = () => {
    if (selectedPending.length === 0) {
      setNotice('No pending TDS deductions selected to generate Challan ITNS-281.');
      return;
    }
    const created = buildChallanFromDeductions({
      existingChallans: challans,
      deductions: selectedPending,
      fyStart: fyInfo.fyStart,
      quarter: challanQuarter,
      majorHead,
      minorHead,
      bankName,
      bsrCode,
      bankChallanSerial,
      depositDate,
      interestPaise: toMinor(Number(interestRs) || 0),
      penaltyPaise: toMinor(Number(penaltyRs) || 0),
      surchargePaise: toMinor(Number(surchargeRs) || 0),
      cessPaise: toMinor(Number(cessRs) || 0),
      status: bsrCode.trim() && bankChallanSerial.trim() ? 'Deposited' : 'Pending',
    });
    const next = [created, ...challans];
    setChallans(next);
    saveTdsChallans(company.id, next);
    setPreviewChallan(created);
    setSelectedKeys([]);
    setInterestRs('0');
    setPenaltyRs('0');
    setSurchargeRs('0');
    setCessRs('0');
    setNotice(`Generated Challan ${created.challanNo} for ${fmt(created.totalPaise)}.`);
  };

  const handleMarkDeposited = (id: string) => {
    const next = challans.map((c) =>
      c.id === id
        ? {
            ...c,
            bsrCode: editBsr.trim() || c.bsrCode,
            bankChallanSerial: editSerial.trim() || c.bankChallanSerial,
            depositDate: editDepDate || c.depositDate,
            status: 'Deposited' as const,
          }
        : c
    );
    setChallans(next);
    saveTdsChallans(company.id, next);
    const updated = next.find((c) => c.id === id);
    if (updated && previewChallan?.id === id) setPreviewChallan(updated);
    setDepositEditId(null);
    setNotice('Challan marked as Deposited.');
  };

  const handleDeleteChallan = (id: string) => {
    const next = challans.filter((c) => c.id !== id);
    setChallans(next);
    saveTdsChallans(company.id, next);
    if (previewChallan?.id === id) setPreviewChallan(null);
    setNotice('Challan removed; linked deductions are back in Pending status.');
  };

  const handleExport26QExcel = () => {
    const rows = form26qDeductions.map((d, i) => ({
      'Sr.': i + 1,
      Section: d.sectionCode,
      'Voucher No': d.voucherNo,
      Date: formatDateDisplay(d.date, company.dateFormat),
      'Deductee Name': d.deducteeName,
      PAN: d.deducteePan || 'PANNOTAVBL',
      '206AA Missing PAN': d.missingPan ? 'Yes' : 'No',
      'Gross Amount': Number((d.baseAmountPaise / 100).toFixed(2)),
      'Rate %': d.tdsRate,
      'TDS Deducted': Number((d.tdsAmountPaise / 100).toFixed(2)),
      'Due Date': formatDateDisplay(d.dueDate, company.dateFormat),
      'Challan No': d.challanNo || 'Pending',
      'BSR Code': d.bsrCode || '',
      'Deposit Date': d.depositDate ? formatDateDisplay(d.depositDate, company.dateFormat) : '',
      Status: d.status,
    }));
    exportRowsToExcel(
      rows,
      `Form_26Q_${fyInfo.fyLabel}_${q26Filter}`,
      'Form 26Q Deductees'
    );
  };

  const handleDownload26QTxt = () => {
    const txt = generateForm26QText({
      company,
      deductor,
      fyStart: fyInfo.fyStart,
      quarter: q26Filter,
      challans: form26qChallans,
      deductions: form26qDeductions,
    });
    downloadTextFile(`Form26Q_${fyInfo.fyLabel}_${q26Filter}.txt`, txt);
    setNotice(`Downloaded Form26Q_${fyInfo.fyLabel}_${q26Filter}.txt`);
  };

  const subTabBtn = (id: PanelTab, label: string, count?: number) => (
    <button
      key={id}
      type="button"
      onClick={() => {
        setTab(id);
        setNotice('');
      }}
      className={`px-3 py-1.5 text-[12.5px] font-semibold border-b-2 cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5 ${
        tab === id
          ? 'border-[var(--sa-navy)] text-[var(--sa-navy)] dark:border-[var(--sa-accent)] dark:text-[var(--sa-accent-text)] bg-[var(--sa-surface)]'
          : 'border-transparent text-[var(--sa-muted)] hover:text-[var(--sa-text)]'
      }`}
    >
      <span>{label}</span>
      {typeof count === 'number' && (
        <span className="font-mono text-[11px] opacity-75">({count})</span>
      )}
    </button>
  );

  const challanPreviewTotal =
    selectedPending.reduce((s, d) => s + d.tdsAmountPaise, 0) +
    toMinor(Number(interestRs) || 0) +
    toMinor(Number(penaltyRs) || 0) +
    toMinor(Number(surchargeRs) || 0) +
    toMinor(Number(cessRs) || 0);

  return (
    <div className="w-full space-y-3">
      {/* KPI strip */}
      <div className="sa-card overflow-hidden">
        <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-[var(--sa-border)]">
          <div className="p-3">
            <div className="text-[11.5px] font-semibold text-[var(--sa-muted)]">Total TDS / TCS Deducted</div>
            <div className="font-mono text-[17px] font-bold tabular-nums text-[var(--sa-text)] mt-0.5">
              {fmt(kpis.total)}
            </div>
            <div className="text-[11px] text-[var(--sa-muted)]">{allDeductions.length} entries</div>
          </div>
          <div className="p-3">
            <div className="text-[11.5px] font-semibold text-[var(--sa-muted)]">Deposited (Challan)</div>
            <div className="font-mono text-[17px] font-bold tabular-nums text-[var(--sa-success)] mt-0.5">
              {fmt(kpis.deposited)}
            </div>
            <div className="text-[11px] text-[var(--sa-muted)]">{challans.length} challans</div>
          </div>
          <div className="p-3">
            <div className="text-[11.5px] font-semibold text-[var(--sa-muted)]">Pending Deposit</div>
            <div className="font-mono text-[17px] font-bold tabular-nums text-[var(--sa-warning)] mt-0.5">
              {fmt(kpis.pending)}
            </div>
            <div className="text-[11px] text-[var(--sa-muted)]">{pendingDeductions.length} bills pending</div>
          </div>
          <div className="p-3">
            <div className="text-[11.5px] font-semibold text-[var(--sa-muted)]">Missing PAN (206AA)</div>
            <div
              className={`font-mono text-[17px] font-bold tabular-nums mt-0.5 ${
                kpis.missingPanCount > 0 ? 'text-[var(--sa-danger)]' : 'text-[var(--sa-text)]'
              }`}
            >
              {kpis.missingPanCount}
            </div>
            <div className="text-[11px] text-[var(--sa-muted)]">20% higher rate check</div>
          </div>
        </div>
      </div>

      {/* Sub-navigation bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--sa-surface-alt)] border border-[var(--sa-border-strong)] rounded-[3px] px-2">
        <div className="flex items-center gap-1 overflow-x-auto">
          {subTabBtn('summary', 'TDS Summary & Register', allDeductions.length)}
          {subTabBtn('challan', 'Challan ITNS-281', challans.length)}
          {subTabBtn('form26q', 'Form 26Q (Quarterly)')}
          {subTabBtn('rules', 'Threshold Rules', dataset.tdsSections.length)}
        </div>
        {notice && (
          <div className="text-[11.5px] font-medium text-[var(--sa-accent-text)] px-2 py-1">{notice}</div>
        )}
      </div>

      {/* TAB 1: SUMMARY & DEDUCTION REGISTER */}
      {tab === 'summary' && (
        <div className="space-y-3">
          <div className="sa-card overflow-x-auto">
            <div className="px-3 py-2 border-b border-[var(--sa-border)] flex items-center justify-between">
              <div className="flex items-center gap-2 text-[13px] font-bold text-[var(--sa-text-secondary)]">
                <Landmark className="w-4 h-4 text-[var(--sa-accent-text)]" />
                <span>Section-wise TDS / TCS Summary</span>
              </div>
            </div>
            <table className="w-full border-collapse text-[13px]">
              <thead>
                <tr className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] text-[var(--sa-text-secondary)]">
                  <th className="px-3 py-2 text-left font-bold">Code</th>
                  <th className="px-3 py-2 text-left font-bold">Section Name</th>
                  <th className="px-3 py-2 text-center font-bold">Nature</th>
                  <th className="px-3 py-2 text-right font-bold">Rate %</th>
                  <th className="px-3 py-2 text-right font-bold">Threshold</th>
                  <th className="px-3 py-2 text-right font-bold">Deducted</th>
                  <th className="px-3 py-2 text-right font-bold">Deposited</th>
                  <th className="px-3 py-2 text-right font-bold">Pending</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--sa-border)]">
                {dataset.tdsSections.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="p-8 text-center text-[var(--sa-muted)]">
                      No TDS / TCS sections configured yet.
                    </td>
                  </tr>
                ) : (
                  dataset.tdsSections.map((t) => {
                    const secRows = allDeductions.filter((d) => d.sectionId === t.id);
                    const ded = secRows.reduce((s, d) => s + d.tdsAmountPaise, 0);
                    const dep = secRows
                      .filter((d) => d.status === 'Deposited')
                      .reduce((s, d) => s + d.tdsAmountPaise, 0);
                    return (
                      <tr key={t.id} className="hover:bg-[var(--sa-surface-hover)]">
                        <td className="px-3 py-2 font-mono font-semibold">{t.code}</td>
                        <td className="px-3 py-2">{t.name}</td>
                        <td className="px-3 py-2 text-center">{t.nature}</td>
                        <td className="px-3 py-2 text-right font-mono">{t.ratePercent}%</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          {fmt(t.thresholdPaise)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums">
                          {fmt(ded)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-[var(--sa-success)] tabular-nums">
                          {fmt(dep)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-semibold text-[var(--sa-warning)] tabular-nums">
                          {fmt(Math.max(0, ded - dep))}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <div className="sa-card overflow-x-auto">
            <div className="px-3 py-2 border-b border-[var(--sa-border)] flex flex-wrap items-center justify-between gap-2">
              <div className="text-[13px] font-bold text-[var(--sa-text-secondary)]">
                TDS Deduction Register ({allDeductions.length} bills)
              </div>
              {pendingDeductions.length > 0 && (
                <button
                  type="button"
                  onClick={() => setTab('challan')}
                  className="sa-btn-primary text-[12px] py-1 px-2.5"
                >
                  Generate Challan ITNS-281 ({selectedPending.length})
                </button>
              )}
            </div>
            <table className="w-full border-collapse text-[12.5px]">
              <thead>
                <tr className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] text-[var(--sa-text-secondary)]">
                  <th className="px-2 py-2 text-center w-8">
                    <input
                      type="checkbox"
                      aria-label="Select all pending"
                      checked={
                        pendingDeductions.length > 0 &&
                        pendingDeductions.every((d) => selectedKeys.includes(d.key))
                      }
                      onChange={(e) =>
                        setSelectedKeys(e.target.checked ? pendingDeductions.map((d) => d.key) : [])
                      }
                    />
                  </th>
                  <th className="px-2.5 py-2 text-left font-bold">Date</th>
                  <th className="px-2.5 py-2 text-left font-bold">Voucher</th>
                  <th className="px-2.5 py-2 text-left font-bold">Deductee (Party)</th>
                  <th className="px-2.5 py-2 text-left font-bold">PAN</th>
                  <th className="px-2.5 py-2 text-left font-bold">Section</th>
                  <th className="px-2.5 py-2 text-right font-bold">Gross Base</th>
                  <th className="px-2.5 py-2 text-right font-bold">Rate %</th>
                  <th className="px-2.5 py-2 text-right font-bold">TDS Amt</th>
                  <th className="px-2.5 py-2 text-left font-bold">Due Date</th>
                  <th className="px-2.5 py-2 text-left font-bold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--sa-border)]">
                {allDeductions.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="p-8 text-center text-[var(--sa-muted)]">
                      No TDS deductions posted in this period yet. Enable <strong>Auto TDS</strong> on Purchase bills or tag TDS section on Journal/Payment entries.
                    </td>
                  </tr>
                ) : (
                  allDeductions.map((d) => (
                    <tr key={d.key} className="hover:bg-[var(--sa-surface-hover)]">
                      <td className="px-2 py-1.5 text-center">
                        {d.status === 'Pending' && (
                          <input
                            type="checkbox"
                            checked={selectedKeys.includes(d.key)}
                            onChange={() => toggleKey(d.key)}
                          />
                        )}
                      </td>
                      <td className="px-2.5 py-1.5 font-mono whitespace-nowrap">
                        {formatDateDisplay(d.date, company.dateFormat)}
                      </td>
                      <td className="px-2.5 py-1.5 font-mono whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onOpenVoucher(d.voucher)}
                          className="underline text-[var(--sa-navy)] dark:text-[var(--sa-accent-text)] cursor-pointer"
                        >
                          {d.voucherNo}
                        </button>
                      </td>
                      <td className="px-2.5 py-1.5 font-medium">{d.deducteeName}</td>
                      <td className="px-2.5 py-1.5 font-mono">
                        {d.missingPan ? (
                          <span className="inline-flex items-center gap-1 text-[var(--sa-danger)] text-[11.5px]">
                            <AlertTriangle className="w-3 h-3" /> Missing
                          </span>
                        ) : (
                          d.deducteePan
                        )}
                      </td>
                      <td className="px-2.5 py-1.5 font-mono font-semibold">{d.sectionCode}</td>
                      <td className="px-2.5 py-1.5 text-right font-mono tabular-nums">{fmt(d.baseAmountPaise)}</td>
                      <td className="px-2.5 py-1.5 text-right font-mono">{d.tdsRate}%</td>
                      <td className="px-2.5 py-1.5 text-right font-mono font-bold tabular-nums">{fmt(d.tdsAmountPaise)}</td>
                      <td className="px-2.5 py-1.5 font-mono whitespace-nowrap text-[var(--sa-muted)]">
                        {formatDateDisplay(d.dueDate, company.dateFormat)}
                      </td>
                      <td className="px-2.5 py-1.5 whitespace-nowrap">
                        {d.status === 'Deposited' ? (
                          <span className="inline-flex items-center gap-1 text-[var(--sa-success)] font-semibold text-[11.5px]">
                            <CheckCircle2 className="w-3.5 h-3.5" /> {d.challanNo}
                          </span>
                        ) : (
                          <span className="text-[var(--sa-warning)] font-semibold text-[11.5px]">Pending</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: CHALLAN ITNS-281 */}
      {tab === 'challan' && (
        <div className="space-y-3">
          <div className="sa-card p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-[14px] font-bold text-[var(--sa-navy)] dark:text-[var(--sa-accent-text)]">
                  Generate Income Tax Challan ITNS-281
                </h3>
                <p className="text-[11.5px] text-[var(--sa-muted)]">
                  {selectedPending.length} pending deduction(s) selected · Tax Total: <strong className="font-mono">{fmt(selectedPending.reduce((s, d) => s + d.tdsAmountPaise, 0))}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={handleGenerateChallan}
                disabled={selectedPending.length === 0}
                className="sa-btn-primary text-[12.5px] py-1.5 px-3 disabled:opacity-50"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Create ITNS-281 Challan</span>
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5 text-[12px]">
              <label className="space-y-1">
                <span className="text-[var(--sa-muted)] font-semibold">Quarter</span>
                <select
                  className="sa-input w-full"
                  value={challanQuarter}
                  onChange={(e) => setChallanQuarter(e.target.value as TdsQuarter)}
                >
                  <option value="Q1">Q1 (Apr–Jun)</option>
                  <option value="Q2">Q2 (Jul–Sep)</option>
                  <option value="Q3">Q3 (Oct–Dec)</option>
                  <option value="Q4">Q4 (Jan–Mar)</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[var(--sa-muted)] font-semibold">Major Head</span>
                <select
                  className="sa-input w-full font-mono"
                  value={majorHead}
                  onChange={(e) => setMajorHead(e.target.value as '0020' | '0021')}
                >
                  <option value="0021">0021 - Non-Company</option>
                  <option value="0020">0020 - Company</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[var(--sa-muted)] font-semibold">Minor Head</span>
                <select
                  className="sa-input w-full font-mono"
                  value={minorHead}
                  onChange={(e) => setMinorHead(e.target.value as '200' | '400')}
                >
                  <option value="200">200 - TDS Payable</option>
                  <option value="400">400 - Reg. Assessment</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[var(--sa-muted)] font-semibold">Deposit Date</span>
                <input
                  type="date"
                  className="sa-input w-full font-mono"
                  value={depositDate}
                  onChange={(e) => setDepositDate(e.target.value)}
                />
              </label>
              <label className="space-y-1">
                <span className="text-[var(--sa-muted)] font-semibold">BSR Code (7 digits)</span>
                <input
                  type="text"
                  maxLength={7}
                  placeholder="Optional"
                  className="sa-input w-full font-mono"
                  value={bsrCode}
                  onChange={(e) => setBsrCode(e.target.value)}
                />
              </label>
              <label className="space-y-1">
                <span className="text-[var(--sa-muted)] font-semibold">Challan Serial #</span>
                <input
                  type="text"
                  placeholder="Optional"
                  className="sa-input w-full font-mono"
                  value={bankChallanSerial}
                  onChange={(e) => setBankChallanSerial(e.target.value)}
                />
              </label>
              <label className="space-y-1">
                <span className="text-[var(--sa-muted)] font-semibold">Bank Name</span>
                <input
                  type="text"
                  placeholder="e.g. HDFC / SBI"
                  className="sa-input w-full"
                  value={bankName}
                  onChange={(e) => setBankName(e.target.value)}
                />
              </label>
              <label className="space-y-1">
                <span className="text-[var(--sa-muted)] font-semibold">Surcharge ({sym})</span>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  className="sa-input w-full font-mono text-right"
                  value={surchargeRs}
                  onChange={(e) => setSurchargeRs(e.target.value)}
                />
              </label>
              <label className="space-y-1">
                <span className="text-[var(--sa-muted)] font-semibold">Edu. Cess ({sym})</span>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  className="sa-input w-full font-mono text-right"
                  value={cessRs}
                  onChange={(e) => setCessRs(e.target.value)}
                />
              </label>
              <label className="space-y-1">
                <span className="text-[var(--sa-muted)] font-semibold">Interest 201(1A) ({sym})</span>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  className="sa-input w-full font-mono text-right"
                  value={interestRs}
                  onChange={(e) => setInterestRs(e.target.value)}
                />
              </label>
              <label className="space-y-1">
                <span className="text-[var(--sa-muted)] font-semibold">Late Fee 234E ({sym})</span>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  className="sa-input w-full font-mono text-right"
                  value={penaltyRs}
                  onChange={(e) => setPenaltyRs(e.target.value)}
                />
              </label>
              <div className="space-y-1">
                <span className="text-[var(--sa-muted)] font-semibold block">Challan Total</span>
                <div className="h-[30px] px-2 flex items-center justify-end rounded-[2px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface-alt)] font-mono font-bold">
                  {fmt(challanPreviewTotal)}
                </div>
              </div>
            </div>
          </div>

          {/* Saved Challans List */}
          <div className="sa-card overflow-x-auto">
            <div className="px-3 py-2 border-b border-[var(--sa-border)] text-[13px] font-bold text-[var(--sa-text-secondary)]">
              Saved ITNS-281 Challans ({challans.length})
            </div>
            <table className="w-full border-collapse text-[12.5px]">
              <thead>
                <tr className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] text-[var(--sa-text-secondary)]">
                  <th className="px-3 py-2 text-left font-bold">Challan #</th>
                  <th className="px-3 py-2 text-left font-bold">FY / Qtr</th>
                  <th className="px-3 py-2 text-left font-bold">Section(s)</th>
                  <th className="px-3 py-2 text-center font-bold">Major/Minor</th>
                  <th className="px-3 py-2 text-left font-bold">BSR / Serial</th>
                  <th className="px-3 py-2 text-right font-bold">Total</th>
                  <th className="px-3 py-2 text-left font-bold">Status</th>
                  <th className="px-3 py-2 text-right font-bold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--sa-border)]">
                {challans.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="p-8 text-center text-[var(--sa-muted)]">
                      No ITNS-281 challans generated yet.
                    </td>
                  </tr>
                ) : (
                  challans.map((ch) => (
                    <tr key={ch.id} className="hover:bg-[var(--sa-surface-hover)]">
                      <td className="px-3 py-2 font-mono font-semibold">{ch.challanNo}</td>
                      <td className="px-3 py-2 font-mono">
                        {ch.fyLabel} · {ch.quarter}
                      </td>
                      <td className="px-3 py-2 font-mono">{ch.sectionCode}</td>
                      <td className="px-3 py-2 text-center font-mono">
                        {ch.majorHead}/{ch.minorHead}
                      </td>
                      <td className="px-3 py-2 font-mono text-[11.5px]">
                        {depositEditId === ch.id ? (
                          <div className="flex flex-wrap gap-1 items-center">
                            <input
                              type="text"
                              placeholder="BSR"
                              value={editBsr}
                              onChange={(e) => setEditBsr(e.target.value)}
                              className="sa-input w-20 py-0.5 text-[11px] font-mono"
                            />
                            <input
                              type="text"
                              placeholder="Serial"
                              value={editSerial}
                              onChange={(e) => setEditSerial(e.target.value)}
                              className="sa-input w-20 py-0.5 text-[11px] font-mono"
                            />
                            <input
                              type="date"
                              value={editDepDate}
                              onChange={(e) => setEditDepDate(e.target.value)}
                              className="sa-input w-28 py-0.5 text-[11px] font-mono"
                            />
                            <button
                              type="button"
                              onClick={() => handleMarkDeposited(ch.id)}
                              className="sa-btn-primary py-0.5 px-2 text-[11px]"
                            >
                              Save
                            </button>
                          </div>
                        ) : ch.bsrCode || ch.bankChallanSerial ? (
                          `${ch.bsrCode || '—'} / ${ch.bankChallanSerial || '—'}`
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-3 py-2 text-right font-mono font-bold tabular-nums">
                        {fmt(ch.totalPaise)}
                      </td>
                      <td className="px-3 py-2">
                        {ch.status === 'Deposited' ? (
                          <span className="text-[var(--sa-success)] font-semibold">Deposited</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setDepositEditId(ch.id);
                              setEditBsr(ch.bsrCode || '');
                              setEditSerial(ch.bankChallanSerial || '');
                              setEditDepDate(ch.depositDate || depositDate);
                            }}
                            className="underline text-[var(--sa-warning)] font-semibold cursor-pointer"
                          >
                            Mark Deposited
                          </button>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setPreviewChallan(ch)}
                          className="sa-btn py-1 px-2 text-[11.5px] mr-1"
                        >
                          <Printer className="w-3 h-3" />
                          <span>Print</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteChallan(ch.id)}
                          className="sa-btn py-1 px-2 text-[11.5px] text-[var(--sa-danger)]"
                          title="Delete challan"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Printable ITNS-281 Challan Sheet */}
          {previewChallan && (
            <div className="sa-card p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="text-[13px] font-bold text-[var(--sa-navy)] dark:text-[var(--sa-accent-text)]">
                  Printable Preview: {previewChallan.challanNo}
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      printElementHtml(challanPrintRef.current, `Challan ITNS-281 - ${previewChallan.challanNo}`)
                    }
                    className="sa-btn-primary text-[12px] py-1 px-2.5"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Print / Save PDF</span>
                  </button>
                  <button type="button" onClick={() => setPreviewChallan(null)} className="sa-btn text-[12px] py-1 px-2.5">
                    Close Preview
                  </button>
                </div>
              </div>

              <div ref={challanPrintRef} className="bg-white text-slate-900 border-2 border-slate-900 p-4 text-[11.5px] font-sans">
                <div className="flex justify-between items-start border-b-2 border-slate-900 pb-2 mb-3">
                  <div>
                    <div className="text-[15px] font-extrabold tracking-tight uppercase">CHALLAN NO. / ITNS 281</div>
                    <div className="text-[10.5px] text-slate-700">
                      Tax Applicable: <strong>{previewChallan.majorHead === '0020' ? '(0020) Company Deductees' : '(0021) Non-Company Deductees'}</strong>
                    </div>
                  </div>
                  <div className="text-right font-mono text-[10.5px]">
                    <div><strong>Ref:</strong> {previewChallan.challanNo}</div>
                    <div><strong>Assessment Year:</strong> {previewChallan.assessmentYear}</div>
                    <div><strong>FY:</strong> {previewChallan.fyLabel} ({previewChallan.quarter})</div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 mb-3">
                  <div className="border border-slate-400 p-2 space-y-1">
                    <div><strong>TAN:</strong> <span className="font-mono">{deductor.tan.toUpperCase() || '____________'}</span></div>
                    <div><strong>PAN:</strong> <span className="font-mono">{(company.pan || '').toUpperCase() || '____________'}</span></div>
                    <div><strong>Deductor Name:</strong> {company.mailingName || company.name}</div>
                    <div><strong>Address:</strong> {[company.address, company.city, company.state, company.pinCode].filter(Boolean).join(', ') || '—'}</div>
                  </div>
                  <div className="border border-slate-400 p-2 space-y-1">
                    <div><strong>Type of Payment (Minor Head):</strong> ({previewChallan.minorHead}) {previewChallan.minorHead === '200' ? 'TDS/TCS Payable by Taxpayer' : 'TDS/TCS Regular Assessment'}</div>
                    <div><strong>Nature of Payment (Section):</strong> {previewChallan.sectionCode} — {previewChallan.natureOfPayment}</div>
                    <div><strong>Bank / BSR Code:</strong> {previewChallan.bankName || '—'} / <span className="font-mono">{previewChallan.bsrCode || '_______'}</span></div>
                    <div><strong>Challan Serial / Date:</strong> <span className="font-mono">{previewChallan.bankChallanSerial || '_______'}</span> · {formatDateDisplay(previewChallan.depositDate, company.dateFormat)}</div>
                  </div>
                </div>

                <table className="w-full border-collapse border border-slate-900 mb-3 text-[11.5px]">
                  <thead>
                    <tr className="bg-slate-100">
                      <th className="border border-slate-900 px-2 py-1 text-left">Details of Payments</th>
                      <th className="border border-slate-900 px-2 py-1 text-right w-40">Amount ({sym})</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td className="border border-slate-400 px-2 py-1">Income Tax (TDS / TCS)</td>
                      <td className="border border-slate-400 px-2 py-1 text-right font-mono">{fmt(previewChallan.taxPaise)}</td>
                    </tr>
                    <tr>
                      <td className="border border-slate-400 px-2 py-1">Surcharge</td>
                      <td className="border border-slate-400 px-2 py-1 text-right font-mono">{fmt(previewChallan.surchargePaise)}</td>
                    </tr>
                    <tr>
                      <td className="border border-slate-400 px-2 py-1">Health &amp; Education Cess</td>
                      <td className="border border-slate-400 px-2 py-1 text-right font-mono">{fmt(previewChallan.cessPaise)}</td>
                    </tr>
                    <tr>
                      <td className="border border-slate-400 px-2 py-1">Interest u/s 201(1A)</td>
                      <td className="border border-slate-400 px-2 py-1 text-right font-mono">{fmt(previewChallan.interestPaise)}</td>
                    </tr>
                    <tr>
                      <td className="border border-slate-400 px-2 py-1">Late Fee / Penalty u/s 234E</td>
                      <td className="border border-slate-400 px-2 py-1 text-right font-mono">{fmt(previewChallan.penaltyPaise)}</td>
                    </tr>
                    <tr className="bg-slate-100 font-bold">
                      <td className="border border-slate-900 px-2 py-1.5">TOTAL</td>
                      <td className="border border-slate-900 px-2 py-1.5 text-right font-mono">{fmt(previewChallan.totalPaise)}</td>
                    </tr>
                  </tbody>
                </table>

                <div className="mb-3">
                  <strong>Amount in Words:</strong> {numberToWordsINR(previewChallan.totalPaise)}
                </div>

                {previewChallan.deductions.length > 0 && (
                  <div className="mb-3">
                    <div className="font-bold text-[10.5px] uppercase mb-1">Linked Deductee Bills ({previewChallan.deductions.length})</div>
                    <table className="w-full border-collapse border border-slate-400 text-[10px]">
                      <thead>
                        <tr className="bg-slate-50">
                          <th className="border border-slate-400 px-1.5 py-0.5 text-left">Voucher</th>
                          <th className="border border-slate-400 px-1.5 py-0.5 text-left">Deductee</th>
                          <th className="border border-slate-400 px-1.5 py-0.5 text-left">PAN</th>
                          <th className="border border-slate-400 px-1.5 py-0.5 text-left">Sec</th>
                          <th className="border border-slate-400 px-1.5 py-0.5 text-right">TDS</th>
                        </tr>
                      </thead>
                      <tbody>
                        {previewChallan.deductions.map((d) => (
                          <tr key={d.key}>
                            <td className="border border-slate-400 px-1.5 py-0.5 font-mono">{d.voucherNo}</td>
                            <td className="border border-slate-400 px-1.5 py-0.5">{d.deducteeName}</td>
                            <td className="border border-slate-400 px-1.5 py-0.5 font-mono">{d.pan || 'MISSING'}</td>
                            <td className="border border-slate-400 px-1.5 py-0.5 font-mono">{d.sectionCode}</td>
                            <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono">{fmt(d.tdsPaise)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                <div className="flex justify-between pt-6 text-[10.5px] text-slate-600">
                  <span>Bank Stamp / Authorised Cashier</span>
                  <span>For {company.mailingName || company.name} (Authorised Signatory)</span>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: FORM 26Q QUARTERLY RETURN */}
      {tab === 'form26q' && (
        <div className="space-y-3">
          <div className="sa-card p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  className="sa-input font-semibold"
                  value={q26Filter}
                  onChange={(e) => setQ26Filter(e.target.value as TdsQuarter | 'ALL')}
                >
                  <option value="ALL">Full FY {fyInfo.fyLabel}</option>
                  <option value="Q1">Q1 (Apr–Jun)</option>
                  <option value="Q2">Q2 (Jul–Sep)</option>
                  <option value="Q3">Q3 (Oct–Dec)</option>
                  <option value="Q4">Q4 (Jan–Mar)</option>
                </select>
                <span className="text-[12px] text-[var(--sa-muted)]">
                  AY {fyInfo.assessmentYear} · {active26QBounds.label}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    printElementHtml(form26qPrintRef.current, `Form 26Q - ${company.name} - ${active26QBounds.label}`)
                  }
                  className="sa-btn text-[12px] py-1 px-2.5"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print 26Q</span>
                </button>
                <button
                  type="button"
                  onClick={handleExport26QExcel}
                  className="sa-btn text-[12px] py-1 px-2.5"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>Excel (.xlsx)</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownload26QTxt}
                  className="sa-btn-primary text-[12px] py-1 px-2.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download 26Q (.txt)</span>
                </button>
              </div>
            </div>

            {/* Deductor TAN/Details */}
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 pt-2 border-t border-[var(--sa-border)] text-[12px]">
              <label className="space-y-1">
                <span className="text-[var(--sa-muted)] font-semibold">Deductor TAN (10 chars)</span>
                <input
                  type="text"
                  maxLength={10}
                  placeholder="ABCD12345E"
                  className="sa-input w-full font-mono uppercase"
                  value={deductor.tan}
                  onChange={(e) => handlePersistDeductor({ tan: e.target.value.toUpperCase() })}
                />
              </label>
              <label className="space-y-1">
                <span className="text-[var(--sa-muted)] font-semibold">Category</span>
                <select
                  className="sa-input w-full"
                  value={deductor.deductorCategory}
                  onChange={(e) =>
                    handlePersistDeductor({
                      deductorCategory: e.target.value as TdsDeductorMeta['deductorCategory'],
                    })
                  }
                >
                  <option value="Company">Company</option>
                  <option value="Firm / LLP">Firm / LLP</option>
                  <option value="Individual / HUF">Individual / HUF</option>
                  <option value="Other">Other</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[var(--sa-muted)] font-semibold">Responsible Person</span>
                <input
                  type="text"
                  placeholder="Full Name"
                  className="sa-input w-full"
                  value={deductor.responsiblePerson}
                  onChange={(e) => handlePersistDeductor({ responsiblePerson: e.target.value })}
                />
              </label>
              <label className="space-y-1">
                <span className="text-[var(--sa-muted)] font-semibold">Designation</span>
                <input
                  type="text"
                  placeholder="Director / Partner"
                  className="sa-input w-full"
                  value={deductor.designation}
                  onChange={(e) => handlePersistDeductor({ designation: e.target.value })}
                />
              </label>
            </div>
          </div>

          <div ref={form26qPrintRef} className="space-y-3 bg-white dark:bg-[var(--sa-surface)] p-3.5 sa-card">
            <div className="border-b border-[var(--sa-border-strong)] pb-2 flex flex-wrap justify-between gap-2">
              <div>
                <div className="font-bold text-[14px] text-[var(--sa-navy)] dark:text-[var(--sa-accent-text)]">
                  Form No. 26Q — Quarterly Statement of Deduction of Tax at Source
                </div>
                <div className="text-[11.5px] text-[var(--sa-muted)]">
                  {company.mailingName || company.name} · TAN: <span className="font-mono">{deductor.tan || 'PENDING'}</span> · PAN: <span className="font-mono">{company.pan || 'PENDING'}</span>
                </div>
              </div>
              <div className="text-right font-mono text-[11.5px]">
                <div>FY: {fyInfo.fyLabel} · AY: {fyInfo.assessmentYear}</div>
                <div>Period: {active26QBounds.label}</div>
              </div>
            </div>

            {/* Part A: Challan Details */}
            <div>
              <div className="text-[12.5px] font-bold text-[var(--sa-text-secondary)] mb-1.5">
                Annexure I — Challan Details (CD) ({form26qChallans.length})
              </div>
              <div className="overflow-x-auto border border-[var(--sa-border)]">
                <table className="w-full border-collapse text-[12px]">
                  <thead>
                    <tr className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border)]">
                      <th className="px-2 py-1.5 text-center w-8">#</th>
                      <th className="px-2 py-1.5 text-left">Challan No</th>
                      <th className="px-2 py-1.5 text-left">Section</th>
                      <th className="px-2 py-1.5 text-left">BSR Code</th>
                      <th className="px-2 py-1.5 text-left">Deposit Date</th>
                      <th className="px-2 py-1.5 text-right">TDS Tax</th>
                      <th className="px-2 py-1.5 text-right">Int / Fee</th>
                      <th className="px-2 py-1.5 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--sa-border)]">
                    {form26qChallans.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="p-4 text-center text-[var(--sa-muted)]">
                          No challans recorded for {active26QBounds.label}.
                        </td>
                      </tr>
                    ) : (
                      form26qChallans.map((c, idx) => (
                        <tr key={c.id}>
                          <td className="px-2 py-1.5 text-center font-mono">{idx + 1}</td>
                          <td className="px-2 py-1.5 font-mono">{c.bankChallanSerial || c.challanNo}</td>
                          <td className="px-2 py-1.5 font-mono">{c.sectionCode}</td>
                          <td className="px-2 py-1.5 font-mono">{c.bsrCode || 'PENDING'}</td>
                          <td className="px-2 py-1.5 font-mono">{formatDateDisplay(c.depositDate, company.dateFormat)}</td>
                          <td className="px-2 py-1.5 text-right font-mono">{fmt(c.taxPaise)}</td>
                          <td className="px-2 py-1.5 text-right font-mono">{fmt(c.interestPaise + c.penaltyPaise)}</td>
                          <td className="px-2 py-1.5 text-right font-mono font-bold">{fmt(c.totalPaise)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Part B: Deductee Details */}
            <div>
              <div className="text-[12.5px] font-bold text-[var(--sa-text-secondary)] mb-1.5">
                Annexure II — Deductee Details (DD) ({form26qDeductions.length})
              </div>
              <div className="overflow-x-auto border border-[var(--sa-border)]">
                <table className="w-full border-collapse text-[12px]">
                  <thead>
                    <tr className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border)]">
                      <th className="px-2 py-1.5 text-center w-8">#</th>
                      <th className="px-2 py-1.5 text-left">Deductee Name</th>
                      <th className="px-2 py-1.5 text-left">PAN</th>
                      <th className="px-2 py-1.5 text-left">Section</th>
                      <th className="px-2 py-1.5 text-left">Date</th>
                      <th className="px-2 py-1.5 text-right">Amount Paid</th>
                      <th className="px-2 py-1.5 text-right">Rate %</th>
                      <th className="px-2 py-1.5 text-right">TDS</th>
                      <th className="px-2 py-1.5 text-left">Challan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--sa-border)]">
                    {form26qDeductions.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="p-4 text-center text-[var(--sa-muted)]">
                          No TDS deductee entries in {active26QBounds.label}.
                        </td>
                      </tr>
                    ) : (
                      form26qDeductions.map((d, idx) => (
                        <tr key={d.key}>
                          <td className="px-2 py-1.5 text-center font-mono">{idx + 1}</td>
                          <td className="px-2 py-1.5 font-medium">{d.deducteeName}</td>
                          <td className="px-2 py-1.5 font-mono">
                            {d.missingPan ? (
                              <span className="text-[var(--sa-danger)] font-semibold">PANNOTAVBL</span>
                            ) : (
                              d.deducteePan
                            )}
                          </td>
                          <td className="px-2 py-1.5 font-mono">{d.sectionCode}</td>
                          <td className="px-2 py-1.5 font-mono">{formatDateDisplay(d.date, company.dateFormat)}</td>
                          <td className="px-2 py-1.5 text-right font-mono">{fmt(d.baseAmountPaise)}</td>
                          <td className="px-2 py-1.5 text-right font-mono">{d.tdsRate}%</td>
                          <td className="px-2 py-1.5 text-right font-mono font-bold">{fmt(d.tdsAmountPaise)}</td>
                          <td className="px-2 py-1.5 font-mono text-[11px]">{d.challanNo || 'Pending'}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: THRESHOLD RULES */}
      {tab === 'rules' && (
        <div className="sa-card overflow-x-auto">
          <div className="px-3 py-2.5 border-b border-[var(--sa-border)] text-[12.5px] text-[var(--sa-muted)]">
            When a party ledger has <strong>TDS Applicable</strong> checked (with a default Section) in Masters, Purchase bills automatically check both single-bill and FY aggregate thresholds (excluding GST per CBDT Circular 23/2017). Missing PAN triggers the Section 206AA higher rate (20%).
          </div>
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] text-[var(--sa-text-secondary)]">
                <th className="px-3 py-2 text-left font-bold">Section</th>
                <th className="px-3 py-2 text-left font-bold">Payment Nature</th>
                <th className="px-3 py-2 text-right font-bold">Rate %</th>
                <th className="px-3 py-2 text-right font-bold">Single Bill Limit</th>
                <th className="px-3 py-2 text-right font-bold">FY Aggregate Limit</th>
                <th className="px-3 py-2 text-left font-bold">No-PAN Rate (206AA)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--sa-border)]">
              {dataset.tdsSections.map((t) => {
                const agg = getAggregateThresholdPaise(t);
                return (
                  <tr key={t.id} className="hover:bg-[var(--sa-surface-hover)]">
                    <td className="px-3 py-2 font-mono font-bold">{t.code}</td>
                    <td className="px-3 py-2">{t.name}</td>
                    <td className="px-3 py-2 text-right font-mono">{t.ratePercent}%</td>
                    <td className="px-3 py-2 text-right font-mono">{fmt(t.thresholdPaise)}</td>
                    <td className="px-3 py-2 text-right font-mono">{fmt(agg)}</td>
                    <td className="px-3 py-2 font-mono">
                      {t.nature === 'TDS' ? `${Math.max(t.ratePercent, 20)}%` : `${t.ratePercent}%`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
