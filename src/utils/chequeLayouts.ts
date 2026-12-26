import type { ChequeBookRange, CompanyDataset, Ledger, Voucher } from '../types/accounting';
import { isGroupDescendant } from './constants';

export interface ChequeFieldPos {
  x: number; // mm from left
  y: number; // mm from top
}

export interface ChequeTemplate {
  presetId: string;
  label: string;
  widthMm: number;
  heightMm: number;
  dateBoxSpacingMm: number;
  payee: ChequeFieldPos;
  date: ChequeFieldPos;
  words1: ChequeFieldPos;
  words2: ChequeFieldPos;
  amount: ChequeFieldPos;
  acPayee: ChequeFieldPos;
  showAcPayee: boolean;
}

export const CHEQUE_PRESETS: ChequeTemplate[] = [
  {
    presetId: 'cts_standard',
    label: 'CTS-2010 Standard (202×93mm)',
    widthMm: 202,
    heightMm: 93,
    dateBoxSpacingMm: 5.5,
    payee: { x: 24, y: 24 },
    date: { x: 152, y: 9 },
    words1: { x: 32, y: 34 },
    words2: { x: 18, y: 42 },
    amount: { x: 155, y: 38 },
    acPayee: { x: 14, y: 8 },
    showAcPayee: true,
  },
  {
    presetId: 'hdfc',
    label: 'HDFC Bank (CTS)',
    widthMm: 202,
    heightMm: 92,
    dateBoxSpacingMm: 5.6,
    payee: { x: 22, y: 23 },
    date: { x: 151, y: 8 },
    words1: { x: 33, y: 33 },
    words2: { x: 16, y: 41 },
    amount: { x: 154, y: 37 },
    acPayee: { x: 12, y: 7 },
    showAcPayee: true,
  },
  {
    presetId: 'sbi',
    label: 'State Bank of India (SBI)',
    widthMm: 202,
    heightMm: 93,
    dateBoxSpacingMm: 5.5,
    payee: { x: 23, y: 25 },
    date: { x: 153, y: 10 },
    words1: { x: 32, y: 35 },
    words2: { x: 17, y: 43 },
    amount: { x: 156, y: 39 },
    acPayee: { x: 14, y: 8 },
    showAcPayee: true,
  },
  {
    presetId: 'icici',
    label: 'ICICI Bank (CTS)',
    widthMm: 203,
    heightMm: 93,
    dateBoxSpacingMm: 5.4,
    payee: { x: 25, y: 23 },
    date: { x: 154, y: 9 },
    words1: { x: 34, y: 33 },
    words2: { x: 18, y: 41 },
    amount: { x: 156, y: 37 },
    acPayee: { x: 14, y: 7 },
    showAcPayee: true,
  },
  {
    presetId: 'axis',
    label: 'Axis Bank (CTS)',
    widthMm: 202,
    heightMm: 92,
    dateBoxSpacingMm: 5.5,
    payee: { x: 22, y: 24 },
    date: { x: 151, y: 9 },
    words1: { x: 31, y: 34 },
    words2: { x: 16, y: 42 },
    amount: { x: 155, y: 38 },
    acPayee: { x: 12, y: 8 },
    showAcPayee: true,
  },
];

const TPL_KEY = (companyId: string, bankLedgerId: string) =>
  `sa_cheque_tpl_${companyId}_${bankLedgerId || 'default'}`;

export function loadChequeTemplate(companyId: string, bankLedgerId: string): ChequeTemplate {
  try {
    const raw = localStorage.getItem(TPL_KEY(companyId, bankLedgerId));
    if (raw) {
      const parsed = JSON.parse(raw) as ChequeTemplate;
      if (parsed && typeof parsed.widthMm === 'number') return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return { ...CHEQUE_PRESETS[0] };
}

export function saveChequeTemplate(companyId: string, bankLedgerId: string, tpl: ChequeTemplate): void {
  try {
    localStorage.setItem(TPL_KEY(companyId, bankLedgerId), JSON.stringify(tpl));
  } catch {
    // ignore storage errors
  }
}

export function splitAmountWordsTwoLines(words: string, maxFirstLine = 48): [string, string] {
  const clean = (words || '').trim();
  if (clean.length <= maxFirstLine) return [clean, ''];
  const cut = clean.lastIndexOf(' ', maxFirstLine);
  if (cut <= 0) return [clean.slice(0, maxFirstLine), clean.slice(maxFirstLine)];
  return [clean.slice(0, cut).trim(), clean.slice(cut + 1).trim()];
}

export function dateToDigitsDDMMYYYY(isoDate: string): string[] {
  if (!isoDate || isoDate.length < 10) return ['', '', '', '', '', '', '', ''];
  const [y, m, d] = isoDate.slice(0, 10).split('-');
  const full = `${d || '01'}${m || '01'}${y || '2026'}`.slice(0, 8);
  return full.split('');
}

export function printChequeLeaf(params: {
  template: ChequeTemplate;
  payeeName: string;
  dateIso: string;
  amountFormatted: string;
  wordsLine1: string;
  wordsLine2: string;
  showAcPayee: boolean;
  showGuideBorder: boolean;
}): void {
  const { template, payeeName, dateIso, amountFormatted, wordsLine1, wordsLine2, showAcPayee, showGuideBorder } = params;
  const digits = dateToDigitsDDMMYYYY(dateIso);
  const esc = (s: string) =>
    (s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  const dateSpans = digits
    .map(
      (dg, idx) =>
        `<span style="position:absolute;left:${(template.date.x + idx * template.dateBoxSpacingMm).toFixed(1)}mm;top:${template.date.y.toFixed(1)}mm;width:4.5mm;text-align:center;font-weight:700;font-size:12pt;font-family:'IBM Plex Mono','Courier New',monospace;">${esc(dg)}</span>`
    )
    .join('');

  const html = `<!doctype html>
<html>
<head>
<meta charset="UTF-8" />
<title>Cheque Print</title>
<style>
  @page { size: ${template.widthMm}mm ${template.heightMm}mm; margin: 0; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 0; background: #fff; font-family: 'Segoe UI', Arial, sans-serif; color: #000; }
  .leaf {
    position: relative;
    width: ${template.widthMm}mm;
    height: ${template.heightMm}mm;
    overflow: hidden;
    ${showGuideBorder ? 'border: 1px dashed #64748b;' : ''}
  }
</style>
</head>
<body>
  <div class="leaf">
    ${
      showAcPayee
        ? `<div style="position:absolute;left:${template.acPayee.x}mm;top:${template.acPayee.y}mm;transform:rotate(-22deg);border-top:1.5px solid #000;border-bottom:1.5px solid #000;padding:1px 6px;font-size:8.5pt;font-weight:700;letter-spacing:0.5px;">A/C PAYEE ONLY</div>`
        : ''
    }
    ${dateSpans}
    <div style="position:absolute;left:${template.payee.x}mm;top:${template.payee.y}mm;font-size:11.5pt;font-weight:700;letter-spacing:0.2px;">${esc(payeeName)}</div>
    <div style="position:absolute;left:${template.words1.x}mm;top:${template.words1.y}mm;font-size:10.5pt;font-weight:600;max-width:118mm;">${esc(wordsLine1)}</div>
    ${
      wordsLine2
        ? `<div style="position:absolute;left:${template.words2.x}mm;top:${template.words2.y}mm;font-size:10.5pt;font-weight:600;max-width:130mm;">${esc(wordsLine2)}</div>`
        : ''
    }
    <div style="position:absolute;left:${template.amount.x}mm;top:${template.amount.y}mm;font-size:12pt;font-weight:700;font-family:'IBM Plex Mono','Courier New',monospace;">**${esc(amountFormatted)}/-</div>
  </div>
</body>
</html>`;

  const old = document.getElementById('ca-cheque-print-frame');
  if (old?.parentNode) old.parentNode.removeChild(old);
  const iframe = document.createElement('iframe');
  iframe.id = 'ca-cheque-print-frame';
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '1px';
  iframe.style.height = '1px';
  iframe.style.opacity = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const cleanup = () => {
    window.setTimeout(() => {
      if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
    }, 300);
  };
  window.setTimeout(cleanup, 60000);

  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  if (!doc || !iframe.contentWindow) {
    cleanup();
    return;
  }
  doc.open();
  doc.write(html);
  doc.close();
  iframe.contentWindow.addEventListener('afterprint', cleanup);
  window.setTimeout(() => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } catch {
      cleanup();
    }
  }, 150);
}

export interface PdcRow {
  voucher: Voucher;
  direction: 'issued' | 'received';
  chequeNo: string;
  chequeDate: string;
  bankLedgerId: string;
  bankLedgerName: string;
  partyLedgerId: string;
  partyName: string;
  amountPaise: number;
  status: 'upcoming' | 'due_today' | 'overdue' | 'cleared';
  daysDiff: number; // positive = future days, negative = overdue days
}

export function getBankLedgers(dataset: CompanyDataset): Ledger[] {
  return dataset.ledgers.filter((l) =>
    isGroupDescendant(l.underGroupId, 'grp_bank', dataset.groups)
  );
}

export function extractPdcRows(dataset: CompanyDataset, todayIso: string): PdcRow[] {
  const bankLedgers = getBankLedgers(dataset);
  const bankIds = new Set(bankLedgers.map((b) => b.id));
  const todayMs = new Date(todayIso + 'T00:00:00').getTime();

  const out: PdcRow[] = [];
  for (const v of dataset.vouchers) {
    if (v.isCancelled) continue;
    if (v.voucherType !== 'Payment' && v.voucherType !== 'Receipt' && v.voucherType !== 'Contra') {
      continue;
    }
    const bankLine = v.entries.find((e) => bankIds.has(e.ledgerId));
    const chequeLine = v.entries.find((e) => Boolean(e.chequeNo || e.chequeDate));
    const chequeNo = chequeLine?.chequeNo || '';
    const chequeDate = chequeLine?.chequeDate || v.date;
    const isFutureOrOptional = Boolean(v.isOptional) || chequeDate > todayIso || v.date > todayIso;

    if (!bankLine && !chequeLine) continue;
    if (!chequeNo && !isFutureOrOptional) continue;

    const partyLine = v.entries.find((e) => e.ledgerId !== bankLine?.ledgerId);
    const amountPaise = bankLine?.amountPaise || partyLine?.amountPaise || Math.max(v.totalDebitPaise, v.totalCreditPaise);
    const direction: 'issued' | 'received' =
      v.voucherType === 'Receipt' ? 'received' : 'issued';

    const chqMs = new Date(chequeDate + 'T00:00:00').getTime();
    const daysDiff = Number.isFinite(chqMs) && Number.isFinite(todayMs)
      ? Math.round((chqMs - todayMs) / 86400000)
      : 0;

    let status: PdcRow['status'] = 'upcoming';
    if (!v.isOptional && v.reconciledBankDate) {
      status = 'cleared';
    } else if (!v.isOptional && chequeDate <= todayIso) {
      status = 'cleared';
    } else if (daysDiff === 0) {
      status = 'due_today';
    } else if (daysDiff < 0) {
      status = 'overdue';
    } else {
      status = 'upcoming';
    }

    // Only include actual PDCs (optional / future dated / cleared cheque records)
    if (!isFutureOrOptional && !chequeNo) continue;

    out.push({
      voucher: v,
      direction,
      chequeNo: chequeNo || '—',
      chequeDate,
      bankLedgerId: bankLine?.ledgerId || '',
      bankLedgerName: bankLine?.ledgerName || 'Bank Account',
      partyLedgerId: partyLine?.ledgerId || v.partyLedgerId || '',
      partyName: partyLine?.ledgerName || v.partyLedgerName || 'Party',
      amountPaise,
      status,
      daysDiff,
    });
  }

  return out.sort((a, b) => a.chequeDate.localeCompare(b.chequeDate));
}

// ============================================================================
// Cheque Book Range Management & Cheque Register Helpers
// ============================================================================

export function parseChequeNoDigits(raw: string): { num: number; padLen: number } | null {
  const clean = (raw || '').trim();
  if (!/^\d{1,12}$/.test(clean)) return null;
  const num = Number(clean);
  if (!Number.isSafeInteger(num) || num < 0) return null;
  return { num, padLen: clean.length };
}

export function formatChequeLeafNo(num: number, padLen: number): string {
  return String(num).padStart(Math.max(1, padLen), '0');
}

export function normalizeChequeMatchKey(raw: string): string {
  const clean = (raw || '').trim();
  if (!clean) return '';
  if (/^\d+$/.test(clean)) return `n:${Number(clean)}`;
  return `s:${clean.toLowerCase()}`;
}

export function validateChequeBookRange(
  fromStr: string,
  toStr: string,
  existingBooks: ChequeBookRange[] = [],
  excludeBookId?: string
): { ok: true; fromNumber: string; toNumber: string; count: number } | { ok: false; error: string } {
  const f = parseChequeNoDigits(fromStr);
  const t = parseChequeNoDigits(toStr);
  if (!f || !t) {
    return { ok: false, error: 'Enter numeric From and To cheque numbers (e.g. 000101 to 000200).' };
  }
  if (f.num > t.num) {
    return { ok: false, error: 'From Cheque No. cannot be greater than To Cheque No.' };
  }
  const count = t.num - f.num + 1;
  if (count > 1000) {
    return { ok: false, error: 'Maximum 1,000 cheque leaves allowed per cheque book range.' };
  }
  const padLen = Math.max(f.padLen, t.padLen);
  const fromNumber = formatChequeLeafNo(f.num, padLen);
  const toNumber = formatChequeLeafNo(t.num, padLen);

  for (const b of existingBooks) {
    if (excludeBookId && b.id === excludeBookId) continue;
    const bf = parseChequeNoDigits(b.fromNumber);
    const bt = parseChequeNoDigits(b.toNumber);
    if (!bf || !bt) continue;
    if (f.num <= bt.num && t.num >= bf.num) {
      return {
        ok: false,
        error: `Range overlaps with existing cheque book (${b.fromNumber}–${b.toNumber}).`,
      };
    }
  }

  return { ok: true, fromNumber, toNumber, count };
}

interface BankChequeUsageEntry {
  chequeNo: string;
  voucher: Voucher;
  partyName: string;
  amountPaise: number;
  date: string;
  isCancelledVoucher: boolean;
}

export function getBankChequeUsageMap(
  bankLedgerId: string,
  dataset: CompanyDataset,
  excludeVoucherId?: string
): Map<string, BankChequeUsageEntry> {
  const map = new Map<string, BankChequeUsageEntry>();
  if (!bankLedgerId) return map;

  for (const v of dataset.vouchers) {
    if (excludeVoucherId && v.id === excludeVoucherId) continue;
    if (v.voucherType !== 'Payment' && v.voucherType !== 'Contra' && v.voucherType !== 'Receipt') {
      continue;
    }
    const bankLine = v.entries.find((e) => e.ledgerId === bankLedgerId);
    if (!bankLine) continue;
    // Ignore inward Receipt cheques (received from customers), track outgoing Payment / Contra bank instruments
    if (v.voucherType === 'Receipt') continue;

    const chqLine = bankLine.chequeNo
      ? bankLine
      : v.entries.find((e) => Boolean(e.chequeNo));
    const rawChq = (chqLine?.chequeNo || '').trim();
    if (!rawChq) continue;

    const key = normalizeChequeMatchKey(rawChq);
    if (!key) continue;

    const partyLine = v.entries.find((e) => e.ledgerId !== bankLedgerId);
    const partyName =
      v.partyLedgerName || partyLine?.ledgerName || (v.voucherType === 'Contra' ? 'Contra Transfer' : 'Party');
    const amountPaise =
      bankLine.amountPaise || partyLine?.amountPaise || Math.max(v.totalDebitPaise, v.totalCreditPaise);

    const existing = map.get(key);
    // Active voucher always wins over a cancelled voucher with same cheque number
    if (!existing || (existing.isCancelledVoucher && !v.isCancelled)) {
      map.set(key, {
        chequeNo: rawChq,
        voucher: v,
        partyName,
        amountPaise,
        date: chqLine?.chequeDate || v.date,
        isCancelledVoucher: Boolean(v.isCancelled),
      });
    }
  }
  return map;
}

export type ChequeLeafStatus = 'available' | 'issued' | 'cancelled';

export interface ChequeRegisterLeafRow {
  bookId: string;
  bookName: string;
  bookRangeLabel: string;
  chequeNo: string;
  numericNo: number;
  status: ChequeLeafStatus;
  voucher?: Voucher;
  partyName?: string;
  date?: string;
  amountPaise?: number;
  cancelReason?: string;
  cancelSource?: 'manual' | 'voucher';
}

export interface ChequeRegisterSummary {
  totalLeaves: number;
  availableCount: number;
  issuedCount: number;
  cancelledCount: number;
  nextAvailable: { chequeNo: string; bookId: string; bookName: string; remainingInBooks: number } | null;
  rows: ChequeRegisterLeafRow[];
}

export function buildChequeRegister(
  bankLedger: Ledger | undefined,
  dataset: CompanyDataset,
  excludeVoucherId?: string
): ChequeRegisterSummary {
  if (!bankLedger || !bankLedger.chequeBooks?.length) {
    return {
      totalLeaves: 0,
      availableCount: 0,
      issuedCount: 0,
      cancelledCount: 0,
      nextAvailable: null,
      rows: [],
    };
  }

  const usageMap = getBankChequeUsageMap(bankLedger.id, dataset, excludeVoucherId);
  const rows: ChequeRegisterLeafRow[] = [];
  let availableCount = 0;
  let issuedCount = 0;
  let cancelledCount = 0;
  let nextAvailable: ChequeRegisterSummary['nextAvailable'] = null;

  for (const book of bankLedger.chequeBooks) {
    const f = parseChequeNoDigits(book.fromNumber);
    const t = parseChequeNoDigits(book.toNumber);
    if (!f || !t || f.num > t.num) continue;
    const padLen = Math.max(f.padLen, t.padLen);
    const count = Math.min(1000, t.num - f.num + 1);
    const bookLabel = book.bookName?.trim() || `${book.fromNumber}–${book.toNumber}`;
    const rangeLabel = `${book.fromNumber}–${book.toNumber}`;

    const manualCancelledMap = new Map<string, { reason?: string; date?: string }>();
    for (const c of book.cancelledCheques || []) {
      const k = normalizeChequeMatchKey(c.chequeNo);
      if (k) manualCancelledMap.set(k, { reason: c.reason, date: c.date });
    }

    for (let i = 0; i < count; i++) {
      const num = f.num + i;
      const chequeNo = formatChequeLeafNo(num, padLen);
      const key = normalizeChequeMatchKey(chequeNo);
      const used = usageMap.get(key);
      const manualCancel = manualCancelledMap.get(key);

      if (used && !used.isCancelledVoucher) {
        issuedCount += 1;
        rows.push({
          bookId: book.id,
          bookName: bookLabel,
          bookRangeLabel: rangeLabel,
          chequeNo,
          numericNo: num,
          status: 'issued',
          voucher: used.voucher,
          partyName: used.partyName,
          date: used.date,
          amountPaise: used.amountPaise,
        });
      } else if (manualCancel || (used && used.isCancelledVoucher)) {
        cancelledCount += 1;
        rows.push({
          bookId: book.id,
          bookName: bookLabel,
          bookRangeLabel: rangeLabel,
          chequeNo,
          numericNo: num,
          status: 'cancelled',
          voucher: used?.voucher,
          partyName: used?.partyName,
          date: manualCancel?.date || used?.date,
          amountPaise: used?.amountPaise,
          cancelReason: manualCancel?.reason || (used ? `Voucher #${used.voucher.voucherNo} cancelled` : 'Cancelled leaf'),
          cancelSource: manualCancel ? 'manual' : 'voucher',
        });
      } else {
        availableCount += 1;
        if (!nextAvailable && book.active !== false) {
          nextAvailable = {
            chequeNo,
            bookId: book.id,
            bookName: bookLabel,
            remainingInBooks: 0,
          };
        }
        rows.push({
          bookId: book.id,
          bookName: bookLabel,
          bookRangeLabel: rangeLabel,
          chequeNo,
          numericNo: num,
          status: 'available',
        });
      }
    }
  }

  if (nextAvailable) {
    nextAvailable.remainingInBooks = availableCount;
  }

  return {
    totalLeaves: rows.length,
    availableCount,
    issuedCount,
    cancelledCount,
    nextAvailable,
    rows,
  };
}

export function getNextAvailableChequeNo(
  bankLedger: Ledger | undefined,
  dataset: CompanyDataset,
  excludeVoucherId?: string
): { chequeNo: string; bookId: string; bookName: string; remainingInBooks: number } | null {
  return buildChequeRegister(bankLedger, dataset, excludeVoucherId).nextAvailable;
}

export function getChequeNoStatus(
  bankLedger: Ledger | undefined,
  chequeNo: string,
  dataset: CompanyDataset,
  excludeVoucherId?: string
): ChequeRegisterLeafRow | null {
  const key = normalizeChequeMatchKey(chequeNo);
  if (!key || !bankLedger) return null;
  const reg = buildChequeRegister(bankLedger, dataset, excludeVoucherId);
  return reg.rows.find((r) => normalizeChequeMatchKey(r.chequeNo) === key) || null;
}

