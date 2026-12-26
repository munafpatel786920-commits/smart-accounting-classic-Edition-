import type { CurrencyMaster, Voucher } from '../types/accounting';

export interface ForexCurrencyOption {
  code: string;
  symbol: string;
  label: string;
}

export interface ForexTrackerEntry {
  id: string;
  refNo: string;
  date: string;
  direction: 'receivable' | 'payable';
  currencyCode: string;
  foreignAmount: number;
  bookingRate: number;
  currentRate: number;
  partyLedgerId: string;
  forexLedgerId: string;
  posted?: boolean;
  voucherId?: string;
}

export const FX_ENTRIES_KEY = (cid: string) => `sa_forex_entries_${cid}`;
export const FX_RATES_KEY = (cid: string) => `sa_forex_rates_${cid}`;

export const DEFAULT_FX_RATES: Record<string, number> = {
  USD: 84.0,
  EUR: 91.5,
  GBP: 106.5,
  AED: 22.87,
  SAR: 22.4,
  SGD: 62.5,
};

export const STANDARD_FX_CURRENCIES: ForexCurrencyOption[] = [
  { code: 'USD', symbol: '$', label: 'US Dollar' },
  { code: 'AED', symbol: 'د.إ', label: 'UAE Dirham' },
  { code: 'EUR', symbol: '€', label: 'Euro' },
  { code: 'GBP', symbol: '£', label: 'British Pound' },
  { code: 'SAR', symbol: '﷼', label: 'Saudi Riyal' },
  { code: 'SGD', symbol: 'S$', label: 'Singapore Dollar' },
];

export function inferBaseCurrencyCode(symbol?: string): string {
  const s = (symbol || '').trim();
  if (s === '$' || s.toUpperCase() === 'USD') return 'USD';
  if (s === '€' || s.toUpperCase() === 'EUR') return 'EUR';
  if (s === '£' || s.toUpperCase() === 'GBP') return 'GBP';
  if (s === 'د.إ' || s.toUpperCase() === 'AED') return 'AED';
  if (s === '﷼' || s.toUpperCase() === 'SAR') return 'SAR';
  if (s.toUpperCase() === 'S$' || s.toUpperCase() === 'SGD') return 'SGD';
  return 'INR';
}

export function getCurrencyOptions(customCurrencies?: CurrencyMaster[], baseSymbol?: string): ForexCurrencyOption[] {
  const baseCode = inferBaseCurrencyCode(baseSymbol);
  const map = new Map<string, ForexCurrencyOption>();
  for (const c of STANDARD_FX_CURRENCIES) {
    if (c.code !== baseCode) map.set(c.code, c);
  }
  for (const c of customCurrencies || []) {
    const code = (c.formalName || c.symbol || '').trim().toUpperCase();
    const sym = (c.symbol || code).trim();
    if (!code || code === baseCode) continue;
    // Accept 3-letter ISO-like codes from custom masters cleanly
    const isoCode = /^[A-Z]{3}$/.test(code)
      ? code
      : /^[A-Z]{3}$/.test(sym.toUpperCase())
      ? sym.toUpperCase()
      : '';
    if (isoCode && !map.has(isoCode)) {
      map.set(isoCode, { code: isoCode, symbol: sym || isoCode, label: c.formalName || isoCode });
    }
  }
  return Array.from(map.values());
}

export function getCurrencySymbol(code: string, customCurrencies?: CurrencyMaster[]): string {
  const upper = code.trim().toUpperCase();
  const std = STANDARD_FX_CURRENCIES.find((c) => c.code === upper);
  if (std) return std.symbol;
  const custom = (customCurrencies || []).find(
    (c) => (c.formalName || '').trim().toUpperCase() === upper || (c.symbol || '').trim().toUpperCase() === upper
  );
  return custom?.symbol || upper;
}

export function loadForexRates(companyId: string, customCurrencies?: CurrencyMaster[]): Record<string, number> {
  const merged: Record<string, number> = { ...DEFAULT_FX_RATES };
  for (const c of customCurrencies || []) {
    const iso = (c.formalName || c.symbol || '').trim().toUpperCase();
    if (/^[A-Z]{3}$/.test(iso) && Number(c.exchangeRate) > 0) {
      merged[iso] = Number(c.exchangeRate);
    }
  }
  try {
    const raw = localStorage.getItem(FX_RATES_KEY(companyId));
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, number>;
      for (const [k, v] of Object.entries(parsed)) {
        const num = Number(v);
        if (Number.isFinite(num) && num > 0) merged[k.toUpperCase()] = num;
      }
    }
  } catch {
    // ignore storage errors
  }
  return merged;
}

export function saveForexRates(companyId: string, rates: Record<string, number>): void {
  try {
    localStorage.setItem(FX_RATES_KEY(companyId), JSON.stringify(rates));
  } catch {
    // ignore storage errors
  }
}

export function loadForexEntries(companyId: string): ForexTrackerEntry[] {
  try {
    const raw = localStorage.getItem(FX_ENTRIES_KEY(companyId));
    return raw ? (JSON.parse(raw) as ForexTrackerEntry[]) : [];
  } catch {
    return [];
  }
}

export function saveForexEntries(companyId: string, entries: ForexTrackerEntry[]): void {
  try {
    localStorage.setItem(FX_ENTRIES_KEY(companyId), JSON.stringify(entries));
  } catch {
    // ignore storage errors
  }
}

/**
 * Fetches live exchange rates expressed as: 1 Foreign Currency = X Base Currency.
 */
export async function fetchLiveForexRates(
  baseCurrencyCode: string,
  targetCodes: string[]
): Promise<{ rates: Record<string, number>; updatedAt: string }> {
  const base = (baseCurrencyCode || 'INR').toUpperCase();
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(`https://open.er-api.com/v6/latest/${encodeURIComponent(base)}`, {
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`Rate feed returned HTTP ${res.status}`);
    const data = (await res.json()) as {
      result?: string;
      time_last_update_utc?: string;
      rates?: Record<string, number>;
    };
    if (!data?.rates || typeof data.rates !== 'object') {
      throw new Error('Invalid exchange rate response');
    }
    const out: Record<string, number> = {};
    for (const code of targetCodes) {
      const upper = code.toUpperCase();
      if (upper === base) {
        out[upper] = 1;
        continue;
      }
      const perOneBase = Number(data.rates[upper]);
      if (Number.isFinite(perOneBase) && perOneBase > 0) {
        // Convert (1 Base = X Foreign) -> (1 Foreign = 1/X Base)
        out[upper] = Number((1 / perOneBase).toFixed(4));
      }
    }
    if (Object.keys(out).length === 0) {
      throw new Error('No matching currency rates found');
    }
    return {
      rates: out,
      updatedAt: data.time_last_update_utc || new Date().toISOString(),
    };
  } finally {
    window.clearTimeout(timeout);
  }
}

/**
 * Syncs a saved foreign-currency Sales/Purchase/Credit Note/Debit Note voucher
 * into the Forex Gain/Loss tracker storage used by Automation Tools.
 */
export function upsertVoucherForexEntry(
  companyId: string,
  voucher: Voucher,
  fallbackForexLedgerId = ''
): void {
  if (!voucher.currencyCode || !voucher.exchangeRate || voucher.exchangeRate <= 0) return;
  const isReceivable = voucher.voucherType === 'Sales' || voucher.voucherType === 'Debit Note';
  const isPayable = voucher.voucherType === 'Purchase' || voucher.voucherType === 'Credit Note';
  if (!isReceivable && !isPayable) return;

  const basePaise = voucher.totalDebitPaise || voucher.totalCreditPaise || 0;
  const foreignAmount =
    voucher.foreignAmount && voucher.foreignAmount > 0
      ? voucher.foreignAmount
      : Number((basePaise / 100 / voucher.exchangeRate).toFixed(2));
  if (foreignAmount <= 0) return;

  const rates = loadForexRates(companyId);
  const currentRate = rates[voucher.currencyCode.toUpperCase()] || voucher.exchangeRate;
  const entryId = `fx_vch_${voucher.id}`;
  const entries = loadForexEntries(companyId);
  const existingIdx = entries.findIndex((e) => e.id === entryId);

  const nextEntry: ForexTrackerEntry = {
    id: entryId,
    voucherId: voucher.id,
    refNo: `${voucher.voucherType === 'Sales' ? 'INV' : voucher.voucherType === 'Purchase' ? 'BILL' : 'VCH'}-${voucher.voucherNo}`,
    date: voucher.date,
    direction: isReceivable ? 'receivable' : 'payable',
    currencyCode: voucher.currencyCode.toUpperCase(),
    foreignAmount,
    bookingRate: voucher.exchangeRate,
    currentRate,
    partyLedgerId: voucher.partyLedgerId || voucher.entries[0]?.ledgerId || '',
    forexLedgerId: (existingIdx >= 0 ? entries[existingIdx].forexLedgerId : '') || fallbackForexLedgerId,
    posted: existingIdx >= 0 ? entries[existingIdx].posted : false,
  };

  if (existingIdx >= 0) {
    entries[existingIdx] = nextEntry;
  } else {
    entries.unshift(nextEntry);
  }
  saveForexEntries(companyId, entries);
}
