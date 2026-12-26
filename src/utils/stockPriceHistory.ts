import type { StandardRateEntry, StockItem } from '../types/accounting';

export const ZERO_VALUE_REASONS = [
  'Free Sample',
  'Warranty Replacement',
  'Complimentary',
  'Bonus / Scheme',
  'Internal Transfer',
  'Other',
] as const;

export interface EffectiveRateResolution {
  ratePaise: number;
  effectiveFrom?: string;
  note?: string;
  isFromHistory: boolean;
}

export function sortRateHistory(
  entries: StandardRateEntry[] | undefined,
  dir: 'asc' | 'desc' = 'asc'
): StandardRateEntry[] {
  if (!Array.isArray(entries) || entries.length === 0) return [];
  const mult = dir === 'asc' ? 1 : -1;
  return [...entries].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom) * mult);
}

export function sanitizeRateHistory(entries: StandardRateEntry[] | undefined): StandardRateEntry[] {
  if (!Array.isArray(entries) || entries.length === 0) return [];
  const byDate = new Map<string, StandardRateEntry>();
  for (const e of entries) {
    const dt = (e?.effectiveFrom || '').trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dt)) continue;
    const ratePaise = Math.max(0, Math.round(Number(e.ratePaise) || 0));
    const note = (e.note || '').trim().slice(0, 80);
    byDate.set(dt, {
      effectiveFrom: dt,
      ratePaise,
      ...(note ? { note } : {}),
    });
  }
  return Array.from(byDate.values())
    .sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom))
    .slice(-100);
}

/**
 * Resolves the active standard rate as of `asOfDate` (YYYY-MM-DD).
 * Picks the entry with the latest `effectiveFrom <= asOfDate`,
 * otherwise falls back to `fallbackPaise` on the Stock Item master.
 */
export function getEffectiveStandardRate(
  history: StandardRateEntry[] | undefined,
  asOfDate: string | undefined,
  fallbackPaise: number
): EffectiveRateResolution {
  const safeFallback = Math.max(0, Math.round(Number(fallbackPaise) || 0));
  if (!Array.isArray(history) || history.length === 0) {
    return { ratePaise: safeFallback, isFromHistory: false };
  }
  const targetDate = (asOfDate || '').trim().slice(0, 10) || '9999-12-31';
  let best: StandardRateEntry | null = null;
  for (const entry of history) {
    if (!entry?.effectiveFrom) continue;
    if (entry.effectiveFrom <= targetDate) {
      if (!best || entry.effectiveFrom >= best.effectiveFrom) {
        best = entry;
      }
    }
  }
  if (!best) {
    return { ratePaise: safeFallback, isFromHistory: false };
  }
  return {
    ratePaise: Math.max(0, Math.round(Number(best.ratePaise) || 0)),
    effectiveFrom: best.effectiveFrom,
    note: best.note,
    isFromHistory: true,
  };
}

export function getEffectiveItemCost(
  item: StockItem | undefined,
  asOfDate: string | undefined
): EffectiveRateResolution {
  if (!item) return { ratePaise: 0, isFromHistory: false };
  const fallback = item.purchaseRatePaise || item.openingRatePaise || item.salesRatePaise || 0;
  return getEffectiveStandardRate(item.standardCostHistory, asOfDate, fallback);
}

export function getEffectiveItemSellingPrice(
  item: StockItem | undefined,
  asOfDate: string | undefined
): EffectiveRateResolution {
  if (!item) return { ratePaise: 0, isFromHistory: false };
  const fallback = item.salesRatePaise || 0;
  return getEffectiveStandardRate(item.standardPriceHistory, asOfDate, fallback);
}
