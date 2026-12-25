import type { Voucher } from '../types/accounting';
import { formatDateDisplay, formatMoney } from './money';

export type EditLogAction = 'CREATE' | 'ALTER' | 'CANCEL' | 'RESTORE' | 'DELETE';

export interface EditLogDiff {
  field: string;
  before: string;
  after: string;
}

export interface VoucherEditLogEntry {
  id: string;
  companyId: string;
  voucherId: string;
  voucherType: string;
  voucherNo: string;
  date: string;
  action: EditLogAction;
  revision: number;
  userName: string;
  userEmail: string;
  timestampIso: string;
  summary: string;
  totalPaise: number;
  partyName: string;
  diffs: EditLogDiff[];
  snapshot?: {
    date: string;
    voucherNo: string;
    voucherType: string;
    partyLedgerName?: string;
    totalDebitPaise: number;
    narration?: string;
  };
}

export interface MsmeSupplierConfig {
  ledgerId: string;
  isMsme: boolean;
  udyamNo?: string;
  category?: 'Micro' | 'Small' | 'Medium';
  hasWrittenAgreement?: boolean;
  agreedDays?: number; // max 45 under Sec 43B(h); 15 if no written agreement
}

const EDIT_LOG_PREFIX = 'sa_edit_log_v1_';
const MSME_PREFIX = 'sa_msme_suppliers_v1_';
const MAX_LOGS_PER_COMPANY = 500;

export function loadVoucherEditLogs(companyId: string): VoucherEditLogEntry[] {
  try {
    const raw = localStorage.getItem(`${EDIT_LOG_PREFIX}${companyId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveVoucherEditLogs(companyId: string, logs: VoucherEditLogEntry[]) {
  try {
    localStorage.setItem(
      `${EDIT_LOG_PREFIX}${companyId}`,
      JSON.stringify(logs.slice(0, MAX_LOGS_PER_COMPANY))
    );
  } catch {
    // ignore storage quota errors
  }
}

export function loadMsmeConfigs(companyId: string): Record<string, MsmeSupplierConfig> {
  try {
    const raw = localStorage.getItem(`${MSME_PREFIX}${companyId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveMsmeConfigs(companyId: string, map: Record<string, MsmeSupplierConfig>) {
  try {
    localStorage.setItem(`${MSME_PREFIX}${companyId}`, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

function getStatusLabel(v?: Partial<Voucher> | null): string {
  if (!v) return '—';
  if (v.isCancelled) return 'Cancelled';
  if (v.isOptional || v.voucherType === 'Optional') return 'Optional';
  if (v.voucherType === 'Memorandum') return 'Memorandum';
  return 'Active';
}

function fmtAmt(paise: number, symbol = '₹'): string {
  return formatMoney(paise || 0, { symbol, decimals: 2, showZero: true });
}

function summarizeEntries(entries: Voucher['entries'] | undefined, symbol: string): string {
  if (!entries || entries.length === 0) return '—';
  return entries
    .map((e) => `${e.drCr} ${e.ledgerName}: ${fmtAmt(e.amountPaise, symbol)}`)
    .join(' | ');
}

function summarizeItems(lines: Voucher['inventoryLines'] | undefined, symbol: string): string {
  if (!lines || lines.length === 0) return '—';
  return lines
    .map((l) => `${l.stockItemName} (${l.quantity} @ ${fmtAmt(l.ratePaise, symbol)})`)
    .join(' | ');
}

export function computeVoucherDiffs(
  before: Voucher | null | undefined,
  after: Partial<Voucher> | null | undefined,
  symbol = '₹'
): EditLogDiff[] {
  const diffs: EditLogDiff[] = [];

  if (!before && after) {
    diffs.push({ field: 'Voucher No', before: '—', after: after.voucherNo || 'Auto' });
    diffs.push({ field: 'Date', before: '—', after: after.date ? formatDateDisplay(after.date) : '—' });
    if (after.partyLedgerName) diffs.push({ field: 'Party', before: '—', after: after.partyLedgerName });
    diffs.push({
      field: 'Amount (Dr)',
      before: '—',
      after: fmtAmt(after.totalDebitPaise || 0, symbol),
    });
    diffs.push({ field: 'Status', before: '—', after: getStatusLabel(after) });
    if (after.narration) diffs.push({ field: 'Narration', before: '—', after: after.narration });
    if (after.entries?.length) {
      diffs.push({ field: 'Accounting Lines', before: '—', after: summarizeEntries(after.entries, symbol) });
    }
    if (after.inventoryLines?.length) {
      diffs.push({ field: 'Item Lines', before: '—', after: summarizeItems(after.inventoryLines, symbol) });
    }
    return diffs;
  }

  if (before && !after) {
    diffs.push({ field: 'Voucher No', before: before.voucherNo, after: 'DELETED' });
    diffs.push({ field: 'Date', before: formatDateDisplay(before.date), after: '—' });
    if (before.partyLedgerName) diffs.push({ field: 'Party', before: before.partyLedgerName, after: '—' });
    diffs.push({ field: 'Amount (Dr)', before: fmtAmt(before.totalDebitPaise, symbol), after: '—' });
    diffs.push({ field: 'Status', before: getStatusLabel(before), after: 'Deleted' });
    if (before.narration) diffs.push({ field: 'Narration', before: before.narration, after: '—' });
    if (before.entries?.length) {
      diffs.push({ field: 'Accounting Lines', before: summarizeEntries(before.entries, symbol), after: '—' });
    }
    if (before.inventoryLines?.length) {
      diffs.push({ field: 'Item Lines', before: summarizeItems(before.inventoryLines, symbol), after: '—' });
    }
    return diffs;
  }

  if (!before || !after) return diffs;

  const check = (field: string, bVal: string, aVal: string) => {
    if (bVal !== aVal) diffs.push({ field, before: bVal || '—', after: aVal || '—' });
  };

  check('Voucher No', before.voucherNo || '', after.voucherNo || '');
  check(
    'Date',
    before.date ? formatDateDisplay(before.date) : '',
    after.date ? formatDateDisplay(after.date) : ''
  );
  check('Reference No', before.referenceNo || '', after.referenceNo || '');
  check('Party', before.partyLedgerName || '', after.partyLedgerName || '');
  check('Status', getStatusLabel(before), getStatusLabel(after));
  check('Amount (Dr)', fmtAmt(before.totalDebitPaise, symbol), fmtAmt(after.totalDebitPaise || 0, symbol));
  check('Amount (Cr)', fmtAmt(before.totalCreditPaise, symbol), fmtAmt(after.totalCreditPaise || 0, symbol));
  check('Narration', before.narration || '', after.narration || '');
  check(
    'Accounting Lines',
    summarizeEntries(before.entries, symbol),
    summarizeEntries(after.entries, symbol)
  );
  check(
    'Item Lines',
    summarizeItems(before.inventoryLines, symbol),
    summarizeItems(after.inventoryLines, symbol)
  );

  if (diffs.length === 0) {
    diffs.push({ field: 'Record', before: 'Saved', after: 'Re-saved (no field changes)' });
  }
  return diffs;
}

export function recordVoucherEditLog(params: {
  companyId: string;
  currencySymbol?: string;
  action: EditLogAction;
  before: Voucher | null;
  after: Voucher | null;
  userName: string;
  userEmail: string;
}) {
  const { companyId, currencySymbol = '₹', action, before, after, userName, userEmail } = params;
  const ref = after || before;
  if (!ref) return;

  const diffs = computeVoucherDiffs(before, after, currencySymbol);
  const existing = loadVoucherEditLogs(companyId);
  const prevCount = existing.filter((l) => l.voucherId === ref.id).length;

  const summary =
    action === 'CREATE'
      ? `Created ${ref.voucherType} #${ref.voucherNo} (${fmtAmt(ref.totalDebitPaise, currencySymbol)})`
      : action === 'DELETE'
        ? `Deleted ${ref.voucherType} #${ref.voucherNo} (${fmtAmt(ref.totalDebitPaise, currencySymbol)})`
        : action === 'CANCEL'
          ? `Cancelled ${ref.voucherType} #${ref.voucherNo}`
          : action === 'RESTORE'
            ? `Restored ${ref.voucherType} #${ref.voucherNo}`
            : `Altered ${ref.voucherType} #${ref.voucherNo} (${diffs.length} change${diffs.length === 1 ? '' : 's'})`;

  const entry: VoucherEditLogEntry = {
    id: `el_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    companyId,
    voucherId: ref.id,
    voucherType: ref.voucherType,
    voucherNo: ref.voucherNo,
    date: ref.date,
    action,
    revision: after?.revision || prevCount + 1,
    userName: userName || userEmail || 'User',
    userEmail: userEmail || '',
    timestampIso: new Date().toISOString(),
    summary,
    totalPaise: ref.totalDebitPaise || ref.totalCreditPaise || 0,
    partyName: ref.partyLedgerName || ref.entries?.[0]?.ledgerName || '',
    diffs,
    snapshot:
      action === 'DELETE' && before
        ? {
            date: before.date,
            voucherNo: before.voucherNo,
            voucherType: before.voucherType,
            partyLedgerName: before.partyLedgerName,
            totalDebitPaise: before.totalDebitPaise,
            narration: before.narration,
          }
        : undefined,
  };

  saveVoucherEditLogs(companyId, [entry, ...existing]);
}

export function getMsmeStatutoryLimitDays(cfg?: MsmeSupplierConfig): number {
  if (!cfg || !cfg.isMsme) return 0;
  if (cfg.hasWrittenAgreement) {
    const d = Number(cfg.agreedDays || 45);
    return Math.min(45, Math.max(1, d));
  }
  return 15;
}
