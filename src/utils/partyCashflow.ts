import type { Company, CompanyDataset, Ledger, Voucher, VoucherKind } from '../types/accounting';
import { computeLedgerBalances, computeOutstandings, type OutstandingRow } from './accountingEngine';
import { loadCompliancePrefs } from './gstCompliance';
import { formatDateDisplay, formatMoney } from './money';

export type CreditLimitMode = 'warn' | 'block';

export interface CashflowSettings {
  defaultInterestRatePct: number;
  graceDays: number;
  creditLimitMode: CreditLimitMode;
  countryCode: string;
  reminderTemplate: string;
}

const DEFAULT_TEMPLATE =
  'Namaste {party}, this is a gentle payment reminder from {company}. Total pending amount: {amount} ({bills}). {upi_line}Please arrange payment at your earliest convenience. Thank you!';

const SETTINGS_KEY = (companyId: string) => `sa_cashflow_settings_${companyId}`;

export function loadCashflowSettings(companyId?: string): CashflowSettings {
  const fallback: CashflowSettings = {
    defaultInterestRatePct: 18,
    graceDays: 0,
    creditLimitMode: 'warn',
    countryCode: '91',
    reminderTemplate: DEFAULT_TEMPLATE,
  };
  if (!companyId) return fallback;
  try {
    const raw = localStorage.getItem(SETTINGS_KEY(companyId));
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<CashflowSettings>;
    return {
      defaultInterestRatePct:
        typeof parsed.defaultInterestRatePct === 'number' && parsed.defaultInterestRatePct >= 0
          ? parsed.defaultInterestRatePct
          : fallback.defaultInterestRatePct,
      graceDays:
        typeof parsed.graceDays === 'number' && parsed.graceDays >= 0
          ? Math.floor(parsed.graceDays)
          : fallback.graceDays,
      creditLimitMode: parsed.creditLimitMode === 'block' ? 'block' : 'warn',
      countryCode:
        typeof parsed.countryCode === 'string' && parsed.countryCode.trim()
          ? parsed.countryCode.replace(/\D/g, '') || '91'
          : fallback.countryCode,
      reminderTemplate:
        typeof parsed.reminderTemplate === 'string' && parsed.reminderTemplate.trim()
          ? parsed.reminderTemplate
          : fallback.reminderTemplate,
    };
  } catch {
    return fallback;
  }
}

export function saveCashflowSettings(companyId: string, settings: CashflowSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY(companyId), JSON.stringify(settings));
  } catch {
    // ignore storage errors
  }
}

export function normalizeWhatsAppPhone(phone?: string, defaultCountryCode = '91'): string {
  const digits = (phone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10) return `${defaultCountryCode || '91'}${digits}`;
  if (digits.startsWith('0') && digits.length === 11) {
    return `${defaultCountryCode || '91'}${digits.slice(1)}`;
  }
  return digits;
}

export function buildWhatsAppUrl(phone: string | undefined, message: string, countryCode = '91'): string {
  const clean = normalizeWhatsAppPhone(phone, countryCode);
  const enc = encodeURIComponent(message);
  return clean ? `https://wa.me/${clean}?text=${enc}` : `https://wa.me/?text=${enc}`;
}

export function buildMailtoUrl(email: string | undefined, subject: string, body: string): string {
  const to = (email || '').trim();
  return `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

export function buildInvoiceShareMessage(params: {
  company: Company;
  voucherType: VoucherKind;
  voucherNo: string;
  date: string;
  partyName: string;
  amountPaise: number;
}): string {
  const { company, voucherType, voucherNo, date, partyName, amountPaise } = params;
  const amt = formatMoney(amountPaise, {
    symbol: company.currencySymbol,
    decimals: company.decimalPlaces,
    showZero: true,
  });
  const prefs = loadCompliancePrefs(company);
  const upiLine =
    voucherType === 'Sales' && prefs.upiId
      ? `\nPay via UPI: ${prefs.upiId}`
      : '';
  return `Namaste ${partyName},\n\n${voucherType} details from ${company.name}:\nDoc No: ${voucherNo}\nDate: ${formatDateDisplay(date, company.dateFormat)}\nAmount: ${amt}${upiLine}\n\nThank you for your business!`;
}

export function buildLedgerShareMessage(params: {
  company: Company;
  ledgerName: string;
  fromDate: string;
  toDate: string;
  openingText: string;
  debitText: string;
  creditText: string;
  closingText: string;
}): string {
  const { company, ledgerName, fromDate, toDate, openingText, debitText, creditText, closingText } = params;
  return `Namaste ${ledgerName},\n\nAccount Statement Summary from ${company.name}\nPeriod: ${formatDateDisplay(fromDate, company.dateFormat)} to ${formatDateDisplay(toDate, company.dateFormat)}\nOpening: ${openingText}\nTotal Debit: ${debitText}\nTotal Credit: ${creditText}\nClosing Balance: ${closingText}\n\nRegards,\n${company.name}`;
}

export interface OverdueBillInterest {
  bill: OutstandingRow;
  creditPeriodDays: number;
  overdueDays: number;
  dueDate: string;
  interestRatePct: number;
  interestPaise: number;
  totalWithInterestPaise: number;
}

export interface PartyReminderSummary {
  ledgerId: string;
  partyName: string;
  mobile: string;
  email: string;
  creditLimitPaise: number;
  creditPeriodDays: number;
  totalPendingPaise: number;
  overduePendingPaise: number;
  overdueBillCount: number;
  maxOverdueDays: number;
  totalInterestPaise: number;
  bills: OverdueBillInterest[];
  message: string;
}

function addDaysIso(isoDate: string, days: number): string {
  const base = (isoDate || '').slice(0, 10);
  const d = /^\d{4}-\d{2}-\d{2}$/.test(base) ? new Date(`${base}T00:00:00`) : new Date();
  if (Number.isNaN(d.getTime())) return isoDate;
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function computePartyRemindersAndInterest(
  company: Company,
  dataset: CompanyDataset,
  kind: 'receivables' | 'payables',
  asOfDate: string,
  settings: CashflowSettings
): PartyReminderSummary[] {
  const outstandings = computeOutstandings(dataset, kind, asOfDate);
  const prefs = loadCompliancePrefs(company);
  const ledgerMap = new Map<string, Ledger>();
  for (const l of dataset.ledgers) ledgerMap.set(l.id, l);

  const grouped = new Map<string, PartyReminderSummary>();

  for (const row of outstandings) {
    if (row.pendingPaise <= 0) continue;
    const ledger = ledgerMap.get(row.partyLedgerId);
    const creditDays = Math.max(0, ledger?.creditPeriodDays || 0);
    const effectiveLimit = creditDays + settings.graceDays;
    const overdueDays = Math.max(0, row.ageDays - effectiveLimit);
    const interestPaise =
      overdueDays > 0 && settings.defaultInterestRatePct > 0
        ? Math.round(
            (row.pendingPaise * settings.defaultInterestRatePct * overdueDays) / 36500
          )
        : 0;
    const billDetail: OverdueBillInterest = {
      bill: row,
      creditPeriodDays: creditDays,
      overdueDays,
      dueDate: row.date === '2020-01-01' ? asOfDate : addDaysIso(row.date, creditDays),
      interestRatePct: settings.defaultInterestRatePct,
      interestPaise,
      totalWithInterestPaise: row.pendingPaise + interestPaise,
    };

    const existing = grouped.get(row.partyLedgerId);
    if (existing) {
      existing.totalPendingPaise += row.pendingPaise;
      if (overdueDays > 0) {
        existing.overduePendingPaise += row.pendingPaise;
        existing.overdueBillCount += 1;
        existing.maxOverdueDays = Math.max(existing.maxOverdueDays, overdueDays);
      }
      existing.totalInterestPaise += interestPaise;
      existing.bills.push(billDetail);
    } else {
      grouped.set(row.partyLedgerId, {
        ledgerId: row.partyLedgerId,
        partyName: row.partyLedgerName,
        mobile: ledger?.mobile || '',
        email: ledger?.email || '',
        creditLimitPaise: ledger?.creditLimitPaise || 0,
        creditPeriodDays: creditDays,
        totalPendingPaise: row.pendingPaise,
        overduePendingPaise: overdueDays > 0 ? row.pendingPaise : 0,
        overdueBillCount: overdueDays > 0 ? 1 : 0,
        maxOverdueDays: overdueDays,
        totalInterestPaise: interestPaise,
        bills: [billDetail],
        message: '',
      });
    }
  }

  const results = Array.from(grouped.values()).map((p) => {
    const billsText = p.bills
      .slice(0, 4)
      .map(
        (b) =>
          `${b.bill.billRef}: ${formatMoney(b.bill.pendingPaise, {
            symbol: company.currencySymbol,
            decimals: company.decimalPlaces,
            showZero: true,
          })}${b.overdueDays > 0 ? ` (${b.overdueDays}d overdue)` : ''}`
      )
      .join(', ');
    const moreSuffix = p.bills.length > 4 ? ` +${p.bills.length - 4} more` : '';
    const amountFormatted = formatMoney(p.totalPendingPaise, {
      symbol: company.currencySymbol,
      decimals: company.decimalPlaces,
      showZero: true,
    });
    const upiLine =
      kind === 'receivables' && prefs.upiId
        ? `UPI ID: ${prefs.upiId}. `
        : '';
    const template = settings.reminderTemplate || DEFAULT_TEMPLATE;
    p.message = template
      .replace(/\{party\}/g, p.partyName)
      .replace(/\{company\}/g, company.name)
      .replace(/\{amount\}/g, amountFormatted)
      .replace(/\{bills\}/g, `${billsText}${moreSuffix}`)
      .replace(/\{upi_line\}/g, upiLine)
      .replace(/\{upi\}/g, prefs.upiId || '');
    return p;
  });

  return results.sort((a, b) => b.overduePendingPaise - a.overduePendingPaise || b.totalPendingPaise - a.totalPendingPaise);
}

export interface CreditLimitCheckResult {
  hasLimit: boolean;
  limitPaise: number;
  currentExposurePaise: number;
  projectedExposurePaise: number;
  exceeded: boolean;
  nearLimit: boolean;
  exceededByPaise: number;
  utilizationPct: number;
}

export function checkPartyCreditLimit(params: {
  dataset: CompanyDataset;
  partyLedger: Ledger | undefined;
  voucherType: VoucherKind;
  voucherDate: string;
  newTotalPaise: number;
  editingVoucher?: Voucher | null;
}): CreditLimitCheckResult | null {
  const { dataset, partyLedger, voucherType, voucherDate, newTotalPaise, editingVoucher } = params;
  if (!partyLedger || !partyLedger.creditLimitPaise || partyLedger.creditLimitPaise <= 0) {
    return null;
  }
  const isExposureVoucher = voucherType === 'Sales' || voucherType === 'Sales Order' || voucherType === 'Purchase';
  if (!isExposureVoucher) return null;

  const balances = computeLedgerBalances(dataset, '1900-01-01', voucherDate || '2099-12-31');
  const row = balances.find((b) => b.ledger.id === partyLedger.id);
  const rawSignedDr = row ? row.closingSignedDr : 0;

  // Subtract previous contribution of this voucher if editing
  let prevContributionSignedDr = 0;
  if (editingVoucher && editingVoucher.partyLedgerId === partyLedger.id) {
    for (const e of editingVoucher.entries || []) {
      if (e.ledgerId === partyLedger.id) {
        prevContributionSignedDr += e.drCr === 'Dr' ? e.amountPaise : -e.amountPaise;
      }
    }
  }
  const baseSignedDr = rawSignedDr - prevContributionSignedDr;
  const isSalesSide = voucherType === 'Sales' || voucherType === 'Sales Order';
  const currentExposurePaise = isSalesSide
    ? Math.max(0, baseSignedDr)
    : Math.max(0, -baseSignedDr);
  const projectedExposurePaise = currentExposurePaise + Math.max(0, newTotalPaise);
  const limitPaise = partyLedger.creditLimitPaise;
  const exceeded = projectedExposurePaise > limitPaise;
  const utilizationPct = Math.round((projectedExposurePaise / limitPaise) * 100);
  return {
    hasLimit: true,
    limitPaise,
    currentExposurePaise,
    projectedExposurePaise,
    exceeded,
    nearLimit: !exceeded && utilizationPct >= 85,
    exceededByPaise: Math.max(0, projectedExposurePaise - limitPaise),
    utilizationPct,
  };
}
