import type { AccountGroup, NatureOfGroup, VoucherKind } from '../types/accounting';

export const INDIAN_STATES = [
  'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh',
  'Delhi', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jharkhand',
  'Karnataka', 'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Manipur',
  'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Punjab', 'Rajasthan',
  'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh',
  'Uttarakhand', 'West Bengal', 'Jammu & Kashmir', 'Ladakh', 'Puducherry',
];

export const DEFAULT_GST_RATES = [0, 5, 12, 18, 28];

export const VOUCHER_TYPES_META: {
  kind: VoucherKind;
  shortKey: string;
  abbr: string;
  prefix: string;
  colorClass: string;
  category: 'accounting' | 'inventory' | 'order' | 'payroll';
}[] = [
  { kind: 'Contra', shortKey: 'F4', abbr: 'Ctra', prefix: 'CTR-', colorClass: 'bg-[#d9e8f5]', category: 'accounting' },
  { kind: 'Payment', shortKey: 'F5', abbr: 'Pymt', prefix: 'PMT-', colorClass: 'bg-[#f5e2d9]', category: 'accounting' },
  { kind: 'Receipt', shortKey: 'F6', abbr: 'Rcpt', prefix: 'RCP-', colorClass: 'bg-[#d9eedf]', category: 'accounting' },
  { kind: 'Journal', shortKey: 'F7', abbr: 'Jrnl', prefix: 'JRN-', colorClass: 'bg-[#ebe3f5]', category: 'accounting' },
  { kind: 'Sales', shortKey: 'F8', abbr: 'Sale', prefix: 'INV-', colorClass: 'bg-[#d8ece8]', category: 'accounting' },
  { kind: 'Purchase', shortKey: 'F9', abbr: 'Purc', prefix: 'PUR-', colorClass: 'bg-[#f4e6d2]', category: 'accounting' },
  { kind: 'Credit Note', shortKey: 'Alt+F8', abbr: 'C/Note', prefix: 'CN-', colorClass: 'bg-[#e8f0dc]', category: 'accounting' },
  { kind: 'Debit Note', shortKey: 'Alt+F9', abbr: 'D/Note', prefix: 'DN-', colorClass: 'bg-[#f2dede]', category: 'accounting' },
  { kind: 'Reversing Journal', shortKey: 'Alt+F10', abbr: 'RevJ', prefix: 'REV-', colorClass: 'bg-[#e5e7f0]', category: 'accounting' },
  { kind: 'Memorandum', shortKey: 'F10', abbr: 'Memo', prefix: 'MEM-', colorClass: 'bg-[#f5f3dc]', category: 'accounting' },
  { kind: 'Optional', shortKey: 'F10', abbr: 'Optn', prefix: 'OPT-', colorClass: 'bg-[#ececec]', category: 'accounting' },
  { kind: 'Delivery Note', shortKey: 'F10', abbr: 'DelN', prefix: 'DLN-', colorClass: 'bg-[#dff0ee]', category: 'inventory' },
  { kind: 'Receipt Note', shortKey: 'F10', abbr: 'RcptN', prefix: 'GRN-', colorClass: 'bg-[#e4f0df]', category: 'inventory' },
  { kind: 'Stock Journal', shortKey: 'Alt+F7', abbr: 'StkJ', prefix: 'STJ-', colorClass: 'bg-[#e8e3d9]', category: 'inventory' },
  { kind: 'Physical Stock', shortKey: 'F10', abbr: 'PhSt', prefix: 'PHS-', colorClass: 'bg-[#e3e9ee]', category: 'inventory' },
  { kind: 'Material In', shortKey: 'F10', abbr: 'MatIn', prefix: 'MIN-', colorClass: 'bg-[#dfe9f0]', category: 'inventory' },
  { kind: 'Material Out', shortKey: 'F10', abbr: 'MatOut', prefix: 'MOT-', colorClass: 'bg-[#f0e4df]', category: 'inventory' },
  { kind: 'Rejections In', shortKey: 'F10', abbr: 'RejIn', prefix: 'RJN-', colorClass: 'bg-[#e2e8f0]', category: 'inventory' },
  { kind: 'Rejections Out', shortKey: 'F10', abbr: 'RejOut', prefix: 'RJO-', colorClass: 'bg-[#f5e6e8]', category: 'inventory' },
  { kind: 'Sales Order', shortKey: 'F10', abbr: 'S/Ord', prefix: 'SO-', colorClass: 'bg-[#d9ece7]', category: 'order' },
  { kind: 'Purchase Order', shortKey: 'F10', abbr: 'P/Ord', prefix: 'PO-', colorClass: 'bg-[#f0e6d5]', category: 'order' },
  { kind: 'Payroll', shortKey: 'F10', abbr: 'Pyrl', prefix: 'PRL-', colorClass: 'bg-[#e4e8f5]', category: 'payroll' },
];

export const STANDARD_GROUPS: {
  id: string;
  name: string;
  parentId: string;
  parentName: string;
  nature: NatureOfGroup;
  affectsGrossProfit: boolean;
  isPrimary: boolean;
}[] = [
  { id: 'grp_capital', name: 'Capital Account', parentId: '', parentName: 'Primary', nature: 'Liabilities', affectsGrossProfit: false, isPrimary: true },
  { id: 'grp_reserves', name: 'Reserves and Surplus', parentId: 'grp_capital', parentName: 'Capital Account', nature: 'Liabilities', affectsGrossProfit: false, isPrimary: false },
  { id: 'grp_loans', name: 'Loans (Liability)', parentId: '', parentName: 'Primary', nature: 'Liabilities', affectsGrossProfit: false, isPrimary: true },
  { id: 'grp_bank_od', name: 'Bank OD Accounts', parentId: 'grp_loans', parentName: 'Loans (Liability)', nature: 'Liabilities', affectsGrossProfit: false, isPrimary: false },
  { id: 'grp_current_liab', name: 'Current Liabilities', parentId: '', parentName: 'Primary', nature: 'Liabilities', affectsGrossProfit: false, isPrimary: true },
  { id: 'grp_duties', name: 'Duties and Taxes', parentId: 'grp_current_liab', parentName: 'Current Liabilities', nature: 'Liabilities', affectsGrossProfit: false, isPrimary: false },
  { id: 'grp_creditors', name: 'Sundry Creditors', parentId: 'grp_current_liab', parentName: 'Current Liabilities', nature: 'Liabilities', affectsGrossProfit: false, isPrimary: false },
  { id: 'grp_provisions', name: 'Provisions', parentId: 'grp_current_liab', parentName: 'Current Liabilities', nature: 'Liabilities', affectsGrossProfit: false, isPrimary: false },
  { id: 'grp_fixed_assets', name: 'Fixed Assets', parentId: '', parentName: 'Primary', nature: 'Assets', affectsGrossProfit: false, isPrimary: true },
  { id: 'grp_investments', name: 'Investments', parentId: '', parentName: 'Primary', nature: 'Assets', affectsGrossProfit: false, isPrimary: true },
  { id: 'grp_current_assets', name: 'Current Assets', parentId: '', parentName: 'Primary', nature: 'Assets', affectsGrossProfit: false, isPrimary: true },
  { id: 'grp_stock', name: 'Stock-in-Hand', parentId: 'grp_current_assets', parentName: 'Current Assets', nature: 'Assets', affectsGrossProfit: false, isPrimary: false },
  { id: 'grp_debtors', name: 'Sundry Debtors', parentId: 'grp_current_assets', parentName: 'Current Assets', nature: 'Assets', affectsGrossProfit: false, isPrimary: false },
  { id: 'grp_cash', name: 'Cash-in-Hand', parentId: 'grp_current_assets', parentName: 'Current Assets', nature: 'Assets', affectsGrossProfit: false, isPrimary: false },
  { id: 'grp_bank', name: 'Bank Accounts', parentId: 'grp_current_assets', parentName: 'Current Assets', nature: 'Assets', affectsGrossProfit: false, isPrimary: false },
  { id: 'grp_deposits', name: 'Deposits (Asset)', parentId: 'grp_current_assets', parentName: 'Current Assets', nature: 'Assets', affectsGrossProfit: false, isPrimary: false },
  { id: 'grp_branch', name: 'Branch / Divisions', parentId: '', parentName: 'Primary', nature: 'Liabilities', affectsGrossProfit: false, isPrimary: true },
  { id: 'grp_sales', name: 'Sales Accounts', parentId: '', parentName: 'Primary', nature: 'Income', affectsGrossProfit: true, isPrimary: true },
  { id: 'grp_direct_inc', name: 'Direct Incomes', parentId: '', parentName: 'Primary', nature: 'Income', affectsGrossProfit: true, isPrimary: true },
  { id: 'grp_indirect_inc', name: 'Indirect Incomes', parentId: '', parentName: 'Primary', nature: 'Income', affectsGrossProfit: false, isPrimary: true },
  { id: 'grp_purchase', name: 'Purchase Accounts', parentId: '', parentName: 'Primary', nature: 'Expenses', affectsGrossProfit: true, isPrimary: true },
  { id: 'grp_direct_exp', name: 'Direct Expenses', parentId: '', parentName: 'Primary', nature: 'Expenses', affectsGrossProfit: true, isPrimary: true },
  { id: 'grp_indirect_exp', name: 'Indirect Expenses', parentId: '', parentName: 'Primary', nature: 'Expenses', affectsGrossProfit: false, isPrimary: true },
];

export const DEFAULT_TDS_SECTIONS = [
  { id: 'tds_194c', code: '194C', name: 'Contractors / Sub-contractors', nature: 'TDS' as const, ratePercent: 1, thresholdPaise: 3000000 },
  { id: 'tds_194j', code: '194J', name: 'Professional / Technical Fees', nature: 'TDS' as const, ratePercent: 10, thresholdPaise: 3000000 },
  { id: 'tds_194i', code: '194I', name: 'Rent (Land / Building)', nature: 'TDS' as const, ratePercent: 10, thresholdPaise: 24000000 },
  { id: 'tds_194h', code: '194H', name: 'Commission / Brokerage', nature: 'TDS' as const, ratePercent: 5, thresholdPaise: 1500000 },
  { id: 'tds_192', code: '192', name: 'Salary', nature: 'TDS' as const, ratePercent: 10, thresholdPaise: 25000000 },
  { id: 'tcs_206c', code: '206C(1H)', name: 'Sale of Goods (TCS)', nature: 'TCS' as const, ratePercent: 0.1, thresholdPaise: 500000000 },
];

export function isGroupDescendant(
  groupId: string,
  targetAncestorId: string,
  groups: AccountGroup[]
): boolean {
  let curr = groups.find((g) => g.id === groupId);
  let guard = 0;
  while (curr && guard < 10) {
    if (curr.id === targetAncestorId) return true;
    if (!curr.parentGroupId) return false;
    curr = groups.find((g) => g.id === curr!.parentGroupId);
    guard++;
  }
  return false;
}
