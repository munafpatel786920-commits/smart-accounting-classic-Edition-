import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Download,
  FileJson,
  ShieldAlert,
  X,
} from 'lucide-react';
import type { Company, CompanyDataset } from '../types/accounting';
import { exportJsonFile } from '../utils/exportUtils';
import { buildGstr1PortalJson, toFilingPeriodMMYYYY } from '../utils/gstCompliance';

interface Gstr1PortalExportPanelProps {
  company: Company;
  dataset: CompanyDataset;
  fromDate: string;
  toDate: string;
  onClose?: () => void;
  compact?: boolean;
}

function formatInr(amount: number): string {
  return `₹${amount.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function Gstr1PortalExportPanel({
  company,
  dataset,
  fromDate,
  toDate,
  onClose,
  compact = false,
}: Gstr1PortalExportPanelProps) {
  const defaultFp = useMemo(() => toFilingPeriodMMYYYY(toDate || fromDate), [fromDate, toDate]);
  const [fpInput, setFpInput] = useState<string>(defaultFp);
  const [b2clLimit, setB2clLimit] = useState<number>(100000);
  const [grossTurnover, setGrossTurnover] = useState<string>('0');
  const [showPreview, setShowPreview] = useState<boolean>(false);
  const [copied, setCopied] = useState<boolean>(false);

  const effectiveFp = /^\d{6}$/.test(fpInput.trim()) ? fpInput.trim() : defaultFp;
  const gtNum = Number(grossTurnover.replace(/[^0-9.]/g, '')) || 0;

  const result = useMemo(
    () =>
      buildGstr1PortalJson({
        company,
        dataset,
        fromDate,
        toDate,
        filingPeriodOverride: effectiveFp,
        b2clThresholdRupees: b2clLimit,
        grossTurnoverRupees: gtNum,
      }),
    [company, dataset, fromDate, toDate, effectiveFp, b2clLimit, gtNum]
  );

  const jsonText = useMemo(() => JSON.stringify(result.payload, null, 2), [result.payload]);

  const handleDownload = () => {
    exportJsonFile(result.payload, result.fileName);
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(jsonText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback for restricted clipboard contexts
      const ta = document.createElement('textarea');
      ta.value = jsonText;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1800);
      } finally {
        document.body.removeChild(ta);
      }
    }
  };

  const errors = result.issues.filter((i) => i.severity === 'error');
  const warnings = result.issues.filter((i) => i.severity === 'warning');

  return (
    <div className="sa-card overflow-hidden">
      <div className="sa-section-head flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <FileJson className="w-4 h-4 text-[var(--sa-accent-text)]" />
          <span className="font-bold text-[14px]">
            GSTR-1 Official JSON Export (GST Portal v3.0.4)
          </span>
          <span className="font-mono text-[12px] text-[var(--sa-muted)]">
            {result.fileName}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowPreview((p) => !p)}
            className="sa-btn text-[12px] py-1 px-2.5 inline-flex items-center gap-1"
          >
            <Code2 className="w-3.5 h-3.5" />
            {showPreview ? 'Hide JSON' : 'Preview JSON'}
          </button>
          <button
            type="button"
            onClick={handleCopy}
            className="sa-btn text-[12px] py-1 px-2.5 inline-flex items-center gap-1"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copied' : 'Copy JSON'}
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="sa-btn-primary text-[12px] py-1 px-3 inline-flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            Download JSON
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="sa-btn p-1"
              title="Close"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      <div className={`p-3 space-y-3 ${compact ? '' : 'sm:p-4'}`}>
        {/* Filing Controls */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-[12.5px]">
          <div className="border border-[var(--sa-border)] rounded-[3px] px-2.5 py-1.5 bg-[var(--sa-surface-alt)]">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--sa-muted)]">
              Supplier GSTIN
            </div>
            <div className="font-mono font-bold text-[13px] text-[var(--sa-text)] mt-0.5">
              {result.companyGstin || 'NOT SET'}
            </div>
          </div>

          <label className="border border-[var(--sa-border)] rounded-[3px] px-2.5 py-1.5 bg-[var(--sa-surface)] block">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--sa-muted)] block">
              Filing Period (MMYYYY)
            </span>
            <input
              type="text"
              maxLength={6}
              value={fpInput}
              onChange={(e) => setFpInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder={defaultFp}
              className="w-full bg-transparent font-mono font-bold text-[13px] text-[var(--sa-text)] outline-none mt-0.5"
            />
          </label>

          <label className="border border-[var(--sa-border)] rounded-[3px] px-2.5 py-1.5 bg-[var(--sa-surface)] block">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--sa-muted)] block">
              B2CL Inter-State Limit
            </span>
            <select
              value={b2clLimit}
              onChange={(e) => setB2clLimit(Number(e.target.value))}
              className="w-full bg-transparent font-semibold text-[13px] text-[var(--sa-text)] outline-none mt-0.5 cursor-pointer"
            >
              <option value={100000}>₹1,00,000 (w.e.f. Nov 2024)</option>
              <option value={250000}>₹2,50,000 (Legacy Limit)</option>
            </select>
          </label>

          <label className="border border-[var(--sa-border)] rounded-[3px] px-2.5 py-1.5 bg-[var(--sa-surface)] block">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--sa-muted)] block">
              Prior FY Turnover (gt ₹)
            </span>
            <input
              type="text"
              inputMode="decimal"
              value={grossTurnover}
              onChange={(e) => setGrossTurnover(e.target.value)}
              placeholder="0"
              className="w-full bg-transparent font-mono font-bold text-[13px] text-[var(--sa-text)] outline-none mt-0.5"
            />
          </label>
        </div>

        {/* Validation Status Banner */}
        {result.errorCount === 0 && result.warningCount === 0 ? (
          <div className="flex items-center gap-2 px-3 py-2 rounded-[3px] border border-emerald-600/40 bg-emerald-500/10 text-emerald-800 text-[13px] font-semibold">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>
              Portal Ready — All {result.totalInvoices} outward documents passed GSTN format validation.
            </span>
          </div>
        ) : (
          <div className="space-y-2">
            {errors.length > 0 && (
              <div className="px-3 py-2 rounded-[3px] border border-red-600/40 bg-red-500/10 text-red-900 text-[12.5px]">
                <div className="font-bold flex items-center gap-1.5 mb-1">
                  <ShieldAlert className="w-4 h-4 shrink-0 text-red-700" />
                  <span>{errors.length} Blocking Error{errors.length > 1 ? 's' : ''} (Fix before portal upload)</span>
                </div>
                <ul className="space-y-0.5 max-h-28 overflow-y-auto pl-5 list-disc">
                  {errors.map((err, idx) => (
                    <li key={idx}>
                      <span className="font-mono font-semibold">[{err.section}{err.voucherNo ? ` #${err.voucherNo}` : ''}]</span>{' '}
                      {err.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {warnings.length > 0 && (
              <div className="px-3 py-2 rounded-[3px] border border-amber-600/40 bg-amber-500/10 text-amber-900 text-[12.5px]">
                <div className="font-bold flex items-center gap-1.5 mb-1">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-amber-700" />
                  <span>{warnings.length} Warning{warnings.length > 1 ? 's' : ''} (Review recommended)</span>
                </div>
                <ul className="space-y-0.5 max-h-28 overflow-y-auto pl-5 list-disc">
                  {warnings.slice(0, 12).map((w, idx) => (
                    <li key={idx}>
                      <span className="font-mono font-semibold">[{w.section}{w.voucherNo ? ` #${w.voucherNo}` : ''}]</span>{' '}
                      {w.message}
                    </li>
                  ))}
                  {warnings.length > 12 && (
                    <li className="italic">...and {warnings.length - 12} more warning(s).</li>
                  )}
                </ul>
              </div>
            )}
          </div>
        )}

        {/* Official Table-wise Breakdown */}
        <div className="overflow-x-auto border border-[var(--sa-border)] rounded-[3px]">
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] text-[var(--sa-text-secondary)]">
                <th className="px-3 py-1.5 text-left font-bold">GSTR-1 Table</th>
                <th className="px-3 py-1.5 text-right font-bold">Records</th>
                <th className="px-3 py-1.5 text-right font-bold">Taxable Value</th>
                <th className="px-3 py-1.5 text-right font-bold">Total Tax</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--sa-border)] font-mono tabular-nums">
              {result.summary.map((row) => (
                <tr key={row.key} className={row.count === 0 ? 'opacity-60' : 'hover:bg-[var(--sa-surface-hover)]'}>
                  <td className="px-3 py-1.5 font-sans font-medium text-[var(--sa-text)]">
                    {row.label}
                  </td>
                  <td className="px-3 py-1.5 text-right font-semibold">{row.count}</td>
                  <td className="px-3 py-1.5 text-right">
                    {row.key === 'doc_issue' ? '—' : formatInr(row.taxable)}
                  </td>
                  <td className="px-3 py-1.5 text-right">
                    {row.key === 'doc_issue' ? '—' : formatInr(row.tax)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="bg-[var(--sa-surface-alt)] border-t-2 border-[var(--sa-border-strong)] font-mono font-bold tabular-nums">
                <td className="px-3 py-1.5 font-sans">Total Outward (Excl. HSN/Doc dup)</td>
                <td className="px-3 py-1.5 text-right">{result.totalInvoices}</td>
                <td className="px-3 py-1.5 text-right">{formatInr(result.totalTaxable)}</td>
                <td className="px-3 py-1.5 text-right">{formatInr(result.totalTax)}</td>
              </tr>
            </tfoot>
          </table>
        </div>

        <div className="text-[11.5px] text-[var(--sa-muted)]">
          Direct upload steps: GST Portal → Returns Dashboard → Period <strong>{effectiveFp.slice(0, 2)}/{effectiveFp.slice(2)}</strong> → Prepare Offline → Upload <strong>{result.fileName}</strong>.
        </div>

        {showPreview && (
          <div className="border border-[var(--sa-border-strong)] rounded-[3px] bg-slate-950 text-slate-100 p-3 max-h-80 overflow-auto">
            <pre className="text-[11.5px] font-mono leading-relaxed whitespace-pre">
              {jsonText}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
}
