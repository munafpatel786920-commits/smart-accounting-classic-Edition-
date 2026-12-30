import * as XLSX from 'xlsx';

export interface PrintDocOptions {
  landscape?: boolean;
  thermalWidth?: '58mm' | '80mm';
}

let printPreviewHandler: (() => void) | null = null;
let demoExportBlocked = false;
let demoExportBlockedCallback: ((msg: string) => void) | null = null;

export function setDemoExportBlocked(blocked: boolean, onBlocked?: (msg: string) => void): void {
  demoExportBlocked = blocked;
  demoExportBlockedCallback = onBlocked || null;
}

function blockDemoExportIfActive(): boolean {
  if (!demoExportBlocked) return false;
  const msg = 'Excel / CSV / JSON exports are disabled in Demo / Free Workspace. Activate a license to unlock.';
  demoExportBlockedCallback?.(msg);
  return true;
}

export function registerPrintPreviewHandler(fn: (() => void) | null): () => void {
  printPreviewHandler = fn;
  return () => {
    if (printPreviewHandler === fn) {
      printPreviewHandler = null;
    }
  };
}

export function exportRowsToExcel(
  rows: Record<string, unknown>[],
  sheetName: string,
  fileName: string
): void {
  if (blockDemoExportIfActive()) return;
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
  XLSX.writeFile(wb, fileName.endsWith('.xlsx') ? fileName : `${fileName}.xlsx`);
}

export function exportRowsToCSV(
  rows: Record<string, unknown>[],
  fileName: string
): void {
  if (blockDemoExportIfActive()) return;
  const ws = XLSX.utils.json_to_sheet(rows);
  const csv = XLSX.utils.sheet_to_csv(ws);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  downloadBlob(blob, fileName.endsWith('.csv') ? fileName : `${fileName}.csv`);
}

export function exportJsonFile(data: unknown, fileName: string): void {
  if (blockDemoExportIfActive()) return;
  const json = JSON.stringify(data, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8;' });
  downloadBlob(blob, fileName.endsWith('.json') ? fileName : `${fileName}.json`);
}

function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export async function parseSpreadsheetFile(file: File): Promise<Record<string, unknown>[]> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });
  const firstSheet = wb.SheetNames[0];
  if (!firstSheet) return [];
  const ws = wb.Sheets[firstSheet];
  return XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' });
}

export function triggerPrint(): void {
  if (printPreviewHandler) {
    printPreviewHandler();
    return;
  }
  window.print();
}

export function buildPrintableHtmlDoc(
  bodyHtml: string,
  title: string,
  opts?: PrintDocOptions
): string {
  const safeTitle = title.replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const isThermal = Boolean(opts?.thermalWidth);
  const thermalW = opts?.thermalWidth || '80mm';
  const pageSize = isThermal
    ? `${thermalW} auto`
    : opts?.landscape
    ? 'A4 landscape'
    : 'A4 portrait';
  const maxWidth = isThermal
    ? thermalW === '58mm'
      ? '52mm'
      : '74mm'
    : opts?.landscape
    ? '1060px'
    : '780px';
  const pageMargin = isThermal ? '2mm' : '10mm';
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${safeTitle}</title>
  <style>
    @page { size: ${pageSize}; margin: ${pageMargin}; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: ${isThermal ? '2mm' : '10px'};
      font-family: ${isThermal ? '"IBM Plex Mono", "Courier New", monospace' : '"DM Sans", "Plus Jakarta Sans", "Segoe UI", Arial, sans-serif'};
      font-size: ${isThermal ? (thermalW === '58mm' ? '9.5px' : '10.5px') : '11px'};
      line-height: ${isThermal ? '1.3' : '1.4'};
      color: #0f172a;
      background: #fff;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .vch-sheet, .inv-sheet { width: 100%; max-width: ${maxWidth}; margin: 0 auto; color: #0f172a; background: #fff; font-size: ${isThermal ? 'inherit' : '11px'}; line-height: ${isThermal ? '1.3' : '1.4'}; }
    .inv-thermal { width: 100%; max-width: ${maxWidth}; margin: 0 auto; font-family: "IBM Plex Mono", "Courier New", monospace; color: #000; background: #fff; }
    .inv-thermal-center { text-align: center; }
    .inv-thermal-rule { border-top: 1px dashed #334155; margin: 5px 0; }
    .inv-thermal-table { width: 100%; border-collapse: collapse; font-size: 9.5px; }
    .inv-thermal-table th, .inv-thermal-table td { padding: 2px 1px; vertical-align: top; border: none; }
    .inv-thermal-table thead th { border-bottom: 1px dashed #334155; border-top: 1px dashed #334155; font-weight: 700; }
    .inv-thermal-kv { display: flex; justify-content: space-between; gap: 6px; font-size: 9.5px; margin: 1px 0; }
    .inv-thermal-grand { display: flex; justify-content: space-between; font-weight: 700; font-size: 12px; border-top: 1px dashed #000; border-bottom: 1px dashed #000; padding: 3px 0; margin: 4px 0; }
    .inv-qr-box { display: inline-flex; flex-direction: column; align-items: center; padding: 4px; border: 1px solid #cbd5e1; background: #fff; }
    .inv-qr-box img { display: block; width: 76px; height: 76px; }
    .inv-mono, .font-mono { font-family: "IBM Plex Mono", "Consolas", monospace; font-variant-numeric: tabular-nums; }
    .tabular-nums { font-variant-numeric: tabular-nums; }
    .text-center, .inv-center { text-align: center; }
    .text-right, .inv-right { text-align: right; }
    .text-left, .inv-left { text-align: left; }
    .uppercase, .inv-upper { text-transform: uppercase; }
    .underline { text-decoration: underline; }
    .font-bold, .inv-bold { font-weight: 700; }
    .font-semibold { font-weight: 600; }
    .inv-muted { color: #475569; font-size: 10px; }

    /* Universal Classic Report Print Preview Sheet (.rp-sheet) */
    .rp-sheet { width: 100%; margin: 0 auto; color: #0f172a; background: #ffffff; }
    .rp-sheet.rp-small { font-size: 9.5px; }
    .rp-sheet.rp-normal { font-size: 10.5px; }
    .rp-sheet.rp-large { font-size: 12px; }

    .rp-header { border-bottom: 2px solid #16324f; padding-bottom: 8px; margin-bottom: 10px; display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
    .rp-co-name { font-size: 16px; font-weight: 700; color: #16324f; text-transform: uppercase; letter-spacing: 0.3px; }
    .rp-co-sub { font-size: 9.5px; color: #334155; margin-top: 2px; line-height: 1.35; }
    .rp-meta { text-align: right; flex-shrink: 0; }
    .rp-title { font-size: 13px; font-weight: 700; color: #0f172a; text-transform: uppercase; letter-spacing: 0.4px; }
    .rp-period { font-size: 9.5px; color: #334155; margin-top: 2px; font-family: "IBM Plex Mono", "Consolas", monospace; }

    .rp-body { width: 100%; color: #0f172a; }
    .rp-body * { box-shadow: none !important; max-height: none !important; overflow: visible !important; }
    .rp-body .sa-card { border: 1px solid #94a3b8; border-radius: 2px; background: #ffffff; margin-bottom: 10px; page-break-inside: auto; }
    .rp-body .sa-section-head { background: #f1f5f9; border-bottom: 1px solid #16324f; padding: 4px 8px; font-weight: 700; color: #16324f; font-size: 10.5px; display: flex; justify-content: space-between; align-items: center; }
    .rp-body .grid { display: grid; gap: 8px; }
    .rp-body .grid-cols-2, .rp-body .sm\\:grid-cols-2, .rp-body .md\\:grid-cols-2, .rp-body .lg\\:grid-cols-2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .rp-body .grid-cols-3, .rp-body .md\\:grid-cols-3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .rp-body .grid-cols-4, .rp-body .sm\\:grid-cols-4, .rp-body .xl\\:grid-cols-4 { grid-template-columns: repeat(4, minmax(0, 1fr)); }
    .rp-body .xl\\:grid-cols-6 { grid-template-columns: repeat(6, minmax(0, 1fr)); }
    .rp-body .lg\\:grid-cols-12 { grid-template-columns: 1fr; }
    .rp-body .lg\\:col-span-8, .rp-body .lg\\:col-span-4 { grid-column: auto; }
    .rp-body .flex { display: flex; }
    .rp-body .flex-col { flex-direction: column; }
    .rp-body .items-center { align-items: center; }
    .rp-body .justify-between { justify-content: space-between; }
    .rp-body .space-y-3 > * + *, .rp-body .space-y-3\\.5 > * + *, .rp-body .space-y-4 > * + * { margin-top: 8px; }
    .rp-body table { width: 100%; border-collapse: collapse; margin: 0; font-size: inherit; page-break-inside: auto; }
    .rp-body thead { display: table-header-group; }
    .rp-body tr { page-break-inside: avoid; page-break-after: auto; }
    .rp-body th, .rp-body td { padding: 3px 6px; vertical-align: top; color: #0f172a; }
    .rp-sheet.rp-small .rp-body th, .rp-sheet.rp-small .rp-body td { padding: 2px 4px; }
    .rp-sheet.rp-large .rp-body th, .rp-sheet.rp-large .rp-body td { padding: 4.5px 7px; }
    .rp-body thead th { background: #eef2f6 !important; color: #0f172a !important; font-weight: 700; border-bottom: 1.5px solid #16324f; }
    .rp-body tfoot td, .rp-body tfoot th { background: #f8fafc !important; font-weight: 700; border-top: 1.5px solid #16324f; }

    .rp-sheet.rp-grid .rp-body th,
    .rp-sheet.rp-grid .rp-body td { border: 1px solid #94a3b8; }
    .rp-sheet.rp-clean .rp-body th,
    .rp-sheet.rp-clean .rp-body td { border: none; border-bottom: 1px solid #cbd5e1; }
    .rp-sheet.rp-clean .rp-body thead th { border-top: 1.5px solid #16324f; border-bottom: 1.5px solid #16324f; }

    .rp-footer { margin-top: 26px; padding-top: 8px; border-top: 1px solid #94a3b8; display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; font-size: 9.5px; color: #334155; page-break-inside: avoid; }
    .rp-sign-col { text-align: center; min-width: 140px; }
    .rp-sign-line { border-top: 1px solid #334155; padding-top: 3px; margin-top: 28px; font-weight: 600; color: #0f172a; }
    .rp-page-meta { margin-top: 10px; display: flex; justify-content: space-between; font-size: 8.5px; color: #64748b; border-top: 1px dashed #cbd5e1; padding-top: 4px; }
    .no-print, .print-only { display: none !important; }

    /* Simple Format */
    .inv-simple { padding: 14px; }
    .inv-simple-head { text-align: center; border-bottom: 2px solid #0f172a; padding-bottom: 6px; margin-bottom: 8px; }
    .inv-simple-co { font-size: 15px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.3px; }
    .inv-simple-title { font-size: 12px; font-weight: 700; text-transform: uppercase; text-decoration: underline; margin-top: 5px; }
    .inv-simple-meta { display: grid; grid-template-columns: 1.25fr 1fr; gap: 12px; border-bottom: 1px solid #0f172a; padding-bottom: 6px; margin-bottom: 8px; }
    .inv-simple-table { width: 100%; border-collapse: collapse; margin-top: 4px; }
    .inv-simple-table th, .inv-simple-table td { border: 1px solid #334155; padding: 4px 6px; vertical-align: top; font-size: 10.5px; }
    .inv-simple-table thead th { background: #f1f5f9; font-weight: 700; }
    .inv-simple-table tfoot td { background: #f8fafc; }
    .inv-simple-words { margin-top: 8px; font-size: 10.5px; }
    .inv-simple-sign { display: flex; justify-content: space-between; align-items: flex-end; margin-top: 34px; font-size: 10.5px; page-break-inside: avoid; }

    /* Professional Format */
    .inv-pro { padding: 8px; }
    .inv-pro-frame { border: 1.5px solid #0f172a; background: #fff; }
    .inv-pro-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; padding: 10px 12px; border-bottom: 1.5px solid #0f172a; background: #f8fafc; }
    .inv-pro-brand { display: flex; align-items: flex-start; gap: 10px; flex: 1; }
    .inv-pro-logo { width: 42px; height: 42px; background: #0f172a; color: #2dd4bf; border: 1px solid #0f766e; font-weight: 700; font-size: 14px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; letter-spacing: 0.5px; border-radius: 6px; }
    .inv-pro-co { font-size: 15px; font-weight: 700; color: #0f172a; text-transform: uppercase; letter-spacing: 0.3px; }
    .inv-pro-co-sub { font-size: 10px; color: #334155; line-height: 1.35; margin-top: 2px; }
    .inv-pro-docbox { text-align: right; min-width: 175px; }
    .inv-pro-doctitle { font-size: 14px; font-weight: 700; color: #0f766e; text-transform: uppercase; letter-spacing: 0.6px; }
    .inv-pro-badge { display: inline-block; margin-top: 2px; padding: 1px 6px; border: 1px solid #0f766e; font-size: 8.5px; font-weight: 700; color: #0f172a; text-transform: uppercase; background: #f0fdfa; }
    .inv-pro-docno { margin-top: 5px; font-size: 11px; font-weight: 700; color: #0f172a; }

    .inv-pro-grid-2 { display: grid; grid-template-columns: 1.25fr 1fr; border-bottom: 1px solid #0f172a; }
    .inv-pro-cell { padding: 8px 10px; font-size: 10.5px; }
    .inv-pro-cell + .inv-pro-cell { border-left: 1px solid #0f172a; }
    .inv-pro-sec-label { font-size: 9px; font-weight: 700; text-transform: uppercase; color: #0f766e; letter-spacing: 0.5px; margin-bottom: 2px; }
    .inv-pro-party-name { font-size: 11.5px; font-weight: 700; color: #0f172a; }
    .inv-pro-shipto { margin-top: 6px; padding-top: 5px; border-top: 1px dashed #94a3b8; }

    .inv-pro-kv { width: 100%; border-collapse: collapse; margin: 0; }
    .inv-pro-kv td { border: none; padding: 1.5px 2px; font-size: 10px; vertical-align: top; }
    .inv-pro-kv td:first-child { color: #475569; font-weight: 600; width: 46%; }
    .inv-pro-kv td:last-child { text-align: right; font-weight: 700; color: #0f172a; }

    .inv-pro-table { width: 100%; border-collapse: collapse; margin: 0; }
    .inv-pro-table th, .inv-pro-table td { border-top: 1px solid #cbd5e1; border-right: 1px solid #cbd5e1; border-bottom: 1px solid #cbd5e1; border-left: none; padding: 4px 5px; font-size: 10px; vertical-align: top; }
    .inv-pro-table th:last-child, .inv-pro-table td:last-child { border-right: none; }
    .inv-pro-table thead th { background: #f1f5f9; color: #0f172a; font-weight: 700; border-top: none; border-bottom: 1px solid #0f172a; text-transform: uppercase; font-size: 9px; }

    .inv-pro-summary-split { display: grid; grid-template-columns: 1.25fr 0.95fr; border-bottom: 1px solid #0f172a; page-break-inside: avoid; }
    .inv-pro-summary-left { padding: 8px 10px; display: flex; flex-direction: column; justify-content: space-between; gap: 6px; }
    .inv-pro-summary-right { border-left: 1px solid #0f172a; }
    .inv-pro-totals { width: 100%; border-collapse: collapse; margin: 0; }
    .inv-pro-totals td { border: none; border-bottom: 1px solid #e2e8f0; padding: 3.5px 8px; font-size: 10px; }
    .inv-pro-totals tr:last-child td { border-bottom: none; }
    .inv-pro-grand td { background: #f0fdfa; color: #0f172a; font-weight: 700; font-size: 11.5px; border-top: 1px solid #0f172a; padding: 5px 8px; }

    .inv-pro-hsn { width: 100%; border-collapse: collapse; margin-top: 3px; }
    .inv-pro-hsn th, .inv-pro-hsn td { border: 1px solid #cbd5e1; padding: 2.5px 4px; font-size: 9px; }
    .inv-pro-hsn thead th { background: #f8fafc; color: #0f172a; font-weight: 700; }

    .inv-pro-words-box { background: #f8fafc; border: 1px solid #cbd5e1; padding: 5px 7px; font-size: 10px; }
    .inv-pro-footer-grid { display: grid; grid-template-columns: 1.3fr 0.9fr; page-break-inside: avoid; }
    .inv-pro-footer-left { padding: 8px 10px; font-size: 9.5px; border-right: 1px solid #0f172a; display: flex; flex-direction: column; gap: 5px; }
    .inv-pro-footer-right { padding: 8px 10px; font-size: 10px; display: flex; flex-direction: column; justify-content: space-between; text-align: right; min-height: 78px; }
    .inv-pro-bank { border-bottom: 1px dashed #cbd5e1; padding-bottom: 4px; }
    .inv-pro-sign-line { margin-top: 28px; display: flex; justify-content: space-between; align-items: flex-end; gap: 8px; }

    /* Legacy compatibility */
    .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
    .flex-between { display: flex; justify-content: space-between; align-items: flex-end; }
    .p-6 { padding: 16px; }
    .pb-2 { padding-bottom: 8px; }
    .pt-1 { padding-top: 4px; }
    .pt-10 { padding-top: 40px; }
    .mt-1 { margin-top: 4px; }
    .mb-2 { margin-bottom: 8px; }
    .space-y-3 > * + * { margin-top: 10px; }
    .border-b-2 { border-bottom: 2px solid #000; }
    .border-b { border-bottom: 1px solid #000; }
    .w-8 { width: 32px; }
    .w-28 { width: 112px; }
    .w-32 { width: 128px; }
    table { page-break-inside: auto; }
    tr { page-break-inside: avoid; page-break-after: auto; }
    thead { display: table-header-group; }
  </style>
</head>
<body>
  <div class="vch-sheet">${bodyHtml}</div>
</body>
</html>`;
}

export function printElementHtml(
  el: HTMLElement | null,
  title: string,
  opts?: PrintDocOptions
): void {
  if (!el) {
    window.print();
    return;
  }
  const existing = document.getElementById('ca-print-frame');
  if (existing && existing.parentNode) {
    existing.parentNode.removeChild(existing);
  }

  const html = buildPrintableHtmlDoc(el.innerHTML, title, opts);
  const iframe = document.createElement('iframe');
  iframe.id = 'ca-print-frame';
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '1px';
  iframe.style.height = '1px';
  iframe.style.opacity = '0';
  iframe.style.pointerEvents = 'none';
  iframe.style.border = '0';
  iframe.setAttribute('aria-hidden', 'true');
  document.body.appendChild(iframe);

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    window.setTimeout(() => {
      if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
    }, 300);
  };

  window.setTimeout(cleanup, 60000);

  try {
    const doc = iframe.contentDocument || iframe.contentWindow?.document;
    if (!doc || !iframe.contentWindow) {
      cleanup();
      window.print();
      return;
    }
    doc.open();
    doc.write(html);
    doc.close();

    const win = iframe.contentWindow;
    win.addEventListener('afterprint', cleanup);
    window.setTimeout(() => {
      try {
        win.focus();
        win.print();
      } catch {
        cleanup();
        window.print();
      }
    }, 150);
  } catch {
    cleanup();
    window.print();
  }
}

export function downloadPrintableHtml(
  el: HTMLElement | null,
  title: string,
  fileName: string,
  opts?: PrintDocOptions
): void {
  if (!el) return;
  const html = buildPrintableHtmlDoc(el.innerHTML, title, opts);
  const blob = new Blob([html], { type: 'text/html;charset=utf-8;' });
  downloadBlob(blob, fileName.endsWith('.html') ? fileName : `${fileName}.html`);
}
