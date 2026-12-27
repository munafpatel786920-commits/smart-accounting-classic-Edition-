import type { Company, Ledger, Voucher } from '../types/accounting';
import { dateToIsoLocal, formatDateDisplay, formatMoney, numberToWordsINR, todayIso, toMinor } from './money';

export interface ParsedBankStmtRow {
  idx: number;
  date: string; // YYYY-MM-DD
  rawDate: string;
  description: string;
  refNo: string;
  debitPaise: number;  // withdrawal in bank statement (matches Cr in books)
  creditPaise: number; // deposit in bank statement (matches Dr in books)
  matchedVoucherId?: string;
  matchedVoucherNo?: string;
  matchedParty?: string;
  matchReason?: 'Ref + Amount' | 'Amount + Date' | 'Amount Only' | 'Already Reconciled' | 'Unmatched';
  selected: boolean;
}

export interface BookBankRow {
  voucher: Voucher;
  drCr: 'Dr' | 'Cr';
  amount: number;
  chequeNo?: string;
}

function normalizeDateIso(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (!s) return todayIso();
  // Already YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  // DD/MM/YYYY or DD-MM-YYYY or DD/MM/YY
  const m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/);
  if (m) {
    const dd = m[1].padStart(2, '0');
    const mm = m[2].padStart(2, '0');
    let yyyy = m[3];
    if (yyyy.length === 2) yyyy = `20${yyyy}`;
    return `${yyyy}-${mm}-${dd}`;
  }
  // Excel numeric serial date (epoch Dec 30 1899 in local calendar)
  const num = Number(s);
  if (Number.isFinite(num) && num > 25000 && num < 80000) {
    const d = new Date(1899, 11, 30);
    d.setDate(d.getDate() + Math.round(num));
    if (!Number.isNaN(d.getTime())) return dateToIsoLocal(d);
  }
  return todayIso();
}

function pickField(row: Record<string, unknown>, candidates: string[]): unknown {
  const keys = Object.keys(row);
  for (const c of candidates) {
    const exact = keys.find((k) => k.trim().toLowerCase() === c.toLowerCase());
    if (exact !== undefined && row[exact] !== '' && row[exact] !== undefined) return row[exact];
  }
  for (const c of candidates) {
    const fuzzy = keys.find((k) => k.trim().toLowerCase().includes(c.toLowerCase()));
    if (fuzzy !== undefined && row[fuzzy] !== '' && row[fuzzy] !== undefined) return row[fuzzy];
  }
  return '';
}

function dateDiffDays(a: string, b: string): number {
  const ta = new Date(`${a}T00:00:00`).getTime();
  const tb = new Date(`${b}T00:00:00`).getTime();
  if (Number.isNaN(ta) || Number.isNaN(tb)) return 999;
  return Math.abs(Math.round((ta - tb) / 86400000));
}

export function matchBankStatementRows(
  rawRows: Record<string, unknown>[],
  bookRows: BookBankRow[]
): ParsedBankStmtRow[] {
  const usedVoucherIds = new Set<string>();
  const results: ParsedBankStmtRow[] = [];

  rawRows.forEach((raw, idx) => {
    const rawDate = String(
      pickField(raw, ['date', 'txn date', 'transaction date', 'value date', 'bankdate'])
    ).trim();
    const date = normalizeDateIso(rawDate);
    const description = String(
      pickField(raw, ['description', 'narration', 'particulars', 'remarks', 'details'])
    ).trim();
    const refNo = String(
      pickField(raw, ['chq / ref no', 'cheque no', 'chq no', 'ref no', 'utr', 'reference', 'cheque', 'ref'])
    ).trim();

    let debitPaise = toMinor(String(pickField(raw, ['debit', 'withdrawal', 'dr', 'paid']) || 0));
    let creditPaise = toMinor(String(pickField(raw, ['credit', 'deposit', 'cr', 'received']) || 0));

    if (debitPaise === 0 && creditPaise === 0) {
      const amtRaw = pickField(raw, ['amount', 'txn amount']);
      const typeRaw = String(pickField(raw, ['type', 'dr/cr', 'drcr', 'indicator'])).toLowerCase();
      const amtPaise = toMinor(String(amtRaw || 0));
      if (amtPaise > 0) {
        if (typeRaw.startsWith('d') || typeRaw.includes('withdraw')) debitPaise = amtPaise;
        else creditPaise = amtPaise;
      }
    }

    if (debitPaise <= 0 && creditPaise <= 0) return;

    // Bank Credit (deposit) matches Book Debit (receipt); Bank Debit (withdrawal) matches Book Credit (payment)
    const expectedBookSide: 'Dr' | 'Cr' = creditPaise > 0 ? 'Dr' : 'Cr';
    const targetAmt = creditPaise > 0 ? creditPaise : debitPaise;

    const cleanRef = refNo.replace(/\W+/g, '').toLowerCase();

    // 1. Check exact match on Ref + Amount + Side (unreconciled first)
    let matched: BookBankRow | undefined;
    let matchReason: ParsedBankStmtRow['matchReason'] = 'Unmatched';

    const candidates = bookRows.filter(
      (b) => !usedVoucherIds.has(b.voucher.id) && b.drCr === expectedBookSide && b.amount === targetAmt
    );

    if (cleanRef.length >= 3) {
      matched = candidates.find((c) => {
        const bookRef = (c.chequeNo || c.voucher.referenceNo || c.voucher.voucherNo || '')
          .replace(/\W+/g, '')
          .toLowerCase();
        return bookRef.length >= 3 && (bookRef.includes(cleanRef) || cleanRef.includes(bookRef));
      });
      if (matched) matchReason = 'Ref + Amount';
    }

    if (!matched && candidates.length > 0) {
      // 2. Closest date within 10 days (prefer unreconciled)
      const sorted = [...candidates].sort((a, b) => {
        const aRec = a.voucher.reconciledBankDate ? 1 : 0;
        const bRec = b.voucher.reconciledBankDate ? 1 : 0;
        if (aRec !== bRec) return aRec - bRec;
        return dateDiffDays(a.voucher.date, date) - dateDiffDays(b.voucher.date, date);
      });
      matched = sorted[0];
      if (matched.voucher.reconciledBankDate) {
        matchReason = 'Already Reconciled';
      } else if (dateDiffDays(matched.voucher.date, date) <= 10) {
        matchReason = 'Amount + Date';
      } else {
        matchReason = 'Amount Only';
      }
    }

    if (matched) usedVoucherIds.add(matched.voucher.id);

    results.push({
      idx,
      date,
      rawDate: rawDate || date,
      description,
      refNo,
      debitPaise,
      creditPaise,
      matchedVoucherId: matched?.voucher.id,
      matchedVoucherNo: matched?.voucher.voucherNo,
      matchedParty: matched?.voucher.partyLedgerName || matched?.voucher.voucherType,
      matchReason,
      selected: Boolean(matched && !matched.voucher.reconciledBankDate),
    });
  });

  return results;
}

function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export interface DepositSlipLine {
  chequeNo: string;
  chequeDate: string;
  bankBranch: string;
  partyName: string;
  amountPaise: number;
}

export function buildDepositSlipHtml(params: {
  company: Company;
  bankName: string;
  accountNo: string;
  branchName: string;
  slipDate: string;
  lines: DepositSlipLine[];
}): string {
  const { company, bankName, accountNo, branchName, slipDate, lines } = params;
  const sym = company.currencySymbol || '₹';
  const dec = company.decimalPlaces ?? 2;
  const fmt = (p: number) => formatMoney(p, { symbol: sym, decimals: dec, showZero: true });
  const totalPaise = lines.reduce((s, l) => s + l.amountPaise, 0);
  const words = numberToWordsINR(totalPaise);

  const renderCopy = (title: string) => `
    <div style="border:1.5px solid #0f1f35;border-radius:3px;padding:14px;margin-bottom:18px;font-family:Inter,Segoe UI,Arial,sans-serif;color:#0f172a;background:#fff;">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #0f1f35;padding-bottom:8px;margin-bottom:10px;">
        <div>
          <div style="font-size:15px;font-weight:800;color:#0f1f35;letter-spacing:0.02em;">${escapeHtml(bankName || 'BANK')} — DEPOSIT SLIP</div>
          <div style="font-size:11px;color:#475569;margin-top:2px;">Branch: ${escapeHtml(branchName || 'Main Branch')} &nbsp;|&nbsp; A/c No: <strong>${escapeHtml(accountNo || '—')}</strong></div>
        </div>
        <div style="text-align:right;">
          <div style="font-size:10px;font-weight:700;text-transform:uppercase;padding:2px 6px;border:1px solid #0f1f35;border-radius:2px;display:inline-block;">${escapeHtml(title)}</div>
          <div style="font-size:11px;margin-top:4px;">Date: <strong>${escapeHtml(formatDateDisplay(slipDate))}</strong></div>
        </div>
      </div>

      <div style="font-size:11.5px;margin-bottom:8px;">
        <strong>Account Holder:</strong> ${escapeHtml(company.name)}
        ${company.address ? ` &nbsp;|&nbsp; <span style="color:#475569;">${escapeHtml(company.address)}</span>` : ''}
      </div>

      <table style="width:100%;border-collapse:collapse;font-size:11.5px;">
        <thead>
          <tr style="background:#f1f5f9;">
            <th style="border:1px solid #94a3b8;padding:5px 7px;text-align:center;width:32px;">#</th>
            <th style="border:1px solid #94a3b8;padding:5px 7px;text-align:left;width:110px;">Cheque / Ref No</th>
            <th style="border:1px solid #94a3b8;padding:5px 7px;text-align:left;width:85px;">Chq Date</th>
            <th style="border:1px solid #94a3b8;padding:5px 7px;text-align:left;">Drawer / Party Name</th>
            <th style="border:1px solid #94a3b8;padding:5px 7px;text-align:left;width:130px;">Bank / Branch</th>
            <th style="border:1px solid #94a3b8;padding:5px 7px;text-align:right;width:105px;">Amount (${escapeHtml(sym)})</th>
          </tr>
        </thead>
        <tbody>
          ${lines
            .map(
              (l, i) => `
            <tr>
              <td style="border:1px solid #cbd5e1;padding:5px 7px;text-align:center;">${i + 1}</td>
              <td style="border:1px solid #cbd5e1;padding:5px 7px;font-family:monospace;font-weight:700;">${escapeHtml(l.chequeNo || 'CASH')}</td>
              <td style="border:1px solid #cbd5e1;padding:5px 7px;font-family:monospace;">${escapeHtml(l.chequeDate ? formatDateDisplay(l.chequeDate) : '—')}</td>
              <td style="border:1px solid #cbd5e1;padding:5px 7px;">${escapeHtml(l.partyName || '—')}</td>
              <td style="border:1px solid #cbd5e1;padding:5px 7px;color:#475569;">${escapeHtml(l.bankBranch || '—')}</td>
              <td style="border:1px solid #cbd5e1;padding:5px 7px;text-align:right;font-family:monospace;font-weight:700;">${escapeHtml(fmt(l.amountPaise))}</td>
            </tr>
          `
            )
            .join('')}
        </tbody>
        <tfoot>
          <tr style="background:#f8fafc;">
            <td colspan="5" style="border:1px solid #94a3b8;padding:6px 7px;font-weight:800;text-align:right;">Total (${lines.length} instrument${lines.length === 1 ? '' : 's'})</td>
            <td style="border:1px solid #94a3b8;padding:6px 7px;text-align:right;font-family:monospace;font-weight:800;font-size:13px;">${escapeHtml(fmt(totalPaise))}</td>
          </tr>
        </tfoot>
      </table>

      <div style="margin-top:8px;font-size:11px;"><strong>In Words:</strong> ${escapeHtml(words)}</div>
      <div style="display:flex;justify-content:space-between;margin-top:26px;font-size:10.5px;color:#334155;">
        <div>Deposited By (Signature &amp; Mobile)</div>
        <div>Cashier / Bank Stamp &amp; Initials</div>
      </div>
    </div>
  `;

  return `<div>${renderCopy('Bank Copy')}<div style="border-top:1px dashed #64748b;margin:10px 0 18px;text-align:center;font-size:9.5px;color:#64748b;line-height:0;"><span style="background:#fff;padding:0 8px;">CUT HERE</span></div>${renderCopy('Customer Counterfoil')}</div>`;
}

export function buildPaymentAdviceHtml(params: {
  company: Company;
  voucher: Voucher;
  supplierLedger?: Ledger;
  bankLedgerName: string;
  utrOrChequeNo: string;
  paymentMode: string;
}): string {
  const { company, voucher, supplierLedger, bankLedgerName, utrOrChequeNo, paymentMode } = params;
  const sym = company.currencySymbol || '₹';
  const dec = company.decimalPlaces ?? 2;
  const fmt = (p: number) => formatMoney(p, { symbol: sym, decimals: dec, showZero: true });
  const totalPaise = voucher.totalDebitPaise || voucher.totalCreditPaise || 0;
  const partyLines = voucher.entries.filter((e) => e.drCr === 'Dr');

  return `
    <div style="max-width:740px;margin:0 auto;border:1.5px solid #0f1f35;border-radius:3px;padding:24px;font-family:Inter,Segoe UI,Arial,sans-serif;color:#0f172a;background:#fff;">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #0f1f35;padding-bottom:12px;margin-bottom:16px;">
        <div>
          <div style="font-size:19px;font-weight:800;color:#0f1f35;">${escapeHtml(company.name)}</div>
          <div style="font-size:11.5px;color:#475569;margin-top:3px;">${escapeHtml(company.address || '')}${company.city ? `, ${escapeHtml(company.city)}` : ''}${company.state ? ` — ${escapeHtml(company.state)}` : ''}</div>
          <div style="font-size:11px;color:#475569;margin-top:2px;">${company.gstin ? `GSTIN: <strong>${escapeHtml(company.gstin)}</strong>` : ''}${company.phone ? ` &nbsp;|&nbsp; Ph: ${escapeHtml(company.phone)}` : ''}${company.email ? ` &nbsp;|&nbsp; ${escapeHtml(company.email)}` : ''}</div>
        </div>
        <div style="text-align:right;">
          <div style="font-size:14px;font-weight:800;letter-spacing:0.06em;color:#0f766e;">PAYMENT ADVICE</div>
          <div style="font-size:11.5px;font-family:monospace;margin-top:4px;">Ref #: <strong>${escapeHtml(voucher.voucherNo)}</strong></div>
          <div style="font-size:11.5px;font-family:monospace;">Date: <strong>${escapeHtml(formatDateDisplay(voucher.date))}</strong></div>
        </div>
      </div>

      <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-bottom:16px;font-size:12px;">
        <div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:3px;padding:10px;">
          <div style="font-size:10px;font-weight:700;text-transform:uppercase;color:#64748b;margin-bottom:4px;">Paid To (Supplier)</div>
          <div style="font-weight:800;font-size:13.5px;">${escapeHtml(supplierLedger?.name || voucher.partyLedgerName || partyLines[0]?.ledgerName || 'Supplier')}</div>
          ${supplierLedger?.address ? `<div style="color:#475569;margin-top:2px;">${escapeHtml(supplierLedger.address)}</div>` : ''}
          ${supplierLedger?.gstin ? `<div style="color:#475569;font-family:monospace;margin-top:2px;">GSTIN: ${escapeHtml(supplierLedger.gstin)}</div>` : ''}
          ${supplierLedger?.mobile ? `<div style="color:#475569;margin-top:2px;">Ph: ${escapeHtml(supplierLedger.mobile)}</div>` : ''}
        </div>
        <div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:3px;padding:10px;">
          <div style="font-size:10px;font-weight:700;text-transform:uppercase;color:#64748b;margin-bottom:4px;">Payment Details</div>
          <div><strong>Bank / Mode:</strong> ${escapeHtml(bankLedgerName || 'Bank')} (${escapeHtml(paymentMode)})</div>
          <div style="margin-top:3px;"><strong>UTR / Cheque No:</strong> <span style="font-family:monospace;font-weight:700;">${escapeHtml(utrOrChequeNo || '—')}</span></div>
          <div style="margin-top:3px;"><strong>Cleared Date:</strong> ${escapeHtml(voucher.reconciledBankDate ? formatDateDisplay(voucher.reconciledBankDate) : formatDateDisplay(voucher.date))}</div>
        </div>
      </div>

      <table style="width:100%;border-collapse:collapse;font-size:12px;">
        <thead>
          <tr style="background:#0f1f35;color:#fff;">
            <th style="padding:7px 10px;text-align:left;width:36px;">#</th>
            <th style="padding:7px 10px;text-align:left;">Particulars / Account</th>
            <th style="padding:7px 10px;text-align:left;width:110px;">Ref Type</th>
            <th style="padding:7px 10px;text-align:left;width:130px;">Bill / Inv Ref</th>
            <th style="padding:7px 10px;text-align:right;width:130px;">Amount (${escapeHtml(sym)})</th>
          </tr>
        </thead>
        <tbody>
          ${partyLines
            .map(
              (e, i) => `
            <tr>
              <td style="border-bottom:1px solid #cbd5e1;padding:7px 10px;">${i + 1}</td>
              <td style="border-bottom:1px solid #cbd5e1;padding:7px 10px;font-weight:600;">${escapeHtml(e.ledgerName)}</td>
              <td style="border-bottom:1px solid #cbd5e1;padding:7px 10px;color:#475569;">${escapeHtml(e.billRefType || 'On Account')}</td>
              <td style="border-bottom:1px solid #cbd5e1;padding:7px 10px;font-family:monospace;font-weight:700;">${escapeHtml(e.billRefName || '—')}</td>
              <td style="border-bottom:1px solid #cbd5e1;padding:7px 10px;text-align:right;font-family:monospace;font-weight:700;">${escapeHtml(fmt(e.amountPaise))}</td>
            </tr>
          `
            )
            .join('')}
        </tbody>
        <tfoot>
          <tr style="background:#f1f5f9;">
            <td colspan="4" style="padding:9px 10px;text-align:right;font-weight:800;">Total Payment Released</td>
            <td style="padding:9px 10px;text-align:right;font-family:monospace;font-weight:800;font-size:14px;color:#0f1f35;">${escapeHtml(fmt(totalPaise))}</td>
          </tr>
        </tfoot>
      </table>

      <div style="margin-top:10px;font-size:11.5px;"><strong>Amount in Words:</strong> ${escapeHtml(numberToWordsINR(totalPaise))}</div>
      ${voucher.narration ? `<div style="margin-top:8px;font-size:11.5px;color:#475569;"><strong>Remarks:</strong> ${escapeHtml(voucher.narration)}</div>` : ''}

      <div style="margin-top:34px;display:flex;justify-content:space-between;align-items:flex-end;font-size:11px;color:#475569;">
        <div>This is a computer-generated Payment Advice. Please acknowledge receipt.</div>
        <div style="text-align:center;">
          <div style="border-top:1px solid #0f172a;padding-top:4px;min-width:160px;font-weight:700;color:#0f172a;">Authorized Signatory</div>
          <div style="font-size:10px;">For ${escapeHtml(company.name)}</div>
        </div>
      </div>
    </div>
  `;
}
