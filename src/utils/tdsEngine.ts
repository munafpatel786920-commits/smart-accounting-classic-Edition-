import type { Company, CompanyDataset, Ledger, TdsSection, Voucher } from '../types/accounting';
import { isPostingVoucher } from './accountingEngine';
import { isGroupDescendant } from './constants';
import { formatDateDisplay, makeSafeId } from './money';

export const TDS_CHALLANS_KEY = 'sa_tds_challans_v1_';
export const TDS_DEDUCTOR_KEY = 'sa_tds_deductor_v1_';

export type TdsQuarter = 'Q1' | 'Q2' | 'Q3' | 'Q4';

export interface TdsChallanDeductionRef {
  key: string; // `${voucherId}:${entryIdx}`
  voucherId: string;
  voucherNo: string;
  date: string;
  deducteeId: string;
  deducteeName: string;
  pan: string;
  sectionCode: string;
  baseAmountPaise: number;
  tdsRate: number;
  tdsPaise: number;
}

export interface TdsChallan {
  id: string;
  challanNo: string;
  sectionId: string;
  sectionCode: string;
  natureOfPayment: string;
  majorHead: '0020' | '0021'; // 0020 Company, 0021 Non-Company
  minorHead: '200' | '400'; // 200 TDS/TCS Payable by Taxpayer, 400 Regular Assessment
  assessmentYear: string;
  fyLabel: string;
  quarter: TdsQuarter;
  periodFrom: string;
  periodTo: string;
  depositDate: string;
  bsrCode: string;
  bankChallanSerial: string;
  bankName: string;
  taxPaise: number;
  surchargePaise: number;
  cessPaise: number;
  interestPaise: number;
  penaltyPaise: number;
  totalPaise: number;
  deductions: TdsChallanDeductionRef[];
  status: 'Pending' | 'Deposited';
  notes?: string;
  createdAt: string;
}

export interface TdsDeductorMeta {
  tan: string;
  deductorCategory: 'Company' | 'Firm / LLP' | 'Individual / HUF' | 'Other';
  responsiblePerson: string;
  designation: string;
}

export interface TdsDeductionRecord {
  key: string;
  voucherId: string;
  voucherNo: string;
  voucherType: string;
  date: string;
  quarter: TdsQuarter;
  dueDate: string;
  entryIdx: number;
  deducteeId: string;
  deducteeName: string;
  deducteePan: string;
  missingPan: boolean;
  sectionId: string;
  sectionCode: string;
  sectionName: string;
  nature: 'TDS' | 'TCS';
  baseAmountPaise: number;
  tdsRate: number;
  tdsAmountPaise: number;
  challanId?: string;
  challanNo?: string;
  bsrCode?: string;
  bankChallanSerial?: string;
  depositDate?: string;
  status: 'Pending' | 'Deposited';
  voucher: Voucher;
}

export interface TdsEvaluation {
  section: TdsSection;
  fyStart: string;
  fyEnd: string;
  priorBasePaise: number;
  priorTdsPaise: number;
  billBasePaise: number;
  projectedBasePaise: number;
  singleThresholdPaise: number;
  aggregateThresholdPaise: number;
  thresholdCrossed: boolean;
  thresholdReason: string;
  status: 'below_threshold' | 'crossed_now' | 'already_crossed' | 'forced';
  baseRate: number;
  effectiveRate: number;
  noPanApplied: boolean;
  tdsAmountPaise: number;
}

export function getIndianFyBounds(dateIso: string, fallbackStart?: string, fallbackEnd?: string): {
  fyStart: string;
  fyEnd: string;
  fyLabel: string;
  assessmentYear: string;
} {
  const ref = dateIso && dateIso.length >= 10 ? dateIso : fallbackStart || new Date().toISOString().slice(0, 10);
  const y = Number(ref.slice(0, 4)) || new Date().getFullYear();
  const m = Number(ref.slice(5, 7)) || 4;
  const startYear = m >= 4 ? y : y - 1;
  const endYear = startYear + 1;
  return {
    fyStart: `${startYear}-04-01`,
    fyEnd: `${endYear}-03-31`,
    fyLabel: `${startYear}-${String(endYear).slice(-2)}`,
    assessmentYear: `${endYear}-${String(endYear + 1).slice(-2)}`,
  };
}

export function getQuarterFromDate(dateIso: string): TdsQuarter {
  const m = Number((dateIso || '').slice(5, 7)) || 4;
  if (m >= 4 && m <= 6) return 'Q1';
  if (m >= 7 && m <= 9) return 'Q2';
  if (m >= 10 && m <= 12) return 'Q3';
  return 'Q4';
}

export function getQuarterBounds(fyStart: string, quarter: TdsQuarter): { from: string; to: string; label: string } {
  const yr = Number((fyStart || '').slice(0, 4)) || new Date().getFullYear();
  if (quarter === 'Q1') return { from: `${yr}-04-01`, to: `${yr}-06-30`, label: `Q1 (Apr–Jun ${yr})` };
  if (quarter === 'Q2') return { from: `${yr}-07-01`, to: `${yr}-09-30`, label: `Q2 (Jul–Sep ${yr})` };
  if (quarter === 'Q3') return { from: `${yr}-10-01`, to: `${yr}-12-31`, label: `Q3 (Oct–Dec ${yr})` };
  return { from: `${yr + 1}-01-01`, to: `${yr + 1}-03-31`, label: `Q4 (Jan–Mar ${yr + 1})` };
}

export function dueDateForTdsDeduction(dateIso: string): string {
  if (!dateIso || dateIso.length < 10) return '';
  const y = Number(dateIso.slice(0, 4));
  const m = Number(dateIso.slice(5, 7));
  if (!y || !m) return '';
  // March deductions are due on 30 April; all other months on 7th of next month
  if (m === 3) return `${y}-04-30`;
  if (m === 12) return `${y + 1}-01-07`;
  return `${y}-${String(m + 1).padStart(2, '0')}-07`;
}

export function getAggregateThresholdPaise(section: TdsSection): number {
  const code = (section.code || '').toUpperCase().replace(/\s+/g, '');
  if (code.startsWith('194C')) {
    // Sec 194C: ₹30,000 single bill OR ₹1,00,000 aggregate per FY
    return Math.max(section.thresholdPaise, 10000000);
  }
  return section.thresholdPaise;
}

export function hasValidPan(pan?: string): boolean {
  const clean = (pan || '').trim().toUpperCase();
  return /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(clean);
}

export function getEffectiveTdsRate(
  section: TdsSection,
  party?: Ledger | null,
  overrideRate?: number | null
): { effectiveRate: number; noPanApplied: boolean } {
  if (overrideRate !== undefined && overrideRate !== null && Number.isFinite(overrideRate) && overrideRate >= 0) {
    return { effectiveRate: overrideRate, noPanApplied: false };
  }
  if (section.nature === 'TDS' && party && !hasValidPan(party.pan)) {
    // Section 206AA: 20% higher rate when valid PAN is missing
    return { effectiveRate: Math.max(section.ratePercent, 20), noPanApplied: true };
  }
  return { effectiveRate: section.ratePercent, noPanApplied: false };
}

/**
 * Computes prior FY base expense/purchase amount linked to a party and TDS section.
 */
export function computePartyTdsYtdBase(
  dataset: CompanyDataset,
  partyLedgerId: string,
  sectionId: string,
  fyStart: string,
  fyEnd: string,
  excludeVoucherId?: string
): { priorBasePaise: number; priorTdsPaise: number } {
  if (!partyLedgerId || !sectionId) return { priorBasePaise: 0, priorTdsPaise: 0 };
  let priorBasePaise = 0;
  let priorTdsPaise = 0;

  for (const v of dataset.vouchers) {
    if (!isPostingVoucher(v)) continue;
    if (excludeVoucherId && v.id === excludeVoucherId) continue;
    if (v.date < fyStart || v.date > fyEnd) continue;

    const matchesParty =
      v.partyLedgerId === partyLedgerId || v.entries.some((e) => e.ledgerId === partyLedgerId);
    if (!matchesParty) continue;

    const sign = v.voucherType === 'Debit Note' ? -1 : 1;
    const isBillType =
      v.voucherType === 'Purchase' ||
      v.voucherType === 'Journal' ||
      v.voucherType === 'Debit Note' ||
      v.voucherType === 'Payment';
    if (!isBillType) continue;

    const taggedTds = v.entries.filter((e) => e.tdsSectionId === sectionId && (e.tdsAmountPaise || 0) > 0);
    if (taggedTds.length > 0) {
      priorTdsPaise += sign * taggedTds.reduce((s, e) => s + (e.tdsAmountPaise || 0), 0);
    }

    if (v.voucherType === 'Purchase' || v.voucherType === 'Debit Note') {
      const partyObj = dataset.ledgers.find((l) => l.id === partyLedgerId);
      const belongsToSection =
        taggedTds.length > 0 || (partyObj?.tdsApplicable && partyObj.tdsSectionId === sectionId);
      if (belongsToSection) {
        const taxableBase =
          v.mode === 'inventory' && typeof v.taxableTotalPaise === 'number'
            ? v.taxableTotalPaise + (v.additionalChargesPaise || 0)
            : v.entries
                .filter((e) => {
                  if (e.ledgerId === partyLedgerId || e.ledgerId === 'ldg_tds_payable') return false;
                  const ldg = dataset.ledgers.find((l) => l.id === e.ledgerId);
                  if (ldg && isGroupDescendant(ldg.underGroupId, 'grp_duties', dataset.groups)) return false;
                  return e.drCr === (v.voucherType === 'Debit Note' ? 'Cr' : 'Dr');
                })
                .reduce((s, e) => s + e.amountPaise, 0);
        priorBasePaise += sign * taxableBase;
      }
    } else if (taggedTds.length > 0) {
      const expBase = v.entries
        .filter((e) => e.ledgerId !== partyLedgerId && e.ledgerId !== 'ldg_tds_payable' && e.drCr === 'Dr')
        .reduce((s, e) => s + e.amountPaise, 0);
      priorBasePaise += expBase;
    }
  }

  return {
    priorBasePaise: Math.max(0, priorBasePaise),
    priorTdsPaise: Math.max(0, priorTdsPaise),
  };
}

export function evaluateBillTds(params: {
  dataset: CompanyDataset;
  party?: Ledger | null;
  section: TdsSection;
  billBasePaise: number;
  date: string;
  excludeVoucherId?: string;
  overrideRate?: number | null;
  forceDeduct?: boolean;
}): TdsEvaluation {
  const { dataset, party, section, billBasePaise, date, excludeVoucherId, overrideRate, forceDeduct } = params;
  const { fyStart, fyEnd } = getIndianFyBounds(date);
  const { priorBasePaise, priorTdsPaise } = party
    ? computePartyTdsYtdBase(dataset, party.id, section.id, fyStart, fyEnd, excludeVoucherId)
    : { priorBasePaise: 0, priorTdsPaise: 0 };

  const singleThresholdPaise = Math.max(0, section.thresholdPaise || 0);
  const aggregateThresholdPaise = getAggregateThresholdPaise(section);
  const projectedBasePaise = priorBasePaise + Math.max(0, billBasePaise);

  const singleCrossed = billBasePaise >= singleThresholdPaise && singleThresholdPaise > 0;
  const aggCrossed = projectedBasePaise >= aggregateThresholdPaise && aggregateThresholdPaise > 0;
  const alreadyCrossed = priorBasePaise >= aggregateThresholdPaise && aggregateThresholdPaise > 0;
  const noThreshold = singleThresholdPaise === 0;

  const thresholdCrossed = noThreshold || singleCrossed || aggCrossed;
  const shouldDeduct = billBasePaise > 0 && (thresholdCrossed || Boolean(forceDeduct));

  let status: TdsEvaluation['status'] = 'below_threshold';
  let thresholdReason = `Below threshold (FY YTD + Bill < limit)`;
  if (alreadyCrossed) {
    status = 'already_crossed';
    thresholdReason = `FY threshold already crossed (prior YTD crossed limit)`;
  } else if (singleCrossed) {
    status = 'crossed_now';
    thresholdReason = `Single bill crossed ${section.code} threshold`;
  } else if (aggCrossed) {
    status = 'crossed_now';
    thresholdReason = `FY aggregate crossed ${section.code} limit`;
  } else if (noThreshold) {
    status = 'crossed_now';
    thresholdReason = `No exemption threshold for ${section.code}`;
  } else if (forceDeduct) {
    status = 'forced';
    thresholdReason = `Manual override: deduct below threshold`;
  }

  const { effectiveRate, noPanApplied } = getEffectiveTdsRate(section, party, overrideRate);
  const tdsAmountPaise = shouldDeduct ? Math.round((billBasePaise * effectiveRate) / 100) : 0;

  return {
    section,
    fyStart,
    fyEnd,
    priorBasePaise,
    priorTdsPaise,
    billBasePaise,
    projectedBasePaise,
    singleThresholdPaise,
    aggregateThresholdPaise,
    thresholdCrossed,
    thresholdReason,
    status,
    baseRate: section.ratePercent,
    effectiveRate,
    noPanApplied,
    tdsAmountPaise,
  };
}

export function loadTdsChallans(companyId: string): TdsChallan[] {
  try {
    const raw = localStorage.getItem(`${TDS_CHALLANS_KEY}${companyId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveTdsChallans(companyId: string, challans: TdsChallan[]) {
  try {
    localStorage.setItem(`${TDS_CHALLANS_KEY}${companyId}`, JSON.stringify(challans));
  } catch {
    // ignore storage quota errors
  }
}

export function loadTdsDeductorMeta(companyId: string): TdsDeductorMeta {
  try {
    const raw = localStorage.getItem(`${TDS_DEDUCTOR_KEY}${companyId}`);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        tan: String(parsed.tan || ''),
        deductorCategory: parsed.deductorCategory || 'Company',
        responsiblePerson: String(parsed.responsiblePerson || ''),
        designation: String(parsed.designation || ''),
      };
    }
  } catch {
    // ignore
  }
  return {
    tan: '',
    deductorCategory: 'Company',
    responsiblePerson: '',
    designation: 'Director / Partner',
  };
}

export function saveTdsDeductorMeta(companyId: string, meta: TdsDeductorMeta) {
  try {
    localStorage.setItem(`${TDS_DEDUCTOR_KEY}${companyId}`, JSON.stringify(meta));
  } catch {
    // ignore
  }
}

export function collectTdsDeductions(
  dataset: CompanyDataset,
  fromDate: string,
  toDate: string,
  challans: TdsChallan[]
): TdsDeductionRecord[] {
  const challanByKey = new Map<string, TdsChallan>();
  for (const ch of challans) {
    for (const d of ch.deductions || []) {
      challanByKey.set(d.key, ch);
    }
  }

  const rows: TdsDeductionRecord[] = [];
  for (const v of dataset.vouchers) {
    if (!isPostingVoucher(v)) continue;
    if (fromDate && v.date < fromDate) continue;
    if (toDate && v.date > toDate) continue;

    v.entries.forEach((e, entryIdx) => {
      if (!e.tdsSectionId || !e.tdsAmountPaise || e.tdsAmountPaise <= 0) return;
      const section = dataset.tdsSections.find((t) => t.id === e.tdsSectionId);
      if (!section) return;

      const key = `${v.id}:${entryIdx}`;
      const linked = challanByKey.get(key);

      // Resolve deductee (party) ledger & PAN accurately
      let deducteeLedger: Ledger | undefined;
      if (v.partyLedgerId) {
        deducteeLedger = dataset.ledgers.find((l) => l.id === v.partyLedgerId);
      }
      if (!deducteeLedger && e.ledgerId !== 'ldg_tds_payable') {
        deducteeLedger = dataset.ledgers.find((l) => l.id === e.ledgerId);
      }
      if (!deducteeLedger) {
        const partyCandidate = v.entries.find((x) => {
          if (x.ledgerId === 'ldg_tds_payable') return false;
          const ldg = dataset.ledgers.find((l) => l.id === x.ledgerId);
          return ldg
            ? isGroupDescendant(ldg.underGroupId, 'grp_creditors', dataset.groups) ||
                isGroupDescendant(ldg.underGroupId, 'grp_debtors', dataset.groups)
            : false;
        });
        if (partyCandidate) {
          deducteeLedger = dataset.ledgers.find((l) => l.id === partyCandidate.ledgerId);
        }
      }

      const deducteeName = deducteeLedger?.name || v.partyLedgerName || e.ledgerName || 'Unknown Deductee';
      const deducteePan = (deducteeLedger?.pan || '').trim().toUpperCase();
      const missingPan = !hasValidPan(deducteePan);
      const effectiveRate = e.tdsRate || section.ratePercent;

      // Determine gross base amount for Form 26Q reporting
      let baseAmountPaise = 0;
      if (e.ledgerId === 'ldg_tds_payable' || e.ledgerName.toLowerCase().includes('tds payable')) {
        if (v.mode === 'inventory' && typeof v.taxableTotalPaise === 'number') {
          baseAmountPaise = v.taxableTotalPaise + (v.additionalChargesPaise || 0);
        } else {
          baseAmountPaise = v.entries
            .filter((x) => {
              if (x.ledgerId === 'ldg_tds_payable' || x.ledgerId === deducteeLedger?.id) return false;
              const ldg = dataset.ledgers.find((l) => l.id === x.ledgerId);
              if (ldg && isGroupDescendant(ldg.underGroupId, 'grp_duties', dataset.groups)) return false;
              return x.drCr === 'Dr';
            })
            .reduce((s, x) => s + x.amountPaise, 0);
        }
      } else {
        baseAmountPaise = e.amountPaise;
      }
      if (baseAmountPaise <= 0 && effectiveRate > 0) {
        baseAmountPaise = Math.round((e.tdsAmountPaise * 100) / effectiveRate);
      }

      rows.push({
        key,
        voucherId: v.id,
        voucherNo: v.voucherNo,
        voucherType: v.voucherType,
        date: v.date,
        quarter: getQuarterFromDate(v.date),
        dueDate: dueDateForTdsDeduction(v.date),
        entryIdx,
        deducteeId: deducteeLedger?.id || v.partyLedgerId || '',
        deducteeName,
        deducteePan,
        missingPan,
        sectionId: section.id,
        sectionCode: section.code,
        sectionName: section.name,
        nature: section.nature,
        baseAmountPaise,
        tdsRate: effectiveRate,
        tdsAmountPaise: e.tdsAmountPaise,
        challanId: linked?.id,
        challanNo: linked?.challanNo,
        bsrCode: linked?.bsrCode,
        bankChallanSerial: linked?.bankChallanSerial,
        depositDate: linked?.depositDate,
        status: linked?.status || 'Pending',
        voucher: v,
      });
    });
  }

  return rows.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.voucherNo.localeCompare(b.voucherNo)));
}

export function nextChallanNo(challans: TdsChallan[], fyLabel: string): string {
  const prefix = `ITNS-281/${fyLabel}/`;
  let max = 0;
  for (const ch of challans) {
    if (ch.challanNo.startsWith(prefix)) {
      const num = Number(ch.challanNo.slice(prefix.length)) || 0;
      if (num > max) max = num;
    }
  }
  return `${prefix}${String(max + 1).padStart(3, '0')}`;
}

export function buildChallanFromDeductions(params: {
  existingChallans: TdsChallan[];
  deductions: TdsDeductionRecord[];
  fyStart: string;
  quarter: TdsQuarter;
  majorHead: '0020' | '0021';
  minorHead: '200' | '400';
  bankName?: string;
  bsrCode?: string;
  bankChallanSerial?: string;
  depositDate?: string;
  interestPaise?: number;
  penaltyPaise?: number;
  surchargePaise?: number;
  cessPaise?: number;
  status?: 'Pending' | 'Deposited';
  notes?: string;
}): TdsChallan {
  const {
    existingChallans,
    deductions,
    fyStart,
    quarter,
    majorHead,
    minorHead,
    bankName = '',
    bsrCode = '',
    bankChallanSerial = '',
    depositDate = new Date().toISOString().slice(0, 10),
    interestPaise = 0,
    penaltyPaise = 0,
    surchargePaise = 0,
    cessPaise = 0,
    status = bsrCode && bankChallanSerial ? 'Deposited' : 'Pending',
    notes = '',
  } = params;

  const { fyLabel, assessmentYear } = getIndianFyBounds(fyStart);
  const bounds = getQuarterBounds(fyStart, quarter);
  const first = deductions[0];
  const uniqueSections = Array.from(new Set(deductions.map((d) => d.sectionCode)));
  const taxPaise = deductions.reduce((s, d) => s + d.tdsAmountPaise, 0);
  const totalPaise = taxPaise + surchargePaise + cessPaise + interestPaise + penaltyPaise;

  return {
    id: makeSafeId('itns'),
    challanNo: nextChallanNo(existingChallans, fyLabel),
    sectionId: uniqueSections.length === 1 ? first?.sectionId || '' : 'mixed',
    sectionCode: uniqueSections.join(', ') || '194C',
    natureOfPayment: uniqueSections.length === 1 ? first?.sectionName || 'TDS Payment' : 'Multiple TDS Sections',
    majorHead,
    minorHead,
    assessmentYear,
    fyLabel,
    quarter,
    periodFrom: bounds.from,
    periodTo: bounds.to,
    depositDate,
    bsrCode: bsrCode.trim(),
    bankChallanSerial: bankChallanSerial.trim(),
    bankName: bankName.trim(),
    taxPaise,
    surchargePaise,
    cessPaise,
    interestPaise,
    penaltyPaise,
    totalPaise,
    deductions: deductions.map((d) => ({
      key: d.key,
      voucherId: d.voucherId,
      voucherNo: d.voucherNo,
      date: d.date,
      deducteeId: d.deducteeId,
      deducteeName: d.deducteeName,
      pan: d.deducteePan,
      sectionCode: d.sectionCode,
      baseAmountPaise: d.baseAmountPaise,
      tdsRate: d.tdsRate,
      tdsPaise: d.tdsAmountPaise,
    })),
    status,
    notes: notes.trim() || undefined,
    createdAt: new Date().toISOString(),
  };
}

/**
 * Generates Form 26Q structured pipe-delimited text statement (FH / BH / CD / DD records)
 * ready for review or preparation in NSDL/Protean e-TDS RPU.
 */
export function generateForm26QText(params: {
  company: Company;
  deductor: TdsDeductorMeta;
  fyStart: string;
  quarter: TdsQuarter | 'ALL';
  challans: TdsChallan[];
  deductions: TdsDeductionRecord[];
}): string {
  const { company, deductor, fyStart, quarter, challans, deductions } = params;
  const { fyLabel, assessmentYear } = getIndianFyBounds(fyStart);
  const totalTds = deductions.reduce((s, d) => s + d.tdsAmountPaise, 0);
  const totalChallan = challans.reduce((s, c) => s + c.totalPaise, 0);
  const lines: string[] = [];
  const dFmt = (iso: string) => formatDateDisplay(iso, 'DD-MM-YYYY').replace(/-/g, '');
  const mFmt = (paise: number) => (paise / 100).toFixed(2);

  // File Header (FH)
  lines.push(
    [
      '1',
      'FH',
      'NS1',
      'R',
      dFmt(new Date().toISOString().slice(0, 10)),
      '1',
      deductor.tan.toUpperCase() || 'TANPENDING',
      '1',
      'SmartAccounting-26Q',
    ].join('^')
  );

  // Batch Header (BH)
  lines.push(
    [
      '2',
      'BH',
      '1',
      String(challans.length),
      '26Q',
      deductor.tan.toUpperCase() || 'TANPENDING',
      (company.pan || '').toUpperCase() || 'PANPENDING',
      assessmentYear.replace('-', ''),
      fyLabel.replace('-', ''),
      quarter === 'ALL' ? 'FY' : quarter,
      company.mailingName || company.name,
      company.address || '',
      company.state || '',
      company.pinCode || '',
      deductor.responsiblePerson || '',
      deductor.designation || '',
      mFmt(totalChallan),
      mFmt(totalTds),
    ].join('^')
  );

  // Challan Details (CD)
  challans.forEach((ch, idx) => {
    lines.push(
      [
        String(lines.length + 1),
        'CD',
        '1',
        String(idx + 1),
        String(ch.deductions.length),
        'N',
        ch.sectionCode,
        ch.bsrCode || 'PENDING',
        dFmt(ch.depositDate),
        ch.bankChallanSerial || ch.challanNo,
        mFmt(ch.taxPaise),
        mFmt(ch.surchargePaise),
        mFmt(ch.cessPaise),
        mFmt(ch.interestPaise),
        mFmt(ch.penaltyPaise),
        mFmt(ch.totalPaise),
        ch.minorHead,
      ].join('^')
    );
  });

  // Deductee Details (DD)
  deductions.forEach((d, idx) => {
    lines.push(
      [
        String(lines.length + 1),
        'DD',
        '1',
        String(idx + 1),
        d.sectionCode,
        d.deducteePan || 'PANNOTAVBL',
        d.deducteeName,
        dFmt(d.date),
        mFmt(d.baseAmountPaise),
        d.tdsRate.toFixed(2),
        mFmt(d.tdsAmountPaise),
        d.challanNo || 'UNMAPPED',
        d.bsrCode || '',
        d.depositDate ? dFmt(d.depositDate) : '',
        d.missingPan ? 'C' : '',
      ].join('^')
    );
  });

  return lines.join('\r\n');
}
