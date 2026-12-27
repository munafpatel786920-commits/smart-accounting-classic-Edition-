import { useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Download,
  ExternalLink,
  FileArchive,
  FileText,
  Landmark,
  Paperclip,
  Printer,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import type { Company, CompanyDataset, Voucher } from '../types/accounting';
import { computeGstSummary, isPostingVoucher } from '../utils/accountingEngine';
import { exportJsonFile, exportRowsToExcel, printElementHtml } from '../utils/exportUtils';
import { formatDateDisplay, formatMoney, numberToWordsINR } from '../utils/money';
import { TdsCompliancePanel } from './TdsCompliancePanel';

type StatTab = 'gst_annual' | 'tds_returns' | 'payroll_statutory' | 'attachments';

interface VoucherAttachment {
  id: string;
  voucherId: string;
  voucherNo: string;
  voucherType: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  dataUrl?: string;
  externalUrl?: string;
  uploadedAt: string;
}

interface StatutoryUtilitiesScreenProps {
  company: Company;
  dataset: CompanyDataset;
  fromDate: string;
  toDate: string;
  onOpenVoucher: (v: Voucher) => void;
  onBack: () => void;
}

const ATT_KEY = 'sa_vch_attachments_v1_';

function loadAttachments(companyId: string): VoucherAttachment[] {
  try {
    const raw = localStorage.getItem(`${ATT_KEY}${companyId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveAttachments(companyId: string, list: VoucherAttachment[]): boolean {
  try {
    localStorage.setItem(`${ATT_KEY}${companyId}`, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

function triggerTextDownload(filename: string, content: string) {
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

export function StatutoryUtilitiesScreen({
  company,
  dataset,
  fromDate,
  toDate,
  onOpenVoucher,
  onBack,
}: StatutoryUtilitiesScreenProps) {
  const [tab, setTab] = useState<StatTab>('gst_annual');
  const [gstSub, setGstSub] = useState<'gstr9' | 'cmp08' | 'gstr4'>('gstr9');
  const [compRate, setCompRate] = useState<number>(1);
  const [payMonth, setPayMonth] = useState<string>('all');
  const [selectedEmpId, setSelectedEmpId] = useState<string>(dataset.employees[0]?.id || '');
  const [docMode, setDocMode] = useState<'payslip' | 'form16'>('payslip');
  const payslipRef = useRef<HTMLDivElement>(null);

  // Attachments state
  const [attachments, setAttachments] = useState<VoucherAttachment[]>(() =>
    loadAttachments(company.id)
  );
  const [attSearch, setAttSearch] = useState('');
  const [selectedVchId, setSelectedVchId] = useState<string>('');
  const [extUrl, setExtUrl] = useState('');
  const [extName, setExtName] = useState('');
  const [attMsg, setAttMsg] = useState('');

  const sym = company.currencySymbol || '₹';
  const dec = company.decimalPlaces ?? 2;
  const fmt = (p: number) => formatMoney(p, { symbol: sym, decimals: dec, showZero: true });
  const pFrom = fromDate || company.fyStart;
  const pTo = toDate || company.fyEnd;

  // --- 1. GSTR-9 / CMP-08 / GSTR-4 ---
  const gstAnnual = useMemo(
    () => computeGstSummary(dataset, pFrom, pTo),
    [dataset, pFrom, pTo]
  );

  const quarters = useMemo(() => {
    const yrStart = Number((company.fyStart || '2024-04-01').slice(0, 4)) || new Date().getFullYear();
    const defs = [
      { label: 'Q1 (Apr–Jun)', from: `${yrStart}-04-01`, to: `${yrStart}-06-30` },
      { label: 'Q2 (Jul–Sep)', from: `${yrStart}-07-01`, to: `${yrStart}-09-30` },
      { label: 'Q3 (Oct–Dec)', from: `${yrStart}-10-01`, to: `${yrStart}-12-31` },
      { label: 'Q4 (Jan–Mar)', from: `${yrStart + 1}-01-01`, to: `${yrStart + 1}-03-31` },
    ];
    return defs.map((d) => {
      const salesVchs = dataset.vouchers.filter(
        (v) => isPostingVoucher(v) && v.voucherType === 'Sales' && v.date >= d.from && v.date <= d.to
      );
      const purchVchs = dataset.vouchers.filter(
        (v) => isPostingVoucher(v) && v.voucherType === 'Purchase' && v.date >= d.from && v.date <= d.to
      );
      const turnover = salesVchs.reduce((s, v) => s + (v.taxableTotalPaise || v.totalDebitPaise || 0), 0);
      const purchases = purchVchs.reduce((s, v) => s + (v.taxableTotalPaise || v.totalDebitPaise || 0), 0);
      const taxTotal = Math.round((turnover * compRate) / 100);
      return {
        ...d,
        turnover,
        purchases,
        cgst: Math.round(taxTotal / 2),
        sgst: taxTotal - Math.round(taxTotal / 2),
        taxTotal,
        bills: salesVchs.length,
      };
    });
  }, [dataset.vouchers, company.fyStart, compRate]);

  const handleExportGstJson = () => {
    exportJsonFile(
      {
        returnType: gstSub.toUpperCase(),
        gstin: company.gstin || '',
        legalName: company.name,
        period: { from: pFrom, to: pTo },
        annualSummary: {
          outputTaxable: gstAnnual.outputTaxable / 100,
          outputCgst: gstAnnual.outputCgst / 100,
          outputSgst: gstAnnual.outputSgst / 100,
          outputIgst: gstAnnual.outputIgst / 100,
          inputTaxable: gstAnnual.inputTaxable / 100,
          inputItcTotal: gstAnnual.inputTotalItc / 100,
          netCashPayable: gstAnnual.netTotalPayable / 100,
        },
        compositionRatePercent: compRate,
        quarters: quarters.map((q) => ({
          quarter: q.label,
          turnover: q.turnover / 100,
          cgst: q.cgst / 100,
          sgst: q.sgst / 100,
          totalTax: q.taxTotal / 100,
        })),
      },
      `${company.name}_${gstSub.toUpperCase()}_Draft.json`
    );
  };

  // --- 2. PAYROLL STATUTORY EXPORTS ---
  const monthsAvailable = useMemo(
    () => Array.from(new Set(dataset.payrollRecords.map((r) => r.month))).sort().reverse(),
    [dataset.payrollRecords]
  );

  const filteredPayroll = useMemo(
    () =>
      dataset.payrollRecords.filter((r) => payMonth === 'all' || r.month === payMonth),
    [dataset.payrollRecords, payMonth]
  );

  const empById = useMemo(
    () => new Map(dataset.employees.map((e) => [e.id, e])),
    [dataset.employees]
  );

  const handleDownloadPfEcr = () => {
    const lines = filteredPayroll.map((r) => {
      const emp = empById.get(r.employeeId);
      const uan = (emp?.uan || '100000000000').replace(/\s+/g, '');
      const gross = Math.round(r.grossPaise / 100);
      const epfWages = Math.min(15000, Math.round(r.basicPaise / 100));
      const eeEpf = Math.round(r.pfPaise / 100);
      const erEps = Math.round((epfWages * 8.33) / 100);
      const erDiff = Math.max(0, eeEpf - erEps);
      const ncpDays = Math.max(0, r.totalDays - r.daysPresent);
      return [
        uan,
        emp?.name || r.employeeName,
        gross,
        epfWages,
        epfWages,
        epfWages,
        eeEpf,
        erEps,
        erDiff,
        ncpDays,
        0,
      ].join('#~#');
    });
    const content = lines.join('\n');
    triggerTextDownload(
      `${company.name.replace(/\s+/g, '_')}_PF_ECR_${payMonth}.txt`,
      content || 'No payroll records found for selected month.'
    );
  };

  const handleExportEsiExcel = () => {
    exportRowsToExcel(
      filteredPayroll.map((r) => {
        const emp = empById.get(r.employeeId);
        const gross = r.grossPaise / 100;
        const eeEsi = r.esiPaise / 100;
        const erEsi = Math.round(gross * 3.25) / 100;
        return {
          Month: r.month,
          IP_No: emp?.esiNo || '',
          EmployeeName: r.employeeName,
          DaysPresent: r.daysPresent,
          GrossWages: gross,
          EmployeeESI_0_75: eeEsi,
          EmployerESI_3_25: erEsi,
          TotalESI: Number((eeEsi + erEsi).toFixed(2)),
        };
      }),
      'ESIReturn',
      `${company.name}_ESI_Return_${payMonth}`
    );
  };

  const activeEmployee = empById.get(selectedEmpId) || dataset.employees[0];
  const empPayrollHistory = useMemo(
    () =>
      activeEmployee
        ? dataset.payrollRecords
            .filter((r) => r.employeeId === activeEmployee.id)
            .sort((a, b) => (b.month || '').localeCompare(a.month || '') || (b.date || '').localeCompare(a.date || ''))
        : [],
    [activeEmployee, dataset.payrollRecords]
  );
  const latestSlip =
    (payMonth !== 'all' ? empPayrollHistory.find((r) => r.month === payMonth) : undefined) ||
    empPayrollHistory[0];
  const annualTotals = empPayrollHistory.reduce(
    (a, r) => ({
      gross: a.gross + r.grossPaise,
      pf: a.pf + r.pfPaise,
      pt: a.pt + r.ptPaise,
      tds: a.tds + r.tdsPaise,
      net: a.net + r.netPayPaise,
    }),
    { gross: 0, pf: 0, pt: 0, tds: 0, net: 0 }
  );

  // --- 3. VOUCHER ATTACHMENTS ---
  const filteredVouchersForAtt = useMemo(() => {
    const q = attSearch.trim().toLowerCase();
    return dataset.vouchers
      .filter((v) => !v.isCancelled)
      .filter(
        (v) =>
          !q ||
          v.voucherNo.toLowerCase().includes(q) ||
          v.voucherType.toLowerCase().includes(q) ||
          (v.partyLedgerName || '').toLowerCase().includes(q)
      )
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [dataset.vouchers, attSearch]);

  const activeAttVoucher =
    filteredVouchersForAtt.find((v) => v.id === selectedVchId) || filteredVouchersForAtt[0];

  const activeVchAttachments = activeAttVoucher
    ? attachments.filter((a) => a.voucherId === activeAttVoucher.id)
    : [];

  const handleFileUpload = (file: File) => {
    if (!activeAttVoucher) return;
    if (file.size > 1.5 * 1024 * 1024) {
      setAttMsg('File too large for local storage (max 1.5 MB). Use a Google Drive / Cloud link instead.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const rec: VoucherAttachment = {
        id: `att_${Date.now()}`,
        voucherId: activeAttVoucher.id,
        voucherNo: activeAttVoucher.voucherNo,
        voucherType: activeAttVoucher.voucherType,
        name: file.name,
        mimeType: file.type || 'application/octet-stream',
        sizeBytes: file.size,
        dataUrl,
        uploadedAt: new Date().toISOString(),
      };
      const next = [rec, ...attachments];
      if (!saveAttachments(company.id, next)) {
        setAttMsg('Browser storage limit reached. Remove older attachments or attach an external link instead.');
        return;
      }
      setAttachments(next);
      setAttMsg(`Attached "${file.name}" to ${activeAttVoucher.voucherType} #${activeAttVoucher.voucherNo}.`);
    };
    reader.readAsDataURL(file);
  };

  const handleAddExternalLink = () => {
    if (!activeAttVoucher || !extUrl.trim()) return;
    const safeUrl = extUrl.trim().startsWith('http://') || extUrl.trim().startsWith('https://')
      ? extUrl.trim()
      : `https://${extUrl.trim()}`;
    const rec: VoucherAttachment = {
      id: `att_${Date.now()}`,
      voucherId: activeAttVoucher.id,
      voucherNo: activeAttVoucher.voucherNo,
      voucherType: activeAttVoucher.voucherType,
      name: extName.trim() || 'Linked Bill / Receipt',
      mimeType: 'text/uri-list',
      sizeBytes: 0,
      externalUrl: safeUrl,
      uploadedAt: new Date().toISOString(),
    };
    const next = [rec, ...attachments];
    if (!saveAttachments(company.id, next)) {
      setAttMsg('Browser storage limit reached. Remove older attachments to save new links.');
      return;
    }
    setAttachments(next);
    setExtUrl('');
    setExtName('');
    setAttMsg(`Linked bill URL to ${activeAttVoucher.voucherType} #${activeAttVoucher.voucherNo}.`);
  };

  const handleRemoveAttachment = (id: string) => {
    const next = attachments.filter((a) => a.id !== id);
    if (!saveAttachments(company.id, next)) {
      setAttMsg('Could not update saved attachments in browser storage.');
      return;
    }
    setAttachments(next);
  };

  const tabBtn = (id: StatTab, label: string, icon: React.ReactNode) => (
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
              Statutory Returns &amp; Voucher Attachments
            </h1>
            <p className="text-[11px] text-[var(--sa-muted)] truncate">
              {company.name} · GSTR-9 / CMP-08 / GSTR-4 · TDS ITNS-281 / Form 26Q · PF ECR / ESI / Form 16 · Bill Attachments
            </p>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="px-3 bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] flex items-center gap-1 overflow-x-auto shrink-0">
        {tabBtn('gst_annual', 'GSTR-9 / GSTR-4 / CMP-08', <Landmark className="w-3.5 h-3.5" />)}
        {tabBtn('tds_returns', 'TDS (ITNS-281 / Form 26Q)', <FileText className="w-3.5 h-3.5" />)}
        {tabBtn('payroll_statutory', 'Payroll (PF ECR, ESI, Form 16)', <FileArchive className="w-3.5 h-3.5" />)}
        {tabBtn('attachments', `Bill Attachments (${attachments.length})`, <Paperclip className="w-3.5 h-3.5" />)}
      </div>

      {/* Content */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-3.5">
        {tab === 'tds_returns' && (
          <TdsCompliancePanel
            company={company}
            dataset={dataset}
            fromDate={pFrom}
            toDate={pTo}
            initialTab="challan"
            onOpenVoucher={onOpenVoucher}
          />
        )}
        {/* TAB 1: GST ANNUAL & COMPOSITION */}
        {tab === 'gst_annual' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                {[
                  { id: 'gstr9', label: 'GSTR-9 (Annual Summary)' },
                  { id: 'cmp08', label: 'CMP-08 (Quarterly)' },
                  { id: 'gstr4', label: 'GSTR-4 (Annual Comp.)' },
                ].map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setGstSub(s.id as typeof gstSub)}
                    className={`px-2.5 py-1 text-[12px] font-semibold rounded-[2px] border cursor-pointer ${
                      gstSub === s.id
                        ? 'bg-[var(--sa-navy)] text-white border-[var(--sa-navy)]'
                        : 'bg-[var(--sa-surface)] border-[var(--sa-border-strong)]'
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                {gstSub !== 'gstr9' && (
                  <select
                    value={compRate}
                    onChange={(e) => setCompRate(Number(e.target.value))}
                    className="sa-input text-[12px] py-1"
                  >
                    <option value={1}>1% Trader (0.5% CGST + 0.5% SGST)</option>
                    <option value={2}>2% Manufacturer</option>
                    <option value={5}>5% Restaurant</option>
                    <option value={6}>6% Service Provider</option>
                  </select>
                )}
                <button type="button" onClick={handleExportGstJson} className="sa-btn-primary text-[12px] py-1 inline-flex items-center gap-1.5">
                  <Download className="w-3.5 h-3.5" />
                  Export JSON
                </button>
              </div>
            </div>

            {gstSub === 'gstr9' ? (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2.5">
                  <div className="sa-card p-3 border-l-[3px] border-l-[var(--sa-navy)]">
                    <div className="text-[11px] uppercase text-[var(--sa-muted)] font-semibold">Outward Taxable (Table 4)</div>
                    <div className="text-[18px] font-mono font-bold mt-0.5">{fmt(gstAnnual.outputTaxable)}</div>
                  </div>
                  <div className="sa-card p-3 border-l-[3px] border-l-emerald-600">
                    <div className="text-[11px] uppercase text-[var(--sa-muted)] font-semibold">Total Output Tax</div>
                    <div className="text-[18px] font-mono font-bold text-emerald-700 dark:text-emerald-300 mt-0.5">
                      {fmt(gstAnnual.outputTotalTax)}
                    </div>
                  </div>
                  <div className="sa-card p-3 border-l-[3px] border-l-sky-600">
                    <div className="text-[11px] uppercase text-[var(--sa-muted)] font-semibold">ITC Availed (Table 6)</div>
                    <div className="text-[18px] font-mono font-bold text-sky-700 dark:text-sky-300 mt-0.5">
                      {fmt(gstAnnual.inputTotalItc)}
                    </div>
                  </div>
                  <div className="sa-card p-3 border-l-[3px] border-l-amber-600">
                    <div className="text-[11px] uppercase text-[var(--sa-muted)] font-semibold">Net Tax Payable (Table 9)</div>
                    <div className="text-[18px] font-mono font-bold text-amber-800 dark:text-amber-300 mt-0.5">
                      {fmt(gstAnnual.netTotalPayable)}
                    </div>
                  </div>
                </div>

                <section className="sa-card overflow-hidden">
                  <div className="sa-section-head">
                    <span>GSTR-9 Annual Return Breakup ({formatDateDisplay(pFrom)} – {formatDateDisplay(pTo)})</span>
                  </div>
                  <table className="w-full text-[12.5px] border-collapse">
                    <thead className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border)] text-[11px] uppercase text-[var(--sa-muted)]">
                      <tr>
                        <th className="px-3 py-2 text-left">Table / Head</th>
                        <th className="px-3 py-2 text-right">Taxable Value</th>
                        <th className="px-3 py-2 text-right">CGST</th>
                        <th className="px-3 py-2 text-right">SGST</th>
                        <th className="px-3 py-2 text-right">IGST</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--sa-border)]">
                      <tr>
                        <td className="px-3 py-2 font-semibold">Table 4 — Outward Supplies (B2B + B2C)</td>
                        <td className="px-3 py-2 text-right font-mono">{fmt(gstAnnual.outputTaxable)}</td>
                        <td className="px-3 py-2 text-right font-mono">{fmt(gstAnnual.outputCgst)}</td>
                        <td className="px-3 py-2 text-right font-mono">{fmt(gstAnnual.outputSgst)}</td>
                        <td className="px-3 py-2 text-right font-mono">{fmt(gstAnnual.outputIgst)}</td>
                      </tr>
                      <tr>
                        <td className="px-3 py-2 font-semibold">Table 6 — Inward Supplies / ITC Claimed</td>
                        <td className="px-3 py-2 text-right font-mono">{fmt(gstAnnual.inputTaxable)}</td>
                        <td className="px-3 py-2 text-right font-mono">{fmt(gstAnnual.inputCgst)}</td>
                        <td className="px-3 py-2 text-right font-mono">{fmt(gstAnnual.inputSgst)}</td>
                        <td className="px-3 py-2 text-right font-mono">{fmt(gstAnnual.inputIgst)}</td>
                      </tr>
                      <tr className="bg-[var(--sa-surface-alt)]/60 font-bold">
                        <td className="px-3 py-2">Table 9 — Net Tax Paid / Payable</td>
                        <td className="px-3 py-2 text-right font-mono">—</td>
                        <td className="px-3 py-2 text-right font-mono">{fmt(gstAnnual.netPayableCgst)}</td>
                        <td className="px-3 py-2 text-right font-mono">{fmt(gstAnnual.netPayableSgst)}</td>
                        <td className="px-3 py-2 text-right font-mono">{fmt(gstAnnual.netPayableIgst)}</td>
                      </tr>
                    </tbody>
                  </table>
                </section>
              </div>
            ) : (
              <section className="sa-card overflow-hidden">
                <div className="sa-section-head">
                  <span>
                    {gstSub === 'cmp08' ? 'CMP-08 Quarterly Composition Return' : 'GSTR-4 Annual Composition Return'} (@ {compRate}%)
                  </span>
                </div>
                <table className="w-full text-[12.5px] border-collapse">
                  <thead className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border)] text-[11px] uppercase text-[var(--sa-muted)]">
                    <tr>
                      <th className="px-3 py-2 text-left">Quarter</th>
                      <th className="px-3 py-2 text-right">Bills</th>
                      <th className="px-3 py-2 text-right">Outward Turnover</th>
                      <th className="px-3 py-2 text-right">Inward Purchases</th>
                      <th className="px-3 py-2 text-right">CGST ({compRate / 2}%)</th>
                      <th className="px-3 py-2 text-right">SGST ({compRate / 2}%)</th>
                      <th className="px-3 py-2 text-right">Total Payable</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--sa-border)]">
                    {quarters.map((q) => (
                      <tr key={q.label}>
                        <td className="px-3 py-2 font-semibold">{q.label}</td>
                        <td className="px-3 py-2 text-right font-mono">{q.bills}</td>
                        <td className="px-3 py-2 text-right font-mono">{fmt(q.turnover)}</td>
                        <td className="px-3 py-2 text-right font-mono text-[var(--sa-muted)]">{fmt(q.purchases)}</td>
                        <td className="px-3 py-2 text-right font-mono">{fmt(q.cgst)}</td>
                        <td className="px-3 py-2 text-right font-mono">{fmt(q.sgst)}</td>
                        <td className="px-3 py-2 text-right font-mono font-bold text-[var(--sa-navy)] dark:text-[var(--sa-primary)]">{fmt(q.taxTotal)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="bg-[var(--sa-surface-alt)] font-bold">
                      <td className="px-3 py-2">Annual Total</td>
                      <td className="px-3 py-2 text-right font-mono">{quarters.reduce((s, q) => s + q.bills, 0)}</td>
                      <td className="px-3 py-2 text-right font-mono">{fmt(quarters.reduce((s, q) => s + q.turnover, 0))}</td>
                      <td className="px-3 py-2 text-right font-mono">{fmt(quarters.reduce((s, q) => s + q.purchases, 0))}</td>
                      <td className="px-3 py-2 text-right font-mono">{fmt(quarters.reduce((s, q) => s + q.cgst, 0))}</td>
                      <td className="px-3 py-2 text-right font-mono">{fmt(quarters.reduce((s, q) => s + q.sgst, 0))}</td>
                      <td className="px-3 py-2 text-right font-mono">{fmt(quarters.reduce((s, q) => s + q.taxTotal, 0))}</td>
                    </tr>
                  </tfoot>
                </table>
              </section>
            )}
          </div>
        )}

        {/* TAB 2: PAYROLL STATUTORY EXPORTS */}
        {tab === 'payroll_statutory' && (
          <div className="space-y-3">
            <div className="sa-card p-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <select value={payMonth} onChange={(e) => setPayMonth(e.target.value)} className="sa-input text-[12px] py-1">
                  <option value="all">All Months ({dataset.payrollRecords.length})</option>
                  {monthsAvailable.map((m) => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                </select>
                <button type="button" onClick={handleDownloadPfEcr} className="sa-btn-primary text-[12px] py-1 inline-flex items-center gap-1.5">
                  <Download className="w-3.5 h-3.5" />
                  Download PF ECR (.txt)
                </button>
                <button type="button" onClick={handleExportEsiExcel} className="sa-btn text-[12px] py-1 inline-flex items-center gap-1.5">
                  <Download className="w-3.5 h-3.5" />
                  Export ESI Return (.xlsx)
                </button>
              </div>
              <div className="text-[11.5px] text-[var(--sa-muted)]">
                PF ECR uses EPFO `#~#` delimited format · ESI EE 0.75% / ER 3.25%
              </div>
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-[320px_minmax(0,1fr)] gap-3">
              <div className="sa-card p-3.5 space-y-2.5 h-fit">
                <div className="text-[13px] font-bold">Payslip / Form 16 Generator</div>
                <select
                  value={activeEmployee?.id || ''}
                  onChange={(e) => setSelectedEmpId(e.target.value)}
                  className="sa-input w-full text-[12px]"
                >
                  {dataset.employees.length === 0 && <option value="">No Employees found</option>}
                  {dataset.employees.map((e) => (
                    <option key={e.id} value={e.id}>{e.name} ({e.code})</option>
                  ))}
                </select>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setDocMode('payslip')}
                    className={`py-1.5 rounded-[2px] border text-[12px] font-semibold cursor-pointer ${
                      docMode === 'payslip' ? 'bg-[var(--sa-navy)] text-white border-[var(--sa-navy)]' : 'bg-[var(--sa-surface-alt)] border-[var(--sa-border-strong)]'
                    }`}
                  >
                    Payslip
                  </button>
                  <button
                    type="button"
                    onClick={() => setDocMode('form16')}
                    className={`py-1.5 rounded-[2px] border text-[12px] font-semibold cursor-pointer ${
                      docMode === 'form16' ? 'bg-[var(--sa-navy)] text-white border-[var(--sa-navy)]' : 'bg-[var(--sa-surface-alt)] border-[var(--sa-border-strong)]'
                    }`}
                  >
                    Form 16 (Part B)
                  </button>
                </div>
                <button
                  type="button"
                  disabled={!activeEmployee}
                  onClick={() =>
                    printElementHtml(
                      payslipRef.current,
                      `${docMode === 'payslip' ? 'Payslip' : 'Form 16'} - ${activeEmployee?.name || ''}`
                    )
                  }
                  className="sa-btn-primary w-full inline-flex items-center justify-center gap-1.5"
                >
                  <Printer className="w-4 h-4" />
                  Print / Save PDF
                </button>
              </div>

              <div className="sa-card p-4 overflow-auto">
                {!activeEmployee ? (
                  <div className="p-8 text-center text-[13px] text-[var(--sa-muted)]">
                    Add employees and run Payroll to generate PF ECR, ESI Returns, Payslips, and Form 16.
                  </div>
                ) : (
                  <div ref={payslipRef} className="max-w-2xl mx-auto border-2 border-[#0f1f35] rounded-[3px] p-5 bg-white text-slate-900">
                    <div className="flex justify-between items-start border-b-2 border-[#0f1f35] pb-2.5 mb-3">
                      <div>
                        <div className="text-[17px] font-extrabold text-[#0f1f35]">{company.name}</div>
                        <div className="text-[11px] text-slate-600">{company.address}</div>
                      </div>
                      <div className="text-right">
                        <div className="text-[12.5px] font-extrabold text-teal-700 uppercase">
                          {docMode === 'payslip' ? 'Salary Payslip' : 'Form 16 — Part B'}
                        </div>
                        <div className="text-[11px] font-mono text-slate-600">
                          {docMode === 'payslip'
                            ? latestSlip?.month || payMonth
                            : `FY ${pFrom.slice(0, 4)}–${pTo.slice(2, 4)}`}
                        </div>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-[11.5px] bg-slate-50 border border-slate-300 p-2.5 mb-3">
                      <div><strong>Employee:</strong> {activeEmployee.name} ({activeEmployee.code})</div>
                      <div><strong>Designation:</strong> {activeEmployee.designation || '—'}</div>
                      <div><strong>PAN:</strong> <span className="font-mono">{activeEmployee.pan || '—'}</span></div>
                      <div><strong>UAN / ESI:</strong> <span className="font-mono">{activeEmployee.uan || '—'} / {activeEmployee.esiNo || '—'}</span></div>
                    </div>
                    <table className="w-full border-collapse text-[12px] mb-3">
                      <thead className="bg-slate-100">
                        <tr>
                          <th className="border border-slate-400 px-2.5 py-1.5 text-left">Component</th>
                          <th className="border border-slate-400 px-2.5 py-1.5 text-right">Amount ({sym})</th>
                        </tr>
                      </thead>
                      <tbody>
                        {docMode === 'payslip' ? (() => {
                          const sLines = latestSlip?.payHeadLines || [];
                          const earnLines =
                            sLines.length > 0
                              ? sLines.filter(
                                  (l) =>
                                    (l.type === 'Earnings' || l.type === 'Bonus' || l.type === 'Reimbursements') &&
                                    l.amountPaise > 0
                                )
                              : null;
                          const dedLines =
                            sLines.length > 0
                              ? sLines.filter(
                                  (l) =>
                                    l.type !== 'Earnings' &&
                                    l.type !== 'Bonus' &&
                                    l.type !== 'Reimbursements' &&
                                    l.type !== 'Employer' &&
                                    l.type !== 'EmployerOther' &&
                                    l.type !== 'Gratuity' &&
                                    l.amountPaise > 0
                                )
                              : null;
                          const basicAmt = latestSlip?.basicPaise ?? activeEmployee.basicSalaryPaise;
                          const daAmt = latestSlip?.daPaise ?? (activeEmployee.daPaise || 0);
                          const hraAmt = latestSlip?.hraPaise ?? activeEmployee.hraPaise;
                          const rawAllow = latestSlip?.allowancesPaise ?? activeEmployee.allowancesPaise;
                          const bonusAmt = latestSlip?.bonusPaise || 0;
                          const prodAmt = latestSlip?.productionPayPaise || 0;
                          const otAmt = latestSlip?.overtimePaise || 0;
                          const isBundled =
                            Boolean(latestSlip) &&
                            (bonusAmt > 0 || prodAmt > 0) &&
                            basicAmt + daAmt + hraAmt + rawAllow + otAmt === (latestSlip?.grossPaise ?? -1);
                          const allowAmt = isBundled ? Math.max(0, rawAllow - bonusAmt - prodAmt) : rawAllow;
                          const grossAmt =
                            latestSlip?.grossPaise ??
                            basicAmt + daAmt + hraAmt + allowAmt + bonusAmt + otAmt + prodAmt;
                          const pfAmt = latestSlip?.pfPaise ?? 0;
                          const esiAmt = latestSlip?.esiPaise ?? 0;
                          const ptAmt = latestSlip?.ptPaise ?? activeEmployee.ptPaise;
                          const tdsAmt = latestSlip?.tdsPaise ?? activeEmployee.tdsPaise;
                          const otherDedAmt = latestSlip?.otherDeductionPaise ?? 0;
                          const netAmt =
                            latestSlip?.netPayPaise ??
                            Math.max(0, grossAmt - pfAmt - esiAmt - ptAmt - tdsAmt - otherDedAmt);

                          return (
                            <>
                              {earnLines ? (
                                earnLines.map((l, i) => (
                                  <tr key={`e_${i}`}>
                                    <td className="border border-slate-300 px-2.5 py-1.5">{l.name}</td>
                                    <td className="border border-slate-300 px-2.5 py-1.5 text-right font-mono">{fmt(l.amountPaise)}</td>
                                  </tr>
                                ))
                              ) : (
                                <>
                                  <tr><td className="border border-slate-300 px-2.5 py-1.5">Basic Salary</td><td className="border border-slate-300 px-2.5 py-1.5 text-right font-mono">{fmt(basicAmt)}</td></tr>
                                  {daAmt > 0 && <tr><td className="border border-slate-300 px-2.5 py-1.5">Dearness Allowance (DA)</td><td className="border border-slate-300 px-2.5 py-1.5 text-right font-mono">{fmt(daAmt)}</td></tr>}
                                  <tr><td className="border border-slate-300 px-2.5 py-1.5">HRA</td><td className="border border-slate-300 px-2.5 py-1.5 text-right font-mono">{fmt(hraAmt)}</td></tr>
                                  {allowAmt > 0 && <tr><td className="border border-slate-300 px-2.5 py-1.5">Allowances</td><td className="border border-slate-300 px-2.5 py-1.5 text-right font-mono">{fmt(allowAmt)}</td></tr>}
                                  {bonusAmt > 0 && <tr><td className="border border-slate-300 px-2.5 py-1.5">Bonus / Incentive</td><td className="border border-slate-300 px-2.5 py-1.5 text-right font-mono">{fmt(bonusAmt)}</td></tr>}
                                  {otAmt > 0 && <tr><td className="border border-slate-300 px-2.5 py-1.5">Overtime Pay</td><td className="border border-slate-300 px-2.5 py-1.5 text-right font-mono">{fmt(otAmt)}</td></tr>}
                                  {prodAmt > 0 && <tr><td className="border border-slate-300 px-2.5 py-1.5">Production Pay</td><td className="border border-slate-300 px-2.5 py-1.5 text-right font-mono">{fmt(prodAmt)}</td></tr>}
                                </>
                              )}
                              <tr className="font-bold bg-slate-50"><td className="border border-slate-300 px-2.5 py-1.5">Gross Earnings</td><td className="border border-slate-300 px-2.5 py-1.5 text-right font-mono">{fmt(grossAmt)}</td></tr>
                              {dedLines ? (
                                dedLines.map((l, i) => (
                                  <tr key={`d_${i}`}>
                                    <td className="border border-slate-300 px-2.5 py-1.5">{l.name}</td>
                                    <td className="border border-slate-300 px-2.5 py-1.5 text-right font-mono text-red-700">- {fmt(l.amountPaise)}</td>
                                  </tr>
                                ))
                              ) : (
                                <>
                                  {pfAmt > 0 && <tr><td className="border border-slate-300 px-2.5 py-1.5">Provident Fund (PF)</td><td className="border border-slate-300 px-2.5 py-1.5 text-right font-mono text-red-700">- {fmt(pfAmt)}</td></tr>}
                                  {esiAmt > 0 && <tr><td className="border border-slate-300 px-2.5 py-1.5">ESI Contribution</td><td className="border border-slate-300 px-2.5 py-1.5 text-right font-mono text-red-700">- {fmt(esiAmt)}</td></tr>}
                                  {ptAmt > 0 && <tr><td className="border border-slate-300 px-2.5 py-1.5">Professional Tax (PT)</td><td className="border border-slate-300 px-2.5 py-1.5 text-right font-mono text-red-700">- {fmt(ptAmt)}</td></tr>}
                                  {tdsAmt > 0 && <tr><td className="border border-slate-300 px-2.5 py-1.5">TDS on Salary</td><td className="border border-slate-300 px-2.5 py-1.5 text-right font-mono text-red-700">- {fmt(tdsAmt)}</td></tr>}
                                  {otherDedAmt > 0 && <tr><td className="border border-slate-300 px-2.5 py-1.5">Advance / Other Deductions</td><td className="border border-slate-300 px-2.5 py-1.5 text-right font-mono text-red-700">- {fmt(otherDedAmt)}</td></tr>}
                                </>
                              )}
                              <tr className="font-extrabold bg-slate-100"><td className="border border-slate-400 px-2.5 py-2">Net Pay</td><td className="border border-slate-400 px-2.5 py-2 text-right font-mono text-[13.5px]">{fmt(netAmt)}</td></tr>
                            </>
                          );
                        })() : (
                          <>
                            <tr><td className="border border-slate-300 px-2.5 py-1.5">Gross Salary ({empPayrollHistory.length} payroll runs)</td><td className="border border-slate-300 px-2.5 py-1.5 text-right font-mono">{fmt(annualTotals.gross)}</td></tr>
                            <tr><td className="border border-slate-300 px-2.5 py-1.5">Less: Professional Tax u/s 16(iii)</td><td className="border border-slate-300 px-2.5 py-1.5 text-right font-mono">{fmt(annualTotals.pt)}</td></tr>
                            <tr><td className="border border-slate-300 px-2.5 py-1.5">Less: PF Contribution (80C)</td><td className="border border-slate-300 px-2.5 py-1.5 text-right font-mono">{fmt(annualTotals.pf)}</td></tr>
                            <tr className="font-bold bg-slate-50"><td className="border border-slate-300 px-2.5 py-1.5">Net Taxable Income (Est.)</td><td className="border border-slate-300 px-2.5 py-1.5 text-right font-mono">{fmt(Math.max(0, annualTotals.gross - annualTotals.pt - annualTotals.pf))}</td></tr>
                            <tr className="font-extrabold bg-slate-100"><td className="border border-slate-400 px-2.5 py-2">Total TDS Deducted</td><td className="border border-slate-400 px-2.5 py-2 text-right font-mono">{fmt(annualTotals.tds)}</td></tr>
                          </>
                        )}
                      </tbody>
                    </table>
                    <div className="text-[11px] text-slate-600">
                      <strong>In Words:</strong>{' '}
                      {numberToWordsINR(
                        docMode === 'payslip' && activeEmployee
                          ? latestSlip?.netPayPaise ??
                              Math.max(
                                0,
                                activeEmployee.basicSalaryPaise +
                                  (activeEmployee.daPaise || 0) +
                                  activeEmployee.hraPaise +
                                  activeEmployee.allowancesPaise -
                                  activeEmployee.ptPaise -
                                  activeEmployee.tdsPaise
                              )
                          : annualTotals.tds
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: VOUCHER BILL / RECEIPT ATTACHMENTS */}
        {tab === 'attachments' && (
          <div className="grid grid-cols-1 xl:grid-cols-[360px_minmax(0,1fr)] gap-3">
            <div className="sa-card overflow-hidden flex flex-col max-h-[70vh]">
              <div className="p-2.5 border-b border-[var(--sa-border)] bg-[var(--sa-surface-alt)]">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[var(--sa-muted)] absolute left-2 top-1/2 -translate-y-1/2" />
                  <input
                    value={attSearch}
                    onChange={(e) => setAttSearch(e.target.value)}
                    placeholder="Find voucher # or party..."
                    className="sa-input w-full pl-7 text-[12px]"
                  />
                </div>
              </div>
              <div className="overflow-y-auto divide-y divide-[var(--sa-border)] text-[12px]">
                {filteredVouchersForAtt.slice(0, 100).map((v) => {
                  const cnt = attachments.filter((a) => a.voucherId === v.id).length;
                  const active = activeAttVoucher?.id === v.id;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => {
                        setSelectedVchId(v.id);
                        setAttMsg('');
                      }}
                      className={`w-full px-3 py-2 flex items-center justify-between gap-2 text-left cursor-pointer ${
                        active ? 'bg-[var(--sa-selection,rgba(30,58,138,0.1))]' : 'hover:bg-[var(--sa-surface-alt)]/60'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="font-mono font-semibold truncate">{v.voucherType} #{v.voucherNo}</div>
                        <div className="text-[11px] text-[var(--sa-muted)] truncate">
                          {formatDateDisplay(v.date)} · {v.partyLedgerName || v.entries[0]?.ledgerName || '—'}
                        </div>
                      </div>
                      <span
                        className={`px-1.5 py-0.5 rounded-[2px] text-[10.5px] font-mono font-bold shrink-0 border ${
                          cnt > 0
                            ? 'bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                            : 'bg-[var(--sa-surface-alt)] text-[var(--sa-muted)] border-[var(--sa-border)]'
                        }`}
                      >
                        {cnt > 0 ? `${cnt} file${cnt === 1 ? '' : 's'}` : '0'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-3">
              {attMsg && (
                <div className="px-3 py-2 rounded-[3px] border border-[var(--sa-accent)] bg-[var(--sa-accent-soft)] text-[12px] font-medium text-[var(--sa-accent-text)]">
                  {attMsg}
                </div>
              )}

              {!activeAttVoucher ? (
                <div className="sa-card p-8 text-center text-[var(--sa-muted)]">Select a voucher to attach bills or receipts.</div>
              ) : (
                <div className="sa-card p-4 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--sa-border)] pb-3">
                    <div>
                      <div className="text-[14px] font-bold">
                        {activeAttVoucher.voucherType} #{activeAttVoucher.voucherNo}
                      </div>
                      <div className="text-[11.5px] text-[var(--sa-muted)]">
                        {formatDateDisplay(activeAttVoucher.date)} · {activeAttVoucher.partyLedgerName || '—'} · {fmt(activeAttVoucher.totalDebitPaise)}
                      </div>
                    </div>
                    <button type="button" onClick={() => onOpenVoucher(activeAttVoucher)} className="sa-btn text-[12px]">
                      Open Voucher
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <label className="border-2 border-dashed border-[var(--sa-border-strong)] rounded-[4px] p-4 text-center cursor-pointer hover:bg-[var(--sa-surface-alt)] transition-colors">
                      <Upload className="w-5 h-5 mx-auto text-[var(--sa-muted)] mb-1" />
                      <div className="text-[12.5px] font-semibold">Upload Bill Photo / PDF</div>
                      <div className="text-[11px] text-[var(--sa-muted)]">Max 1.5 MB · Saved locally for instant preview</div>
                      <input
                        type="file"
                        accept="image/*,.pdf"
                        className="hidden"
                        onChange={(e) => {
                          if (e.target.files?.[0]) handleFileUpload(e.target.files[0]);
                          e.target.value = '';
                        }}
                      />
                    </label>
                    <div className="border border-[var(--sa-border-strong)] rounded-[4px] p-3 space-y-2">
                      <div className="text-[12px] font-bold">Or Link Google Drive / Cloud Bill URL</div>
                      <input className="sa-input w-full text-[12px]" placeholder="Label (e.g. Supplier Tax Invoice)" value={extName} onChange={(e) => setExtName(e.target.value)} />
                      <div className="flex gap-1.5">
                        <input className="sa-input w-full text-[12px]" placeholder="https://drive.google.com/..." value={extUrl} onChange={(e) => setExtUrl(e.target.value)} />
                        <button type="button" onClick={handleAddExternalLink} className="sa-btn-primary text-[12px] shrink-0">
                          Link
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="text-[12px] font-bold text-[var(--sa-muted)] uppercase tracking-wide">
                      Attached Documents ({activeVchAttachments.length})
                    </div>
                    {activeVchAttachments.length === 0 ? (
                      <div className="text-[12.5px] text-[var(--sa-muted)] py-4 text-center border border-[var(--sa-border)] rounded-[3px]">
                        No bill/receipt attached to this voucher yet.
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {activeVchAttachments.map((att) => (
                          <div key={att.id} className="border border-[var(--sa-border-strong)] rounded-[3px] p-2.5 flex items-center gap-3 bg-[var(--sa-surface-alt)]/50">
                            {att.dataUrl && att.mimeType.startsWith('image/') ? (
                              <img src={att.dataUrl} alt={att.name} className="w-12 h-12 object-cover rounded-[2px] border border-[var(--sa-border)] shrink-0" />
                            ) : (
                              <div className="w-12 h-12 rounded-[2px] bg-[var(--sa-surface)] border border-[var(--sa-border)] flex items-center justify-center shrink-0">
                                <FileText className="w-5 h-5 text-[var(--sa-navy)] dark:text-[var(--sa-primary)]" />
                              </div>
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="text-[12.5px] font-semibold truncate">{att.name}</div>
                              <div className="text-[10.5px] text-[var(--sa-muted)] font-mono">
                                {att.externalUrl ? 'Cloud Link' : `${(att.sizeBytes / 1024).toFixed(0)} KB`}
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              {att.externalUrl && (
                                <a href={att.externalUrl} target="_blank" rel="noreferrer" className="sa-btn p-1.5" title="Open link">
                                  <ExternalLink className="w-3.5 h-3.5" />
                                </a>
                              )}
                              {att.dataUrl && (
                                <a href={att.dataUrl} download={att.name} className="sa-btn p-1.5" title="Download">
                                  <Download className="w-3.5 h-3.5" />
                                </a>
                              )}
                              <button type="button" onClick={() => handleRemoveAttachment(att.id)} className="sa-btn p-1.5 text-red-600" title="Remove">
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
