import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Download, Printer, X } from 'lucide-react';
import type { Company } from '../types/accounting';
import { downloadPrintableHtml, printElementHtml } from '../utils/exportUtils';
import { dateToIsoLocal, formatDateDisplay } from '../utils/money';
import { matchesCharKey } from '../utils/keyboard';

interface ReportPrintPreviewModalProps {
  open: boolean;
  onClose: () => void;
  company: Company | null;
  reportTitle: string;
  periodFrom: string;
  periodTo: string;
  sourceRef: RefObject<HTMLDivElement | null>;
  demoWatermark?: boolean;
}

function sanitizeNodeForPrint(root: HTMLElement): string {
  const clone = root.cloneNode(true) as HTMLElement;

  // Preserve values of inputs inside table cells (e.g., Bank Reconciliation dates) as plain text
  clone.querySelectorAll('td input').forEach((inp) => {
    const inputEl = inp as HTMLInputElement;
    if (inputEl.type === 'checkbox') {
      const span = document.createElement('span');
      span.textContent = inputEl.checked ? 'Yes' : 'No';
      inputEl.replaceWith(span);
    } else if (inputEl.type !== 'hidden' && inputEl.type !== 'file') {
      const span = document.createElement('span');
      span.textContent = inputEl.value || '—';
      inputEl.replaceWith(span);
    }
  });

  // Remove interactive chrome, duplicate print-only headers, inputs, and hidden elements
  clone
    .querySelectorAll('.no-print, .print-only, input, select, textarea, .sa-autocomplete-open, [role="menu"]')
    .forEach((el) => el.remove());

  // Strip SVGs inside table header sort buttons / small UI icons while keeping any chart bars (divs)
  clone.querySelectorAll('th svg, td button svg, .sa-section-head svg').forEach((el) => el.remove());

  // Convert buttons inside printable body to plain spans so they render like clean report text
  clone.querySelectorAll('button').forEach((btn) => {
    const span = document.createElement('span');
    span.innerHTML = btn.innerHTML;
    const cls = btn.className || '';
    if (cls.includes('font-bold')) span.className = 'font-bold';
    else if (cls.includes('font-semibold')) span.className = 'font-semibold';
    if (cls.includes('w-full')) {
      span.style.display = 'flex';
      span.style.justifyContent = 'space-between';
      span.style.alignItems = 'center';
      span.style.width = '100%';
    }
    btn.replaceWith(span);
  });

  // Neutralize dark/theme classes and scroll constraints so everything expands cleanly on paper
  const stripClassTokens = [
    'overflow-hidden',
    'overflow-auto',
    'overflow-y-auto',
    'overflow-x-auto',
    'h-full',
    'h-screen',
    'min-h-screen',
    'max-h-',
    'cursor-pointer',
    'hover:',
    'sa-row-selected',
    'dark:',
  ];

  const all = [clone, ...Array.from(clone.querySelectorAll<HTMLElement>('*'))];
  for (const el of all) {
    if (el.className && typeof el.className === 'string') {
      const cleaned = el.className
        .split(/\s+/)
        .filter((tok) => {
          if (!tok) return false;
          return !stripClassTokens.some((bad) =>
            bad.endsWith('-') || bad.endsWith(':') ? tok.startsWith(bad) : tok === bad
          );
        })
        .join(' ');
      el.className = cleaned;
    }
    if (el.style) {
      if (el.style.maxHeight) el.style.maxHeight = 'none';
      if (el.style.overflow) el.style.overflow = 'visible';
      if (el.style.overflowY) el.style.overflowY = 'visible';
      if (el.style.overflowX) el.style.overflowX = 'visible';
    }
  }

  return clone.innerHTML;
}

export function ReportPrintPreviewModal({
  open,
  onClose,
  company,
  reportTitle,
  periodFrom,
  periodTo,
  sourceRef,
  demoWatermark = false,
}: ReportPrintPreviewModalProps) {
  const sheetRef = useRef<HTMLDivElement>(null);

  const [landscape, setLandscape] = useState(false);
  const [tableStyle, setTableStyle] = useState<'grid' | 'clean'>('grid');
  const [density, setDensity] = useState<'small' | 'normal' | 'large'>('normal');
  const [zoom, setZoom] = useState<number>(100);
  const [showHeader, setShowHeader] = useState(true);
  const [showSignatures, setShowSignatures] = useState(true);
  const [capturedHtml, setCapturedHtml] = useState<string>('');
  const [autoSuggestedLandscape, setAutoSuggestedLandscape] = useState(false);

  useEffect(() => {
    if (!open) return;
    const srcRoot = sourceRef.current;
    const target = srcRoot?.querySelector<HTMLElement>('.print-surface') || srcRoot;
    if (!target) {
      setCapturedHtml('<div style="padding:24px;text-align:center;color:#475569;">No printable report content found on this screen.</div>');
      return;
    }

    // Auto-select Landscape when the report has wide tables (7+ columns)
    const tables = Array.from(target.querySelectorAll('table'));
    const maxCols = tables.reduce((max, t) => {
      const firstRow = t.querySelector('thead tr, tr');
      const cols = firstRow ? firstRow.querySelectorAll('th, td').length : 0;
      return Math.max(max, cols);
    }, 0);
    const shouldLandscape = maxCols >= 7;
    setLandscape(shouldLandscape);
    setAutoSuggestedLandscape(shouldLandscape);

    setCapturedHtml(sanitizeNodeForPrint(target));
  }, [open, reportTitle, sourceRef]);

  const printDocTitle = useMemo(
    () => `${company?.name || 'Smart Accounting'} - ${reportTitle}`,
    [company?.name, reportTitle]
  );

  const printedAtLabel = useMemo(() => {
    const now = new Date();
    return `${formatDateDisplay(dateToIsoLocal(now), company?.dateFormat)} ${now.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    })}`;
  }, [company?.dateFormat]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if ((e.ctrlKey || e.metaKey) && matchesCharKey(e, 'p')) {
        e.preventDefault();
        e.stopPropagation();
        printElementHtml(sheetRef.current, printDocTitle, { landscape });
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [landscape, onClose, open, printDocTitle]);

  if (!open) return null;

  const pageWidthPx = landscape ? 1080 : 794;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/75 flex flex-col no-print"
      onClick={onClose}
    >
      {/* Classic Print Preview Control Bar */}
      <div
        className="bg-[var(--sa-surface)] border-b border-[var(--sa-border-strong)] px-3 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <div className="flex items-center gap-2 min-w-0 pr-2 border-r border-[var(--sa-border)]">
            <Printer className="w-4 h-4 text-[var(--sa-navy)] dark:text-[var(--sa-primary)] shrink-0" />
            <div className="min-w-0">
              <div className="font-display font-bold text-[14px] text-[var(--sa-text)] truncate">
                Print Preview — {reportTitle}
              </div>
              {autoSuggestedLandscape && (
                <div className="text-[11px] text-[var(--sa-muted)]">
                  Wide table detected · Landscape selected automatically
                </div>
              )}
            </div>
          </div>

          {/* Orientation */}
          <div className="inline-flex border border-[var(--sa-border-strong)] rounded-[2px] overflow-hidden">
            <button
              type="button"
              onClick={() => setLandscape(false)}
              className={`px-2.5 py-1 text-[12.5px] font-semibold cursor-pointer ${
                !landscape
                  ? 'bg-[var(--sa-navy)] text-white'
                  : 'bg-[var(--sa-surface)] text-[var(--sa-text-secondary)] hover:bg-[var(--sa-surface-hover)]'
              }`}
            >
              Portrait
            </button>
            <button
              type="button"
              onClick={() => setLandscape(true)}
              className={`px-2.5 py-1 text-[12.5px] font-semibold cursor-pointer ${
                landscape
                  ? 'bg-[var(--sa-navy)] text-white'
                  : 'bg-[var(--sa-surface)] text-[var(--sa-text-secondary)] hover:bg-[var(--sa-surface-hover)]'
              }`}
            >
              Landscape
            </button>
          </div>

          {/* Table Border Style */}
          <div className="inline-flex border border-[var(--sa-border-strong)] rounded-[2px] overflow-hidden">
            <button
              type="button"
              onClick={() => setTableStyle('grid')}
              className={`px-2.5 py-1 text-[12.5px] font-semibold cursor-pointer ${
                tableStyle === 'grid'
                  ? 'bg-[var(--sa-navy)] text-white'
                  : 'bg-[var(--sa-surface)] text-[var(--sa-text-secondary)] hover:bg-[var(--sa-surface-hover)]'
              }`}
            >
              Grid
            </button>
            <button
              type="button"
              onClick={() => setTableStyle('clean')}
              className={`px-2.5 py-1 text-[12.5px] font-semibold cursor-pointer ${
                tableStyle === 'clean'
                  ? 'bg-[var(--sa-navy)] text-white'
                  : 'bg-[var(--sa-surface)] text-[var(--sa-text-secondary)] hover:bg-[var(--sa-surface-hover)]'
              }`}
            >
              Clean
            </button>
          </div>

          {/* Text Density */}
          <select
            aria-label="Font density"
            value={density}
            onChange={(e) => setDensity(e.target.value as 'small' | 'normal' | 'large')}
            className="sa-input py-0.5 min-h-[28px] text-[12.5px]"
          >
            <option value="small">Compact Text</option>
            <option value="normal">Normal Text</option>
            <option value="large">Large Text</option>
          </select>

          {/* Zoom */}
          <select
            aria-label="Preview zoom"
            value={zoom}
            onChange={(e) => setZoom(Number(e.target.value))}
            className="sa-input py-0.5 min-h-[28px] text-[12.5px]"
          >
            <option value={75}>75%</option>
            <option value={90}>90%</option>
            <option value={100}>100%</option>
            <option value={115}>115%</option>
          </select>

          <label className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--sa-text-secondary)] cursor-pointer whitespace-nowrap">
            <input
              type="checkbox"
              checked={showHeader}
              onChange={(e) => setShowHeader(e.target.checked)}
            />
            <span>Header</span>
          </label>

          <label className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--sa-text-secondary)] cursor-pointer whitespace-nowrap">
            <input
              type="checkbox"
              checked={showSignatures}
              onChange={(e) => setShowSignatures(e.target.checked)}
            />
            <span>Signatures</span>
          </label>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() =>
              downloadPrintableHtml(
                sheetRef.current,
                printDocTitle,
                `${(company?.name || 'Report').replace(/[^a-z0-9]+/gi, '_')}_${reportTitle.replace(/[^a-z0-9]+/gi, '_')}.html`,
                { landscape }
              )
            }
            className="sa-btn"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Save HTML</span>
          </button>
          <button
            type="button"
            onClick={() => printElementHtml(sheetRef.current, printDocTitle, { landscape })}
            className="sa-btn-primary"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print Now</span>
          </button>
          <button type="button" onClick={onClose} className="sa-btn" title="Close (Esc)">
            <X className="w-3.5 h-3.5" />
            <span>Close</span>
          </button>
        </div>
      </div>

      {/* Scrollable A4 Paper Canvas */}
      <div
        className="flex-1 overflow-auto p-5 flex justify-center items-start"
        onClick={onClose}
      >
        <div
          onClick={(e) => e.stopPropagation()}
          style={{
            width: `${pageWidthPx}px`,
            minHeight: landscape ? '740px' : '1120px',
            transform: zoom === 100 ? undefined : `scale(${zoom / 100})`,
            transformOrigin: 'top center',
          }}
          className="bg-white text-[#0f172a] shadow-2xl border border-slate-400 p-7 sm:p-8 shrink-0"
        >
          <div
            ref={sheetRef}
            className={`rp-sheet ${density === 'small' ? 'rp-small' : density === 'large' ? 'rp-large' : 'rp-normal'} ${
              tableStyle === 'grid' ? 'rp-grid' : 'rp-clean'
            }`}
          >
            {demoWatermark && (
              <div
                style={{
                  border: '1.5px dashed #b45309',
                  background: '#fffbeb',
                  color: '#92400e',
                  textAlign: 'center',
                  fontWeight: 700,
                  fontSize: '10px',
                  letterSpacing: '0.08em',
                  padding: '4px 8px',
                  marginBottom: '8px',
                  textTransform: 'uppercase',
                }}
              >
                DEMO / EDUCATIONAL MODE — NOT FOR COMMERCIAL OR STATUTORY FILING
              </div>
            )}
            {showHeader && (
              <div className="rp-header">
                <div>
                  <div className="rp-co-name">{company?.name || 'Smart Accounting'}</div>
                  <div className="rp-co-sub">
                    {[company?.address, company?.state].filter(Boolean).join(', ')}
                    {company?.gstin ? ` · GSTIN: ${company.gstin}` : ''}
                    {company?.pan ? ` · PAN: ${company.pan}` : ''}
                    {company?.phone ? ` · Ph: ${company.phone}` : ''}
                  </div>
                </div>
                <div className="rp-meta">
                  <div className="rp-title">{reportTitle}</div>
                  <div className="rp-period">
                    Period: {formatDateDisplay(periodFrom, company?.dateFormat)} to{' '}
                    {formatDateDisplay(periodTo, company?.dateFormat)}
                  </div>
                  <div className="rp-period">Printed: {printedAtLabel}</div>
                </div>
              </div>
            )}

            <div
              className="rp-body"
              dangerouslySetInnerHTML={{ __html: capturedHtml }}
            />

            {showSignatures && (
              <div className="rp-footer">
                <div className="rp-sign-col">
                  <div className="rp-sign-line">Prepared By</div>
                </div>
                <div className="rp-sign-col">
                  <div className="rp-sign-line">Checked By</div>
                </div>
                <div className="rp-sign-col">
                  <div style={{ fontSize: '9px', color: '#475569' }}>
                    For {company?.name || 'Smart Accounting'}
                  </div>
                  <div className="rp-sign-line">Authorised Signatory</div>
                </div>
              </div>
            )}

            <div className="rp-page-meta">
              <span>{company?.name || 'Smart Accounting'} — {reportTitle}</span>
              <span>Smart Accounting · Classic Edition</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
