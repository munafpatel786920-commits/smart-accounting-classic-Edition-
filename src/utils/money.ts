import type { DrCr } from '../types/accounting';

/**
 * Exact integer minor-unit (paise/cents) currency helpers to avoid floating-point drift.
 */
export function toMinor(value: string | number | null | undefined, decimals = 2): number {
  if (value === null || value === undefined || value === '') return 0;
  const factor = Math.pow(10, decimals);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return 0;
    return Math.round(value * factor);
  }
  const cleaned = String(value).replace(/,/g, '').trim();
  if (!cleaned) return 0;
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed)) return 0;
  return Math.round(parsed * factor);
}

export function fromMinor(minor: number, decimals = 2): number {
  const factor = Math.pow(10, decimals);
  return minor / factor;
}

export function formatMoney(
  minor: number,
  options?: { symbol?: string; decimals?: number; showZero?: boolean; locale?: string }
): string {
  const decimals = options?.decimals ?? 2;
  const symbol = options?.symbol ?? '';
  const showZero = options?.showZero ?? false;
  if (!showZero && minor === 0) return '';
  const abs = Math.abs(minor) / Math.pow(10, decimals);
  const formatted = abs.toLocaleString(options?.locale ?? 'en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  const sign = minor < 0 ? '-' : '';
  return `${sign}${symbol}${formatted}`;
}

export function formatDrCr(
  signedDrMinor: number,
  options?: { symbol?: string; decimals?: number; showZero?: boolean }
): string {
  if (signedDrMinor === 0) {
    return options?.showZero ? `${options?.symbol ?? ''}0.00` : '';
  }
  const side: DrCr = signedDrMinor >= 0 ? 'Dr' : 'Cr';
  return `${formatMoney(Math.abs(signedDrMinor), { ...options, showZero: true })} ${side}`;
}

export function calcPercentMinor(baseMinor: number, ratePercent: number): number {
  return Math.round((baseMinor * ratePercent) / 100);
}

export function calcDiscountedTaxableMinor(
  quantity: number,
  rateMinor: number,
  discountPercent: number,
  gstRate: number,
  gstInclusive = false
): { grossMinor: number; discountMinor: number; taxableMinor: number; taxMinor: number } {
  const grossMinor = Math.round(quantity * rateMinor);
  const discountMinor = Math.round((grossMinor * (discountPercent || 0)) / 100);
  const afterDiscount = grossMinor - discountMinor;
  if (gstInclusive && gstRate > 0) {
    const taxableMinor = Math.round((afterDiscount * 100) / (100 + gstRate));
    return {
      grossMinor,
      discountMinor,
      taxableMinor,
      taxMinor: afterDiscount - taxableMinor,
    };
  }
  const taxMinor = Math.round((afterDiscount * (gstRate || 0)) / 100);
  return {
    grossMinor,
    discountMinor,
    taxableMinor: afterDiscount,
    taxMinor,
  };
}

export function makeSafeId(prefix = 'rec'): string {
  const rand = Math.random().toString(36).slice(2, 9);
  const ts = Date.now().toString(36);
  return `${prefix}_${ts}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

export function formatDateDisplay(iso: string, fmt = 'DD-MM-YYYY'): string {
  if (!iso || iso.length < 10) return iso || '';
  const [y, m, d] = iso.slice(0, 10).split('-');
  if (fmt === 'MM-DD-YYYY') return `${m}-${d}-${y}`;
  if (fmt === 'YYYY-MM-DD') return `${y}-${m}-${d}`;
  return `${d}-${m}-${y}`;
}

export function dateToIsoLocal(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function todayIso(): string {
  return dateToIsoLocal(new Date());
}

export function addDaysIsoLocal(isoDate: string, days: number): string {
  const base = (isoDate || '').slice(0, 10);
  const d = /^\d{4}-\d{2}-\d{2}$/.test(base) ? new Date(`${base}T00:00:00`) : new Date();
  if (Number.isNaN(d.getTime())) return todayIso();
  d.setDate(d.getDate() + days);
  return dateToIsoLocal(d);
}

export function addMonthsIsoLocal(isoDate: string, months: number): string {
  const base = (isoDate || '').slice(0, 10);
  const d = /^\d{4}-\d{2}-\d{2}$/.test(base) ? new Date(`${base}T00:00:00`) : new Date();
  if (Number.isNaN(d.getTime())) return todayIso();
  const origDay = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + months);
  const maxDayInMonth = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(origDay, maxDayInMonth));
  return dateToIsoLocal(d);
}

export function currentFinancialYear(refDate = new Date()): { fyStart: string; fyEnd: string } {
  const year = refDate.getFullYear();
  const month = refDate.getMonth() + 1;
  const startYear = month >= 4 ? year : year - 1;
  return {
    fyStart: `${startYear}-04-01`,
    fyEnd: `${startYear + 1}-03-31`,
  };
}

export function validateGSTIN(gstin: string): boolean {
  if (!gstin) return true;
  return /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(gstin.trim().toUpperCase());
}

export function validatePAN(pan: string): boolean {
  if (!pan) return true;
  return /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(pan.trim().toUpperCase());
}

const WORDS_ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];
const WORDS_TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function convertTwoDigits(n: number): string {
  if (n < 20) return WORDS_ONES[n];
  return `${WORDS_TENS[Math.floor(n / 10)]}${n % 10 ? ' ' + WORDS_ONES[n % 10] : ''}`;
}

function convertThreeDigits(n: number): string {
  const hundred = Math.floor(n / 100);
  const rem = n % 100;
  const parts: string[] = [];
  if (hundred) parts.push(`${WORDS_ONES[hundred]} Hundred`);
  if (rem) parts.push(convertTwoDigits(rem));
  return parts.join(' ');
}

function convertInternational(n: number): string {
  if (n === 0) return 'Zero';
  const scales = ['', 'Thousand', 'Million', 'Billion', 'Trillion'];
  const parts: string[] = [];
  let rem = n;
  let scaleIdx = 0;
  while (rem > 0 && scaleIdx < scales.length) {
    const chunk = rem % 1000;
    if (chunk > 0) {
      const label = scales[scaleIdx];
      parts.unshift(label ? `${convertThreeDigits(chunk)} ${label}` : convertThreeDigits(chunk));
    }
    rem = Math.floor(rem / 1000);
    scaleIdx += 1;
  }
  return parts.join(' ');
}

const CURRENCY_WORD_LABELS: Record<string, { major: string; minor: string }> = {
  USD: { major: 'US Dollars', minor: 'Cents' },
  AED: { major: 'UAE Dirhams', minor: 'Fils' },
  EUR: { major: 'Euros', minor: 'Cents' },
  GBP: { major: 'Pounds Sterling', minor: 'Pence' },
  SAR: { major: 'Saudi Riyals', minor: 'Halalas' },
  SGD: { major: 'Singapore Dollars', minor: 'Cents' },
  CAD: { major: 'Canadian Dollars', minor: 'Cents' },
  AUD: { major: 'Australian Dollars', minor: 'Cents' },
  QAR: { major: 'Qatari Riyals', minor: 'Dirhams' },
  KWD: { major: 'Kuwaiti Dinars', minor: 'Fils' },
  OMR: { major: 'Omani Rials', minor: 'Baisa' },
  BHD: { major: 'Bahraini Dinars', minor: 'Fils' },
  CHF: { major: 'Swiss Francs', minor: 'Rappen' },
  JPY: { major: 'Japanese Yen', minor: 'Sen' },
  CNY: { major: 'Chinese Yuan', minor: 'Fen' },
};

export function numberToWordsINR(amountMinor: number): string {
  const rupees = Math.floor(Math.abs(amountMinor) / 100);
  const paise = Math.abs(amountMinor) % 100;

  const convert = (n: number): string => {
    if (n === 0) return 'Zero';
    const crore = Math.floor(n / 10000000);
    n %= 10000000;
    const lakh = Math.floor(n / 100000);
    n %= 100000;
    const thousand = Math.floor(n / 1000);
    n %= 1000;
    const hundred = Math.floor(n / 100);
    n %= 100;
    const parts: string[] = [];
    if (crore) parts.push(`${convertTwoDigits(crore)} Crore`);
    if (lakh) parts.push(`${convertTwoDigits(lakh)} Lakh`);
    if (thousand) parts.push(`${convertTwoDigits(thousand)} Thousand`);
    if (hundred) parts.push(`${WORDS_ONES[hundred]} Hundred`);
    if (n) parts.push(convertTwoDigits(n));
    return parts.join(' ');
  };

  const base = `${convert(rupees)} Rupees`;
  return paise > 0 ? `${base} and ${convertTwoDigits(paise)} Paise Only` : `${base} Only`;
}

export function numberToWordsCurrency(amountMinor: number, currencyCode: string): string {
  const code = (currencyCode || '').trim().toUpperCase();
  if (!code || code === 'INR') return numberToWordsINR(amountMinor);
  const whole = Math.floor(Math.abs(amountMinor) / 100);
  const frac = Math.abs(amountMinor) % 100;
  const labels = CURRENCY_WORD_LABELS[code] || { major: code, minor: 'Cents' };
  const base = `${convertInternational(whole)} ${labels.major}`;
  return frac > 0 ? `${base} and ${convertTwoDigits(frac)} ${labels.minor} Only` : `${base} Only`;
}
