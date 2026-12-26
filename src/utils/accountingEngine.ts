import type {
  AccountGroup,
  CompanyDataset,
  Ledger,
  NatureOfGroup,
  StockItem,
  Voucher,
  VoucherKind,
} from '../types/accounting';
import { isGroupDescendant } from './constants';

const NON_ACCOUNTING_TYPES = new Set<VoucherKind>([
  'Sales Order',
  'Purchase Order',
  'Delivery Note',
  'Receipt Note',
  'Physical Stock',
  'Stock Journal',
  'Material In',
  'Material Out',
  'Rejections In',
  'Rejections Out',
  'Memorandum',
  'Optional',
]);

export function isPostingVoucher(v: Voucher): boolean {
  if (v.isCancelled || v.isOptional) return false;
  if (NON_ACCOUNTING_TYPES.has(v.voucherType)) return false;
  return true;
}

export interface LedgerBalanceRow {
  ledger: Ledger;
  groupId: string;
  groupName: string;
  nature: NatureOfGroup;
  openingSignedDr: number; // +ve = Dr, -ve = Cr
  periodDebit: number;
  periodCredit: number;
  closingSignedDr: number; // +ve = Dr, -ve = Cr
}

export interface GroupSummaryRow {
  group: AccountGroup;
  openingSignedDr: number;
  periodDebit: number;
  periodCredit: number;
  closingSignedDr: number;
  ledgers: LedgerBalanceRow[];
}

export interface StockSummaryRow {
  item: StockItem;
  openingQty: number;
  openingValuePaise: number;
  inwardQty: number;
  inwardValuePaise: number;
  outwardQty: number;
  outwardValuePaise: number;
  closingQty: number;
  closingRatePaise: number;
  closingValuePaise: number;
  isLowStock: boolean;
  isNegative: boolean;
}

export interface OutstandingRow {
  voucherId: string;
  voucherNo: string;
  voucherType: VoucherKind;
  date: string;
  partyLedgerId: string;
  partyLedgerName: string;
  billRef: string;
  totalPaise: number;
  settledPaise: number;
  pendingPaise: number;
  ageDays: number;
  bucket: '0-30' | '31-60' | '61-90' | '90+';
}

export interface LedgerMovementRow {
  voucherId: string;
  date: string;
  voucherNo: string;
  voucherType: VoucherKind;
  particulars: string;
  narration: string;
  debitPaise: number;
  creditPaise: number;
  runningSignedDr: number;
}

export function getGroupNature(groupId: string, groups: AccountGroup[]): NatureOfGroup {
  const g = groups.find((x) => x.id === groupId);
  if (!g) return 'Assets';
  if (g.nature) return g.nature;
  if (g.parentGroupId) return getGroupNature(g.parentGroupId, groups);
  return 'Assets';
}

export function computeLedgerBalances(
  dataset: CompanyDataset,
  fromDate: string,
  toDate: string
): LedgerBalanceRow[] {
  const posted = dataset.vouchers.filter((v) => isPostingVoucher(v) && v.date <= toDate);

  const map = new Map<
    string,
    { openingBeforePeriod: number; periodDr: number; periodCr: number }
  >();

  for (const l of dataset.ledgers) {
    const ob = l.openingBalanceType === 'Dr' ? l.openingBalancePaise : -l.openingBalancePaise;
    map.set(l.id, { openingBeforePeriod: ob, periodDr: 0, periodCr: 0 });
  }

  for (const v of posted) {
    for (const e of v.entries) {
      let row = map.get(e.ledgerId);
      if (!row) {
        row = { openingBeforePeriod: 0, periodDr: 0, periodCr: 0 };
        map.set(e.ledgerId, row);
      }
      const signed = e.drCr === 'Dr' ? e.amountPaise : -e.amountPaise;
      if (v.date < fromDate) {
        row.openingBeforePeriod += signed;
      } else {
        if (e.drCr === 'Dr') row.periodDr += e.amountPaise;
        else row.periodCr += e.amountPaise;
      }
    }
  }

  return dataset.ledgers.map((ledger) => {
    const acc = map.get(ledger.id) || { openingBeforePeriod: 0, periodDr: 0, periodCr: 0 };
    const closingSignedDr = acc.openingBeforePeriod + acc.periodDr - acc.periodCr;
    return {
      ledger,
      groupId: ledger.underGroupId,
      groupName: ledger.underGroupName,
      nature: getGroupNature(ledger.underGroupId, dataset.groups),
      openingSignedDr: acc.openingBeforePeriod,
      periodDebit: acc.periodDr,
      periodCredit: acc.periodCr,
      closingSignedDr,
    };
  });
}

export function computeGroupSummary(
  dataset: CompanyDataset,
  fromDate: string,
  toDate: string
): GroupSummaryRow[] {
  const balances = computeLedgerBalances(dataset, fromDate, toDate);
  return dataset.groups.map((group) => {
    const members = balances.filter((b) =>
      isGroupDescendant(b.groupId, group.id, dataset.groups)
    );
    return {
      group,
      openingSignedDr: members.reduce((s, m) => s + m.openingSignedDr, 0),
      periodDebit: members.reduce((s, m) => s + m.periodDebit, 0),
      periodCredit: members.reduce((s, m) => s + m.periodCredit, 0),
      closingSignedDr: members.reduce((s, m) => s + m.closingSignedDr, 0),
      ledgers: members,
    };
  });
}

export function computeStockSummary(
  dataset: CompanyDataset,
  fromDate: string,
  toDate: string,
  godownId?: string
): StockSummaryRow[] {
  const defaultGodownId = dataset.godowns[0]?.id || 'gdw_main';
  const filterByGodown = Boolean(godownId && godownId !== 'ALL');

  const stats = new Map<
    string,
    {
      openQty: number;
      openVal: number;
      inQty: number;
      inVal: number;
      outQty: number;
      outVal: number;
    }
  >();

  for (const item of dataset.stockItems) {
    const itemGdw = item.godownId || defaultGodownId;
    const includeOpening = !filterByGodown || itemGdw === godownId;
    stats.set(item.id, {
      openQty: includeOpening ? item.openingQty || 0 : 0,
      openVal: includeOpening
        ? item.openingValuePaise ||
          Math.round((item.openingQty || 0) * (item.openingRatePaise || item.purchaseRatePaise || 0))
        : 0,
      inQty: 0,
      inVal: 0,
      outQty: 0,
      outVal: 0,
    });
  }

  const stockItemMap = new Map(dataset.stockItems.map((i) => [i.id, i]));
  for (const v of dataset.vouchers) {
    if (v.isCancelled || v.isOptional || v.date > toDate) continue;
    if (
      v.voucherType === 'Sales Order' ||
      v.voucherType === 'Purchase Order' ||
      v.voucherType === 'Memorandum'
    ) {
      continue;
    }
    for (const line of v.inventoryLines || []) {
      const item = stockItemMap.get(line.stockItemId);
      if (!item) continue;
      const lineGdw = line.godownId || item.godownId || defaultGodownId;
      if (filterByGodown && lineGdw !== godownId) continue;
      const s = stats.get(line.stockItemId);
      if (!s) continue;
      const lineVal = line.taxablePaise || Math.round(line.quantity * line.ratePaise);
      if (v.date < fromDate) {
        if (line.direction === 'in') {
          s.openQty += line.quantity;
          s.openVal += lineVal;
        } else {
          s.openQty -= line.quantity;
          s.openVal -= lineVal;
        }
      } else {
        if (line.direction === 'in') {
          s.inQty += line.quantity;
          s.inVal += lineVal;
        } else {
          s.outQty += line.quantity;
          s.outVal += lineVal;
        }
      }
    }
  }

  return dataset.stockItems.map((item) => {
    const s = stats.get(item.id)!;
    const totalAvailQty = s.openQty + s.inQty;
    const totalAvailVal = s.openVal + s.inVal;
    const avgRate =
      totalAvailQty > 0
        ? Math.round(totalAvailVal / totalAvailQty)
        : item.openingRatePaise || item.purchaseRatePaise || 0;
    const closingQty = s.openQty + s.inQty - s.outQty;
    const closingValuePaise = closingQty > 0 ? Math.round(closingQty * avgRate) : 0;
    return {
      item,
      openingQty: s.openQty,
      openingValuePaise: s.openVal,
      inwardQty: s.inQty,
      inwardValuePaise: s.inVal,
      outwardQty: s.outQty,
      outwardValuePaise: s.outVal,
      closingQty,
      closingRatePaise: avgRate,
      closingValuePaise,
      isLowStock: Boolean(item.reorderLevel && closingQty <= item.reorderLevel),
      isNegative: closingQty < 0,
    };
  });
}

export interface GodownSummaryEntry {
  godownId: string;
  godownName: string;
  address?: string;
  itemCount: number;
  totalQty: number;
  totalValuePaise: number;
  items: StockSummaryRow[];
}

export function computeGodownSummary(
  dataset: CompanyDataset,
  fromDate: string,
  toDate: string
): GodownSummaryEntry[] {
  const defaultGodownId = dataset.godowns[0]?.id || 'gdw_main';
  const known = new Map<string, { id: string; name: string; address?: string }>();
  for (const g of dataset.godowns) {
    known.set(g.id, { id: g.id, name: g.name, address: g.address });
  }
  for (const v of dataset.vouchers) {
    if (v.isCancelled || v.isOptional) continue;
    for (const line of v.inventoryLines || []) {
      const gid = line.godownId || defaultGodownId;
      if (!known.has(gid)) {
        known.set(gid, { id: gid, name: line.godownName || 'Main Location' });
      }
    }
  }
  if (known.size === 0) {
    known.set(defaultGodownId, { id: defaultGodownId, name: 'Main Location' });
  }

  return Array.from(known.values()).map((g) => {
    const rows = computeStockSummary(dataset, fromDate, toDate, g.id);
    const activeItems = rows.filter(
      (r) => r.openingQty !== 0 || r.inwardQty !== 0 || r.outwardQty !== 0 || r.closingQty !== 0
    );
    return {
      godownId: g.id,
      godownName: g.name,
      address: g.address,
      itemCount: activeItems.filter((r) => r.closingQty !== 0).length,
      totalQty: activeItems.reduce((s, r) => s + r.closingQty, 0),
      totalValuePaise: activeItems.reduce((s, r) => s + r.closingValuePaise, 0),
      items: activeItems,
    };
  });
}

export function computeGodownStockMap(
  dataset: CompanyDataset,
  toDate: string,
  excludeVoucherId?: string
): Map<string, Map<string, number>> {
  const defaultGodownId = dataset.godowns[0]?.id || 'gdw_main';
  const map = new Map<string, Map<string, number>>();

  const addQty = (itemId: string, godownId: string, delta: number) => {
    let gMap = map.get(itemId);
    if (!gMap) {
      gMap = new Map<string, number>();
      map.set(itemId, gMap);
    }
    gMap.set(godownId, (gMap.get(godownId) || 0) + delta);
  };

  for (const item of dataset.stockItems) {
    const gId = item.godownId || defaultGodownId;
    addQty(item.id, gId, item.openingQty || 0);
  }

  const stockItemMap = new Map(dataset.stockItems.map((i) => [i.id, i]));
  for (const v of dataset.vouchers) {
    if (v.isCancelled || v.isOptional || v.date > toDate) continue;
    if (excludeVoucherId && v.id === excludeVoucherId) continue;
    if (
      v.voucherType === 'Sales Order' ||
      v.voucherType === 'Purchase Order' ||
      v.voucherType === 'Memorandum'
    ) {
      continue;
    }
    for (const line of v.inventoryLines || []) {
      const item = stockItemMap.get(line.stockItemId);
      if (!item) continue;
      const gId = line.godownId || item.godownId || defaultGodownId;
      addQty(line.stockItemId, gId, line.direction === 'in' ? line.quantity : -line.quantity);
    }
  }

  return map;
}

export function computeProfitAndLoss(
  dataset: CompanyDataset,
  fromDate: string,
  toDate: string
) {
  const balances = computeLedgerBalances(dataset, fromDate, toDate);
  const stockSummary = computeStockSummary(dataset, fromDate, toDate);
  const openingStockPaise = stockSummary.reduce((s, r) => s + r.openingValuePaise, 0);
  const closingStockPaise = stockSummary.reduce((s, r) => s + r.closingValuePaise, 0);

  const byGroup = (gid: string) =>
    balances.filter((b) => isGroupDescendant(b.groupId, gid, dataset.groups));

  const purchases = byGroup('grp_purchase');
  const directExpenses = byGroup('grp_direct_exp');
  const sales = byGroup('grp_sales');
  const directIncomes = byGroup('grp_direct_inc');
  const indirectExpenses = byGroup('grp_indirect_exp');
  const indirectIncomes = byGroup('grp_indirect_inc');

  const purchaseTotal = purchases.reduce((s, r) => s + (r.periodDebit - r.periodCredit), 0);
  const directExpTotal = directExpenses.reduce((s, r) => s + (r.periodDebit - r.periodCredit), 0);
  const salesTotal = sales.reduce((s, r) => s + (r.periodCredit - r.periodDebit), 0);
  const directIncTotal = directIncomes.reduce((s, r) => s + (r.periodCredit - r.periodDebit), 0);

  const tradingDebit = openingStockPaise + purchaseTotal + directExpTotal;
  const tradingCredit = salesTotal + directIncTotal + closingStockPaise;
  const grossProfit = tradingCredit - tradingDebit; // +ve Profit, -ve Loss

  const indirectExpTotal = indirectExpenses.reduce((s, r) => s + (r.periodDebit - r.periodCredit), 0);
  const indirectIncTotal = indirectIncomes.reduce((s, r) => s + (r.periodCredit - r.periodDebit), 0);

  const netProfit = grossProfit + indirectIncTotal - indirectExpTotal;

  return {
    openingStockPaise,
    closingStockPaise,
    purchases,
    purchaseTotal,
    directExpenses,
    directExpTotal,
    sales,
    salesTotal,
    directIncomes,
    directIncTotal,
    grossProfit,
    indirectExpenses,
    indirectExpTotal,
    indirectIncomes,
    indirectIncTotal,
    netProfit,
  };
}

export function computeBalanceSheet(
  dataset: CompanyDataset,
  fromDate: string,
  toDate: string
) {
  const balances = computeLedgerBalances(dataset, fromDate, toDate);
  const pnl = computeProfitAndLoss(dataset, fromDate, toDate);

  const sumByNature = (gid: string, side: 'liability' | 'asset') => {
    const rows = balances.filter((b) => isGroupDescendant(b.groupId, gid, dataset.groups));
    // Liabilities are Cr (-ve closingSignedDr), Assets are Dr (+ve closingSignedDr)
    return {
      rows,
      total: rows.reduce((s, r) => s + (side === 'liability' ? -r.closingSignedDr : r.closingSignedDr), 0),
    };
  };

  const capital = sumByNature('grp_capital', 'liability');
  const loans = sumByNature('grp_loans', 'liability');
  const currentLiabilities = sumByNature('grp_current_liab', 'liability');
  const branches = sumByNature('grp_branch', 'liability');

  const fixedAssets = sumByNature('grp_fixed_assets', 'asset');
  const investments = sumByNature('grp_investments', 'asset');
  const currentAssets = sumByNature('grp_current_assets', 'asset');

  const totalAssets = fixedAssets.total + investments.total + currentAssets.total + pnl.closingStockPaise;
  const totalLiabilitiesBeforePnL = capital.total + loans.total + currentLiabilities.total + branches.total;
  const totalLiabilities = totalLiabilitiesBeforePnL + pnl.netProfit;

  const openingDiff = totalLiabilities - totalAssets;

  return {
    capital,
    loans,
    currentLiabilities,
    branches,
    fixedAssets,
    investments,
    currentAssets,
    closingStockPaise: pnl.closingStockPaise,
    netProfitPaise: pnl.netProfit,
    totalLiabilities,
    totalAssets,
    openingDiffPaise: openingDiff,
  };
}

export function computeLedgerMovements(
  ledgerId: string,
  dataset: CompanyDataset,
  fromDate: string,
  toDate: string
): { openingSignedDr: number; movements: LedgerMovementRow[]; totalDr: number; totalCr: number; closingSignedDr: number } {
  const ledger = dataset.ledgers.find((l) => l.id === ledgerId);
  const initialOb = ledger
    ? ledger.openingBalanceType === 'Dr'
      ? ledger.openingBalancePaise
      : -ledger.openingBalancePaise
    : 0;

  let openingSignedDr = initialOb;
  const movements: LedgerMovementRow[] = [];
  let totalDr = 0;
  let totalCr = 0;

  const posted = dataset.vouchers
    .filter((v) => isPostingVoucher(v) && v.date <= toDate)
    .sort((a, b) => (a.date === b.date ? a.voucherNo.localeCompare(b.voucherNo) : a.date.localeCompare(b.date)));

  for (const v of posted) {
    const matches = v.entries.filter((e) => e.ledgerId === ledgerId);
    if (!matches.length) continue;
    for (const e of matches) {
      const signed = e.drCr === 'Dr' ? e.amountPaise : -e.amountPaise;
      if (v.date < fromDate) {
        openingSignedDr += signed;
      } else {
        const dr = e.drCr === 'Dr' ? e.amountPaise : 0;
        const cr = e.drCr === 'Cr' ? e.amountPaise : 0;
        totalDr += dr;
        totalCr += cr;
        const opposite = v.entries.find((o) => o.ledgerId !== ledgerId && o.drCr !== e.drCr);
        movements.push({
          voucherId: v.id,
          date: v.date,
          voucherNo: v.voucherNo,
          voucherType: v.voucherType,
          particulars: opposite ? opposite.ledgerName : v.partyLedgerName || v.voucherType,
          narration: v.narration || '',
          debitPaise: dr,
          creditPaise: cr,
          runningSignedDr: openingSignedDr + totalDr - totalCr,
        });
      }
    }
  }

  return {
    openingSignedDr,
    movements,
    totalDr,
    totalCr,
    closingSignedDr: openingSignedDr + totalDr - totalCr,
  };
}

export function computeOutstandings(
  dataset: CompanyDataset,
  kind: 'receivables' | 'payables',
  asOfDate: string
): OutstandingRow[] {
  const targetGroupId = kind === 'receivables' ? 'grp_debtors' : 'grp_creditors';
  const partyLedgers = dataset.ledgers.filter((l) =>
    isGroupDescendant(l.underGroupId, targetGroupId, dataset.groups)
  );
  const partyIds = new Set(partyLedgers.map((l) => l.id));

  const billMap = new Map<string, OutstandingRow>();
  const refTime = new Date(asOfDate + 'T00:00:00').getTime();

  // Include opening balances as Opening entries
  for (const l of partyLedgers) {
    if (l.openingBalancePaise <= 0) continue;
    const expectedSide = kind === 'receivables' ? 'Dr' : 'Cr';
    if (l.openingBalanceType !== expectedSide) continue;
    const key = `${l.id}__OB`;
    billMap.set(key, {
      voucherId: '',
      voucherNo: 'Opening',
      voucherType: kind === 'receivables' ? 'Sales' : 'Purchase',
      date: '2020-01-01',
      partyLedgerId: l.id,
      partyLedgerName: l.name,
      billRef: 'Opening Balance',
      totalPaise: l.openingBalancePaise,
      settledPaise: 0,
      pendingPaise: l.openingBalancePaise,
      ageDays: 0,
      bucket: '0-30',
    });
  }

  // Track bills via vouchers
  const posted = dataset.vouchers.filter((v) => isPostingVoucher(v) && v.date <= asOfDate);
  const partyReceipts = new Map<string, number>();

  for (const v of posted) {
    for (const e of v.entries) {
      if (!partyIds.has(e.ledgerId)) continue;
      const isInvoiceSide =
        (kind === 'receivables' && e.drCr === 'Dr') ||
        (kind === 'payables' && e.drCr === 'Cr');
      if (isInvoiceSide) {
        const ref = e.billRefName || v.voucherNo;
        const key = `${e.ledgerId}__${ref}`;
        const existing = billMap.get(key);
        if (existing) {
          existing.totalPaise += e.amountPaise;
          existing.pendingPaise = Math.max(0, existing.totalPaise - existing.settledPaise);
        } else {
          const days = Math.max(
            0,
            Math.floor((refTime - new Date(v.date + 'T00:00:00').getTime()) / 86400000)
          );
          billMap.set(key, {
            voucherId: v.id,
            voucherNo: v.voucherNo,
            voucherType: v.voucherType,
            date: v.date,
            partyLedgerId: e.ledgerId,
            partyLedgerName: e.ledgerName,
            billRef: ref,
            totalPaise: e.amountPaise,
            settledPaise: 0,
            pendingPaise: e.amountPaise,
            ageDays: days,
            bucket: days <= 30 ? '0-30' : days <= 60 ? '31-60' : days <= 90 ? '61-90' : '90+',
          });
        }
      } else {
        // Settlement
        if (e.billRefType === 'Agst Ref' && e.billRefName) {
          const key = `${e.ledgerId}__${e.billRefName}`;
          const target =
            billMap.get(key) ||
            (e.billRefName === 'Opening Balance' ? billMap.get(`${e.ledgerId}__OB`) : undefined);
          if (target) {
            target.settledPaise += e.amountPaise;
            target.pendingPaise = Math.max(0, target.totalPaise - target.settledPaise);
            continue;
          }
        }
        partyReceipts.set(e.ledgerId, (partyReceipts.get(e.ledgerId) || 0) + e.amountPaise);
      }
    }
  }

  // Apply FIFO unallocated settlements per party
  const rows = Array.from(billMap.values()).sort((a, b) => a.date.localeCompare(b.date));
  for (const r of rows) {
    let pool = partyReceipts.get(r.partyLedgerId) || 0;
    if (pool > 0 && r.pendingPaise > 0) {
      const take = Math.min(pool, r.pendingPaise);
      r.settledPaise += take;
      r.pendingPaise -= take;
      partyReceipts.set(r.partyLedgerId, pool - take);
    }
  }

  return rows.filter((r) => r.pendingPaise > 0);
}

export function computeGstSummary(
  dataset: CompanyDataset,
  fromDate: string,
  toDate: string
) {
  const inPeriod = dataset.vouchers.filter(
    (v) => isPostingVoucher(v) && v.date >= fromDate && v.date <= toDate
  );

  const salesVouchers = inPeriod.filter((v) => v.voucherType === 'Sales' || v.voucherType === 'Credit Note');
  const purchaseVouchers = inPeriod.filter((v) => v.voucherType === 'Purchase' || v.voucherType === 'Debit Note');

  const hsnMap = new Map<
    string,
    { hsn: string; gstRate: number; qty: number; taxable: number; cgst: number; sgst: number; igst: number; cess: number; total: number }
  >();

  let outputTaxable = 0;
  let outputCgst = 0;
  let outputSgst = 0;
  let outputIgst = 0;
  let outputCess = 0;
  let b2bCount = 0;
  let b2cCount = 0;

  for (const v of salesVouchers) {
    const sign = v.voucherType === 'Credit Note' ? -1 : 1;
    const tax = sign * (v.taxableTotalPaise || 0);
    const cgst = sign * (v.cgstTotalPaise || 0);
    const sgst = sign * (v.sgstTotalPaise || 0);
    const igst = sign * (v.igstTotalPaise || 0);
    const cess = sign * (v.cessTotalPaise || 0);
    outputTaxable += tax;
    outputCgst += cgst;
    outputSgst += sgst;
    outputIgst += igst;
    outputCess += cess;
    if (v.partyGstin) b2bCount++;
    else b2cCount++;

    for (const line of v.inventoryLines || []) {
      const hsn = line.hsnSac || 'UNSPECIFIED';
      const key = `${hsn}_${line.gstRate}`;
      const existing = hsnMap.get(key) || {
        hsn,
        gstRate: line.gstRate,
        qty: 0,
        taxable: 0,
        cgst: 0,
        sgst: 0,
        igst: 0,
        cess: 0,
        total: 0,
      };
      existing.qty += sign * line.quantity;
      existing.taxable += sign * line.taxablePaise;
      existing.cgst += sign * line.cgstPaise;
      existing.sgst += sign * line.sgstPaise;
      existing.igst += sign * line.igstPaise;
      existing.cess += sign * (line.cessPaise || 0);
      existing.total += sign * line.totalPaise;
      hsnMap.set(key, existing);
    }
  }

  let inputTaxable = 0;
  let inputCgst = 0;
  let inputSgst = 0;
  let inputIgst = 0;
  let inputCess = 0;

  for (const v of purchaseVouchers) {
    const sign = v.voucherType === 'Debit Note' ? -1 : 1;
    inputTaxable += sign * (v.taxableTotalPaise || 0);
    inputCgst += sign * (v.cgstTotalPaise || 0);
    inputSgst += sign * (v.sgstTotalPaise || 0);
    inputIgst += sign * (v.igstTotalPaise || 0);
    inputCess += sign * (v.cessTotalPaise || 0);
  }

  return {
    salesVouchers,
    purchaseVouchers,
    b2bCount,
    b2cCount,
    outputTaxable,
    outputCgst,
    outputSgst,
    outputIgst,
    outputCess,
    outputTotalTax: outputCgst + outputSgst + outputIgst + outputCess,
    inputTaxable,
    inputCgst,
    inputSgst,
    inputIgst,
    inputCess,
    inputTotalItc: inputCgst + inputSgst + inputIgst + inputCess,
    netPayableCgst: outputCgst - inputCgst,
    netPayableSgst: outputSgst - inputSgst,
    netPayableIgst: outputIgst - inputIgst,
    netTotalPayable: outputCgst + outputSgst + outputIgst + outputCess - (inputCgst + inputSgst + inputIgst + inputCess),
    hsnSummary: Array.from(hsnMap.values()),
  };
}

export function computeIndirectTaxSummary(
  dataset: CompanyDataset,
  fromDate: string,
  toDate: string,
  taxType: 'VAT' | 'Excise' | 'Service Tax'
) {
  const sysLedgerId =
    taxType === 'VAT' ? 'ldg_vat' : taxType === 'Excise' ? 'ldg_excise' : 'ldg_service_tax';
  const nameRegex =
    taxType === 'VAT'
      ? /\b(vat|cst|sales\s*tax|value\s*added)\b/i
      : taxType === 'Excise'
        ? /\b(excise|cenvat|bed|aed|central\s*excise)\b/i
        : /\b(service\s*tax|sbc|kkc|swachh\s*bharat|krishi\s*kalyan)\b/i;

  const getTaxFromVoucher = (v: Voucher): number => {
    if (taxType === 'VAT') {
      if (v.vatTotalPaise !== undefined) return v.vatTotalPaise;
    } else if (taxType === 'Excise') {
      if (v.exciseTotalPaise !== undefined) return v.exciseTotalPaise;
    } else {
      if (v.serviceTaxTotalPaise !== undefined) return v.serviceTaxTotalPaise;
    }
    return v.entries
      .filter((e) => e.ledgerId === sysLedgerId || nameRegex.test(e.ledgerName))
      .reduce((s, e) => s + e.amountPaise, 0);
  };

  const inPeriod = dataset.vouchers.filter(
    (v) => isPostingVoucher(v) && v.date >= fromDate && v.date <= toDate
  );

  const isVoucherOfType = (v: Voucher): boolean =>
    v.supplyType === taxType ||
    (taxType === 'VAT' && (v.vatTotalPaise || 0) > 0) ||
    (taxType === 'Excise' && (v.exciseTotalPaise || 0) > 0) ||
    (taxType === 'Service Tax' && (v.serviceTaxTotalPaise || 0) > 0) ||
    v.entries.some((e) => e.ledgerId === sysLedgerId || nameRegex.test(e.ledgerName));

  const salesVouchers = inPeriod.filter(
    (v) => (v.voucherType === 'Sales' || v.voucherType === 'Credit Note') && isVoucherOfType(v)
  );
  const purchaseVouchers = inPeriod.filter(
    (v) => (v.voucherType === 'Purchase' || v.voucherType === 'Debit Note') && isVoucherOfType(v)
  );
  const otherVouchers = inPeriod.filter(
    (v) =>
      v.voucherType !== 'Sales' &&
      v.voucherType !== 'Credit Note' &&
      v.voucherType !== 'Purchase' &&
      v.voucherType !== 'Debit Note' &&
      v.entries.some((e) => e.ledgerId === sysLedgerId || nameRegex.test(e.ledgerName))
  );

  let outputTaxable = 0;
  let outputTax = 0;
  for (const v of salesVouchers) {
    const sign = v.voucherType === 'Credit Note' ? -1 : 1;
    outputTaxable += sign * (v.taxableTotalPaise || 0);
    outputTax += sign * getTaxFromVoucher(v);
  }

  let inputTaxable = 0;
  let inputCredit = 0;
  for (const v of purchaseVouchers) {
    const sign = v.voucherType === 'Debit Note' ? -1 : 1;
    inputTaxable += sign * (v.taxableTotalPaise || 0);
    inputCredit += sign * getTaxFromVoucher(v);
  }

  let manualNetCr = 0;
  const manualEntries: {
    voucher: Voucher;
    ledgerName: string;
    drPaise: number;
    crPaise: number;
  }[] = [];
  for (const v of otherVouchers) {
    for (const e of v.entries) {
      if (e.ledgerId === sysLedgerId || nameRegex.test(e.ledgerName)) {
        const dr = e.drCr === 'Dr' ? e.amountPaise : 0;
        const cr = e.drCr === 'Cr' ? e.amountPaise : 0;
        manualNetCr += cr - dr;
        manualEntries.push({ voucher: v, ledgerName: e.ledgerName, drPaise: dr, crPaise: cr });
      }
    }
  }

  return {
    salesVouchers,
    purchaseVouchers,
    manualEntries,
    outputTaxable,
    outputTax,
    inputTaxable,
    inputCredit,
    manualNetCr,
    netPayable: outputTax - inputCredit + manualNetCr,
    getTaxFromVoucher,
  };
}

export function computeRatios(dataset: CompanyDataset, fromDate: string, toDate: string) {
  const bs = computeBalanceSheet(dataset, fromDate, toDate);
  const pnl = computeProfitAndLoss(dataset, fromDate, toDate);
  const ca = bs.currentAssets.total + bs.closingStockPaise;
  const cl = bs.currentLiabilities.total;
  const quickAssets = bs.currentAssets.total;
  const equity = bs.capital.total + bs.netProfitPaise;
  const debt = bs.loans.total;

  return {
    workingCapitalPaise: ca - cl,
    currentRatio: cl > 0 ? ca / cl : 0,
    quickRatio: cl > 0 ? quickAssets / cl : 0,
    debtEquityRatio: equity > 0 ? debt / equity : 0,
    grossProfitMargin: pnl.salesTotal > 0 ? (pnl.grossProfit / pnl.salesTotal) * 100 : 0,
    netProfitMargin: pnl.salesTotal > 0 ? (pnl.netProfit / pnl.salesTotal) * 100 : 0,
    returnOnEquity: equity > 0 ? (pnl.netProfit / equity) * 100 : 0,
    inventoryTurnover:
      bs.closingStockPaise > 0 ? pnl.salesTotal / bs.closingStockPaise : 0,
    cashBankTotal: bs.currentAssets.rows
      .filter((r) => isGroupDescendant(r.groupId, 'grp_cash', dataset.groups) || isGroupDescendant(r.groupId, 'grp_bank', dataset.groups))
      .reduce((s, r) => s + r.closingSignedDr, 0),
    debtorsTotal: bs.currentAssets.rows
      .filter((r) => isGroupDescendant(r.groupId, 'grp_debtors', dataset.groups))
      .reduce((s, r) => s + r.closingSignedDr, 0),
    creditorsTotal: bs.currentLiabilities.rows
      .filter((r) => isGroupDescendant(r.groupId, 'grp_creditors', dataset.groups))
      .reduce((s, r) => s + -r.closingSignedDr, 0),
  };
}

export function computeCashFlow(dataset: CompanyDataset, fromDate: string, toDate: string) {
  const cashBankIds = new Set(
    dataset.ledgers
      .filter(
        (l) =>
          isGroupDescendant(l.underGroupId, 'grp_cash', dataset.groups) ||
          isGroupDescendant(l.underGroupId, 'grp_bank', dataset.groups)
      )
      .map((l) => l.id)
  );

  let inflowPaise = 0;
  let outflowPaise = 0;
  const rows: { date: string; voucherNo: string; voucherType: string; particulars: string; inflow: number; outflow: number }[] = [];

  for (const v of dataset.vouchers) {
    if (!isPostingVoucher(v) || v.date < fromDate || v.date > toDate) continue;
    for (const e of v.entries) {
      if (!cashBankIds.has(e.ledgerId)) continue;
      if (v.voucherType === 'Contra') continue; // Internal cash/bank transfers don't change net cash
      const inflow = e.drCr === 'Dr' ? e.amountPaise : 0;
      const outflow = e.drCr === 'Cr' ? e.amountPaise : 0;
      inflowPaise += inflow;
      outflowPaise += outflow;
      const opp = v.entries.find((x) => x.ledgerId !== e.ledgerId);
      rows.push({
        date: v.date,
        voucherNo: v.voucherNo,
        voucherType: v.voucherType,
        particulars: opp ? opp.ledgerName : v.partyLedgerName || v.voucherType,
        inflow,
        outflow,
      });
    }
  }

  return { inflowPaise, outflowPaise, netFlowPaise: inflowPaise - outflowPaise, rows };
}
