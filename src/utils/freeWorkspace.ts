import type {
  Company,
  CompanyDataset,
  Voucher,
  VoucherTypeConfig,
} from '../types/accounting';
import {
  DEFAULT_GST_RATES,
  DEFAULT_TDS_SECTIONS,
  STANDARD_GROUPS,
  VOUCHER_TYPES_META,
} from './constants';
import { currentFinancialYear, makeSafeId, todayIso } from './money';

const FREE_WORKSPACE_KEY = 'sa_free_workspace_v1';
const FREE_OWNER_ID = 'free_workspace_user';

export const FREE_DEMO_MAX_COMPANIES = 1;
export const FREE_DEMO_MAX_VOUCHERS = 15;

export function isEducationalDateAllowed(isoDate: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((isoDate || '').trim());
  if (!m) return false;
  const day = m[3];
  return day === '01' || day === '02' || day === '31';
}

export function defaultEducationalDate(): string {
  return `${todayIso().slice(0, 7)}-01`;
}

let activeStorageKey = FREE_WORKSPACE_KEY;
let activeOwnerId = FREE_OWNER_ID;
let activeEmptyByDefault = false;

export function setLocalWorkspaceScope(opts: {
  storageKey: string;
  ownerId: string;
  emptyByDefault?: boolean;
}): void {
  activeStorageKey = opts.storageKey || FREE_WORKSPACE_KEY;
  activeOwnerId = opts.ownerId || FREE_OWNER_ID;
  activeEmptyByDefault = Boolean(opts.emptyByDefault);
}

export function resetLocalWorkspaceScope(): void {
  activeStorageKey = FREE_WORKSPACE_KEY;
  activeOwnerId = FREE_OWNER_ID;
  activeEmptyByDefault = false;
}

export interface FreeWorkspaceStore {
  companies: Company[];
  datasets: Record<string, CompanyDataset>;
}

function makeEmptyDataset(): CompanyDataset {
  return {
    groups: [],
    ledgers: [],
    voucherTypes: [],
    vouchers: [],
    stockGroups: [],
    stockCategories: [],
    units: [],
    godowns: [],
    stockItems: [],
    costCategories: [],
    costCentres: [],
    currencies: [],
    priceLists: [],
    employees: [],
    payHeads: [],
    payrollCategories: [],
    attendanceTypes: [],
    payrollRecords: [],
    tdsSections: [],
    bankReconciliations: [],
    budgets: [],
    auditLogs: [],
    backups: [],
    members: [],
  };
}

function buildSeededFreeDataset(
  companyId: string,
  meta: { name: string; address?: string; currencySymbol?: string },
  includeSamples = false
): CompanyDataset {
  const nowIso = new Date().toISOString();
  const today = todayIso();
  const ds = makeEmptyDataset();

  ds.members = [
    {
      uid: FREE_OWNER_ID,
      email: 'free-workspace@local',
      displayName: 'Free Workspace User',
      role: 'admin',
      canCreateVoucher: true,
      canAlterVoucher: true,
      canDeleteVoucher: true,
      canViewReports: true,
    },
  ];

  ds.groups = STANDARD_GROUPS.map((g) => ({
    id: g.id,
    companyId,
    createdBy: FREE_OWNER_ID,
    name: g.name,
    parentGroupId: g.parentId,
    parentGroupName: g.parentName,
    nature: g.nature,
    affectsGrossProfit: g.affectsGrossProfit,
    isPrimary: g.isPrimary,
    isReserved: true,
    createdAt: nowIso,
    updatedAt: nowIso,
  }));

  const coreLedgers: {
    id: string;
    name: string;
    groupId: string;
    groupName: string;
    obType: 'Dr' | 'Cr';
    gstApplicable?: boolean;
  }[] = [
    { id: 'ldg_cash', name: 'Cash', groupId: 'grp_cash', groupName: 'Cash-in-Hand', obType: 'Dr' },
    { id: 'ldg_pnl', name: 'Profit & Loss A/c', groupId: 'grp_reserves', groupName: 'Reserves and Surplus', obType: 'Cr' },
    { id: 'ldg_sales_local', name: 'Local Sales', groupId: 'grp_sales', groupName: 'Sales Accounts', obType: 'Cr', gstApplicable: true },
    { id: 'ldg_sales_inter', name: 'Interstate Sales', groupId: 'grp_sales', groupName: 'Sales Accounts', obType: 'Cr', gstApplicable: true },
    { id: 'ldg_purchase_local', name: 'Local Purchases', groupId: 'grp_purchase', groupName: 'Purchase Accounts', obType: 'Dr', gstApplicable: true },
    { id: 'ldg_purchase_inter', name: 'Interstate Purchases', groupId: 'grp_purchase', groupName: 'Purchase Accounts', obType: 'Dr', gstApplicable: true },
    { id: 'ldg_cgst', name: 'CGST', groupId: 'grp_duties', groupName: 'Duties and Taxes', obType: 'Cr', gstApplicable: true },
    { id: 'ldg_sgst', name: 'SGST', groupId: 'grp_duties', groupName: 'Duties and Taxes', obType: 'Cr', gstApplicable: true },
    { id: 'ldg_igst', name: 'IGST', groupId: 'grp_duties', groupName: 'Duties and Taxes', obType: 'Cr', gstApplicable: true },
    { id: 'ldg_cess', name: 'GST Cess', groupId: 'grp_duties', groupName: 'Duties and Taxes', obType: 'Cr', gstApplicable: true },
    { id: 'ldg_vat', name: 'VAT', groupId: 'grp_duties', groupName: 'Duties and Taxes', obType: 'Cr' },
    { id: 'ldg_excise', name: 'Excise Duty', groupId: 'grp_duties', groupName: 'Duties and Taxes', obType: 'Cr' },
    { id: 'ldg_service_tax', name: 'Service Tax', groupId: 'grp_duties', groupName: 'Duties and Taxes', obType: 'Cr' },
    { id: 'ldg_roundoff', name: 'Round Off', groupId: 'grp_indirect_exp', groupName: 'Indirect Expenses', obType: 'Dr' },
    { id: 'ldg_tds_payable', name: 'TDS Payable', groupId: 'grp_duties', groupName: 'Duties and Taxes', obType: 'Cr' },
    { id: 'ldg_salary_exp', name: 'Salaries & Wages', groupId: 'grp_indirect_exp', groupName: 'Indirect Expenses', obType: 'Dr' },
    { id: 'ldg_salary_payable', name: 'Salary Payable', groupId: 'grp_current_liab', groupName: 'Current Liabilities', obType: 'Cr' },
    { id: 'ldg_pf_payable', name: 'PF Payable', groupId: 'grp_duties', groupName: 'Duties and Taxes', obType: 'Cr' },
  ];

  ds.ledgers = coreLedgers.map((l) => ({
    id: l.id,
    companyId,
    createdBy: FREE_OWNER_ID,
    name: l.name,
    underGroupId: l.groupId,
    underGroupName: l.groupName,
    openingBalancePaise: 0,
    openingBalanceType: l.obType,
    gstApplicable: l.gstApplicable ?? false,
    billWiseEnabled: false,
    tdsApplicable: false,
    costCenterApplicable: false,
    createdAt: nowIso,
    updatedAt: nowIso,
  }));

  ds.voucherTypes = VOUCHER_TYPES_META.map((vt) => {
    const vtId = `vt_${vt.abbr.toLowerCase().replace(/[^a-z0-9]/g, '')}`;
    return {
      id: vtId,
      companyId,
      createdBy: FREE_OWNER_ID,
      name: vt.kind,
      baseType: vt.kind,
      abbreviation: vt.abbr,
      numberingMethod: 'automatic',
      prefix: vt.prefix,
      nextNumber: 1,
      active: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  });

  ds.units = [
    { id: 'unit_nos', symbol: 'Nos', formalName: 'Numbers', decimalPlaces: 0, companyId, createdBy: FREE_OWNER_ID },
    { id: 'unit_pcs', symbol: 'Pcs', formalName: 'Pieces', decimalPlaces: 0, companyId, createdBy: FREE_OWNER_ID },
    { id: 'unit_kgs', symbol: 'Kgs', formalName: 'Kilograms', decimalPlaces: 3, companyId, createdBy: FREE_OWNER_ID },
    { id: 'unit_ltr', symbol: 'Ltr', formalName: 'Litres', decimalPlaces: 2, companyId, createdBy: FREE_OWNER_ID },
    { id: 'unit_box', symbol: 'Box', formalName: 'Boxes', decimalPlaces: 0, companyId, createdBy: FREE_OWNER_ID },
  ];

  ds.godowns = [
    {
      id: 'gdw_main',
      companyId,
      createdBy: FREE_OWNER_ID,
      name: 'Main Location',
      address: meta.address || 'Head Office Warehouse',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];

  ds.tdsSections = DEFAULT_TDS_SECTIONS.map((t) => ({
    ...t,
    companyId,
    createdBy: FREE_OWNER_ID,
  }));

  ds.currencies = [
    {
      id: 'cur_inr',
      companyId,
      createdBy: FREE_OWNER_ID,
      symbol: meta.currencySymbol || '₹',
      formalName: 'Indian Rupee',
      exchangeRate: 1,
      decimalPlaces: 2,
    },
  ];

  if (includeSamples) {
    ds.ledgers.push(
      {
        id: 'ldg_demo_customer',
        companyId,
        createdBy: FREE_OWNER_ID,
        name: 'Shree Ganesh Traders',
        underGroupId: 'grp_debtors',
        underGroupName: 'Sundry Debtors',
        openingBalancePaise: 0,
        openingBalanceType: 'Dr',
        state: 'Gujarat',
        gstRegType: 'Regular',
        billWiseEnabled: true,
      },
      {
        id: 'ldg_demo_supplier',
        companyId,
        createdBy: FREE_OWNER_ID,
        name: 'Navkar Distributors',
        underGroupId: 'grp_creditors',
        underGroupName: 'Sundry Creditors',
        openingBalancePaise: 0,
        openingBalanceType: 'Cr',
        state: 'Gujarat',
        gstRegType: 'Regular',
        billWiseEnabled: true,
      }
    );

    ds.stockGroups = [
      { id: 'sg_general', companyId, createdBy: FREE_OWNER_ID, name: 'General Products', parentGroupId: '' },
    ];

    ds.stockItems = [
      {
        id: 'itm_demo_1',
        companyId,
        createdBy: FREE_OWNER_ID,
        name: 'Laser Printer Paper A4 (500 Sheets)',
        stockGroupId: 'sg_general',
        stockGroupName: 'General Products',
        unitId: 'unit_box',
        unitSymbol: 'Box',
        godownId: 'gdw_main',
        godownName: 'Main Location',
        hsnCode: '4802',
        gstRate: 12,
        openingQty: 50,
        openingRatePaise: 22000,
        openingValuePaise: 1100000,
        purchaseRatePaise: 22000,
        salesRatePaise: 28000,
        reorderLevel: 10,
      },
      {
        id: 'itm_demo_2',
        companyId,
        createdBy: FREE_OWNER_ID,
        name: 'Wireless Barcode Scanner',
        stockGroupId: 'sg_general',
        stockGroupName: 'General Products',
        unitId: 'unit_nos',
        unitSymbol: 'Nos',
        godownId: 'gdw_main',
        godownName: 'Main Location',
        hsnCode: '8471',
        gstRate: 18,
        openingQty: 20,
        openingRatePaise: 145000,
        openingValuePaise: 2900000,
        purchaseRatePaise: 145000,
        salesRatePaise: 185000,
        reorderLevel: 5,
      },
    ];

    ds.priceLists = [
      {
        id: 'pl_demo_wholesale_1',
        companyId,
        createdBy: FREE_OWNER_ID,
        name: 'Wholesale',
        stockItemId: 'itm_demo_1',
        stockItemName: 'Laser Printer Paper A4 (500 Sheets)',
        ratePaise: 26500,
        discountPercent: 2,
        effectiveFrom: today,
        slabs: [
          { fromQty: 0, toQty: 10, ratePaise: 26500, discountPercent: 2 },
          { fromQty: 10, toQty: null, ratePaise: 25000, discountPercent: 5 },
        ],
      },
    ];
  }

  ds.auditLogs = [
    {
      id: makeSafeId('aud'),
      companyId,
      createdBy: FREE_OWNER_ID,
      action: 'CREATE_COMPANY',
      entityType: 'Company',
      entityId: companyId,
      summary: `Opened Free Workspace company "${meta.name}"`,
      userEmail: 'free-workspace@local',
      userName: 'Free Workspace User',
      timestampIso: nowIso,
    },
  ];

  return ds;
}

export function createInitialFreeWorkspace(): FreeWorkspaceStore {
  const fy = currentFinancialYear();
  const companyId = 'co_free_demo';
  const prefixes: Record<string, string> = {};
  for (const vt of VOUCHER_TYPES_META) prefixes[vt.kind] = vt.prefix;

  const demoCompany: Company = {
    id: companyId,
    ownerId: FREE_OWNER_ID,
    memberUids: [FREE_OWNER_ID],
    name: 'Global Demo Traders (Free Workspace)',
    address: 'Commercial Business Park, India',
    state: 'Gujarat',
    country: 'India',
    fyStart: fy.fyStart,
    fyEnd: fy.fyEnd,
    booksBegin: fy.fyStart,
    currencySymbol: '₹',
    decimalPlaces: 2,
    dateFormat: 'DD-MM-YYYY',
    voucherNumbering: 'automatic',
    gstEnabled: true,
    inventoryEnabled: true,
    payrollEnabled: true,
    tdsEnabled: true,
    billWiseEnabled: true,
    costCenterEnabled: true,
    theme: 'classic-cream',
    logoText: 'GD',
    gstRates: DEFAULT_GST_RATES,
    voucherPrefixes: prefixes,
    seeded: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  return {
    companies: [demoCompany],
    datasets: {
      [companyId]: buildSeededFreeDataset(
        companyId,
        { name: demoCompany.name, address: demoCompany.address, currencySymbol: demoCompany.currencySymbol },
        true
      ),
    },
  };
}

export function loadFreeWorkspace(): FreeWorkspaceStore {
  try {
    const raw = localStorage.getItem(activeStorageKey);
    if (raw) {
      const parsed = JSON.parse(raw) as FreeWorkspaceStore;
      if (parsed && Array.isArray(parsed.companies) && parsed.datasets) {
        return parsed;
      }
    }
  } catch {
    // ignore storage read error
  }
  const initial: FreeWorkspaceStore = activeEmptyByDefault
    ? { companies: [], datasets: {} }
    : createInitialFreeWorkspace();
  saveFreeWorkspace(initial);
  return initial;
}

export function saveFreeWorkspace(store: FreeWorkspaceStore): void {
  try {
    localStorage.setItem(activeStorageKey, JSON.stringify(store));
  } catch {
    // ignore storage quota errors
  }
}

export function createFreeCompany(
  input: Omit<Company, 'id' | 'ownerId' | 'memberUids' | 'createdAt' | 'updatedAt' | 'seeded'>
): { store: FreeWorkspaceStore; created: Company } {
  const store = loadFreeWorkspace();
  if (activeOwnerId === FREE_OWNER_ID && store.companies.length >= FREE_DEMO_MAX_COMPANIES) {
    throw new Error(
      `Demo limit reached: Free Workspace allows maximum ${FREE_DEMO_MAX_COMPANIES} company. Activate a license for multi-company access.`
    );
  }
  const companyId = makeSafeId('co_free');
  const prefixes: Record<string, string> = {};
  for (const vt of VOUCHER_TYPES_META) prefixes[vt.kind] = vt.prefix;

  const created: Company = {
    ...input,
    id: companyId,
    ownerId: activeOwnerId,
    memberUids: [activeOwnerId],
    currencySymbol: input.currencySymbol || '₹',
    decimalPlaces: typeof input.decimalPlaces === 'number' ? Math.trunc(input.decimalPlaces) : 2,
    dateFormat: input.dateFormat || 'DD-MM-YYYY',
    voucherNumbering: input.voucherNumbering || 'automatic',
    gstEnabled: input.gstEnabled ?? true,
    inventoryEnabled: input.inventoryEnabled ?? true,
    payrollEnabled: input.payrollEnabled ?? true,
    tdsEnabled: input.tdsEnabled ?? true,
    billWiseEnabled: input.billWiseEnabled ?? true,
    costCenterEnabled: input.costCenterEnabled ?? true,
    theme: input.theme || 'classic-cream',
    logoText: (input.logoText || input.name.slice(0, 2).toUpperCase()).slice(0, 12),
    gstRates: input.gstRates?.length ? input.gstRates.slice(0, 15) : DEFAULT_GST_RATES,
    voucherPrefixes: input.voucherPrefixes || prefixes,
    seeded: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const nextStore: FreeWorkspaceStore = {
    companies: [...store.companies, created].sort((a, b) => a.name.localeCompare(b.name)),
    datasets: {
      ...store.datasets,
      [companyId]: buildSeededFreeDataset(
        companyId,
        { name: created.name, address: created.address, currencySymbol: created.currencySymbol },
        false
      ),
    },
  };
  saveFreeWorkspace(nextStore);
  return { store: nextStore, created };
}

export function updateFreeCompany(companyId: string, updates: Partial<Company>): FreeWorkspaceStore {
  const store = loadFreeWorkspace();
  const nextCompanies = store.companies.map((c) =>
    c.id === companyId ? { ...c, ...updates, id: c.id, ownerId: c.ownerId, updatedAt: new Date().toISOString() } : c
  );
  const nextStore: FreeWorkspaceStore = { ...store, companies: nextCompanies };
  saveFreeWorkspace(nextStore);
  return nextStore;
}

export function deleteFreeCompany(companyId: string): FreeWorkspaceStore {
  const store = loadFreeWorkspace();
  const nextDatasets = { ...store.datasets };
  delete nextDatasets[companyId];
  const nextStore: FreeWorkspaceStore = {
    companies: store.companies.filter((c) => c.id !== companyId),
    datasets: nextDatasets,
  };
  saveFreeWorkspace(nextStore);
  return nextStore;
}

export function getFreeDataset(store: FreeWorkspaceStore, companyId: string): CompanyDataset {
  const ds = store.datasets[companyId];
  if (!ds) return makeEmptyDataset();
  return {
    ...ds,
    groups: [...ds.groups].sort((a, b) => a.name.localeCompare(b.name)),
    ledgers: [...ds.ledgers].sort((a, b) => a.name.localeCompare(b.name)),
    voucherTypes: [...ds.voucherTypes].sort((a, b) => a.name.localeCompare(b.name)),
    vouchers: [...ds.vouchers].sort((a, b) =>
      a.date === b.date ? a.voucherNo.localeCompare(b.voucherNo) : a.date.localeCompare(b.date)
    ),
    stockGroups: [...ds.stockGroups].sort((a, b) => a.name.localeCompare(b.name)),
    stockCategories: [...ds.stockCategories].sort((a, b) => a.name.localeCompare(b.name)),
    stockItems: [...ds.stockItems].sort((a, b) => a.name.localeCompare(b.name)),
    employees: [...ds.employees].sort((a, b) => a.name.localeCompare(b.name)),
    payrollRecords: [...ds.payrollRecords].sort((a, b) => b.date.localeCompare(a.date)),
    auditLogs: [...ds.auditLogs].sort((a, b) => b.timestampIso.localeCompare(a.timestampIso)),
    backups: [...ds.backups].sort((a, b) => b.timestampIso.localeCompare(a.timestampIso)),
  };
}

export function saveFreeMaster(
  companyId: string,
  subCol: string,
  data: Record<string, unknown>,
  auditSummary?: { action: string; entityType: string; summary: string }
): { id: string; dataset: CompanyDataset } {
  const store = loadFreeWorkspace();
  const ds = store.datasets[companyId] || makeEmptyDataset();
  const id = (typeof data.id === 'string' && data.id.trim()) || makeSafeId(subCol.slice(0, 3));
  const nowIso = new Date().toISOString();

  const key = subCol as keyof CompanyDataset;
  const list = Array.isArray(ds[key]) ? ([...(ds[key] as unknown as Record<string, unknown>[])]) : [];
  const existingIdx = list.findIndex((item) => item.id === id);
  const record = {
    ...(existingIdx >= 0 ? list[existingIdx] : {}),
    ...data,
    id,
    companyId,
    createdBy: FREE_OWNER_ID,
    createdAt: existingIdx >= 0 ? list[existingIdx].createdAt || nowIso : nowIso,
    updatedAt: nowIso,
  };
  if (existingIdx >= 0) list[existingIdx] = record;
  else list.push(record);

  const nextAudit = [...ds.auditLogs];
  if (auditSummary) {
    nextAudit.push({
      id: makeSafeId('aud'),
      companyId,
      createdBy: FREE_OWNER_ID,
      action: auditSummary.action,
      entityType: auditSummary.entityType,
      entityId: id,
      summary: auditSummary.summary,
      userEmail: 'free-workspace@local',
      userName: 'Free Workspace User',
      timestampIso: nowIso,
    });
  }

  const nextDs: CompanyDataset = {
    ...ds,
    [key]: list,
    auditLogs: nextAudit,
  };
  const nextStore: FreeWorkspaceStore = {
    ...store,
    datasets: { ...store.datasets, [companyId]: nextDs },
  };
  saveFreeWorkspace(nextStore);
  return { id, dataset: getFreeDataset(nextStore, companyId) };
}

export function deleteFreeMaster(
  companyId: string,
  subCol: string,
  id: string,
  auditSummary?: { entityType: string; summary: string }
): CompanyDataset {
  const store = loadFreeWorkspace();
  const ds = store.datasets[companyId] || makeEmptyDataset();
  const key = subCol as keyof CompanyDataset;
  const list = Array.isArray(ds[key])
    ? (ds[key] as unknown as Record<string, unknown>[]).filter((item) => item.id !== id)
    : [];
  const nextAudit = [...ds.auditLogs];
  if (auditSummary) {
    nextAudit.push({
      id: makeSafeId('aud'),
      companyId,
      createdBy: FREE_OWNER_ID,
      action: 'DELETE',
      entityType: auditSummary.entityType,
      entityId: id,
      summary: auditSummary.summary,
      userEmail: 'free-workspace@local',
      userName: 'Free Workspace User',
      timestampIso: new Date().toISOString(),
    });
  }
  const nextDs: CompanyDataset = { ...ds, [key]: list, auditLogs: nextAudit };
  const nextStore: FreeWorkspaceStore = {
    ...store,
    datasets: { ...store.datasets, [companyId]: nextDs },
  };
  saveFreeWorkspace(nextStore);
  return getFreeDataset(nextStore, companyId);
}

export function saveFreeVoucher(
  companyId: string,
  voucher: Omit<Voucher, 'id' | 'companyId' | 'createdBy' | 'createdAt' | 'updatedAt'> & { id?: string },
  autoCfg?: { voucherTypeId: string; prefix: string }
): { saved: Voucher; dataset: CompanyDataset } {
  const store = loadFreeWorkspace();
  const ds = store.datasets[companyId] || makeEmptyDataset();
  const voucherId = voucher.id || makeSafeId('vch');
  const existingIdx = ds.vouchers.findIndex((v) => v.id === voucherId);
  const isEdit = existingIdx >= 0;

  if (activeOwnerId === FREE_OWNER_ID) {
    if (!isEducationalDateAllowed(voucher.date)) {
      throw new Error(
        'Demo / Educational Mode allows voucher dates only on 1st, 2nd, or 31st of a month (3rd–30th are locked). Activate a license for daily billing.'
      );
    }
    if (!isEdit && ds.vouchers.length >= FREE_DEMO_MAX_VOUCHERS) {
      throw new Error(
        `Demo limit reached: Free Workspace allows maximum ${FREE_DEMO_MAX_VOUCHERS} vouchers. Activate a license for unlimited entries.`
      );
    }
  }

  const isNonAccounting =
    voucher.voucherType === 'Sales Order' ||
    voucher.voucherType === 'Purchase Order' ||
    voucher.voucherType === 'Delivery Note' ||
    voucher.voucherType === 'Receipt Note' ||
    voucher.voucherType === 'Physical Stock' ||
    voucher.voucherType === 'Stock Journal' ||
    voucher.voucherType === 'Material In' ||
    voucher.voucherType === 'Material Out' ||
    voucher.voucherType === 'Rejections In' ||
    voucher.voucherType === 'Rejections Out' ||
    voucher.voucherType === 'Memorandum' ||
    voucher.voucherType === 'Optional';

  const drSum = voucher.entries.filter((e) => e.drCr === 'Dr').reduce((s, e) => s + e.amountPaise, 0);
  const crSum = voucher.entries.filter((e) => e.drCr === 'Cr').reduce((s, e) => s + e.amountPaise, 0);

  if (!isNonAccounting && !voucher.isCancelled && drSum !== crSum) {
    throw new Error(`Unbalanced voucher: Debit (${drSum}) does not equal Credit (${crSum}).`);
  }
  if (!isNonAccounting && !voucher.isCancelled && drSum === 0) {
    throw new Error('Voucher total amount cannot be zero.');
  }

  const trimmedVoucherNoSuffix = voucherId;
  void trimmedVoucherNoSuffix;
  let finalVoucherNo = voucher.voucherNo;
  let nextVoucherTypes: VoucherTypeConfig[] = [...ds.voucherTypes];

  if (!isEdit && autoCfg && !finalVoucherNo.trim()) {
    const vtIdx = nextVoucherTypes.findIndex((vt) => vt.id === autoCfg.voucherTypeId);
    const nextNum = vtIdx >= 0 ? Number(nextVoucherTypes[vtIdx].nextNumber || 1) : 1;
    finalVoucherNo = `${autoCfg.prefix}${String(nextNum).padStart(4, '0')}`;
    if (vtIdx >= 0) {
      nextVoucherTypes[vtIdx] = { ...nextVoucherTypes[vtIdx], nextNumber: nextNum + 1 };
    }
  }

  if (!finalVoucherNo.trim()) {
    finalVoucherNo = `${voucher.voucherType.slice(0, 3).toUpperCase()}-${String(Date.now()).slice(-4)}`;
  }

  const trimmedVoucherNo = finalVoucherNo.trim();
  const duplicateVch = ds.vouchers.find(
    (v) =>
      v.id !== voucherId &&
      v.voucherType === voucher.voucherType &&
      (v.voucherNo || '').trim().toLowerCase() === trimmedVoucherNo.toLowerCase()
  );
  if (duplicateVch) {
    throw new Error(`Voucher number "${trimmedVoucherNo}" already exists for ${voucher.voucherType}. Enter a unique number.`);
  }
  finalVoucherNo = trimmedVoucherNo;

  const nowIso = new Date().toISOString();
  const prev = isEdit ? ds.vouchers[existingIdx] : null;
  const saved: Voucher = {
    ...voucher,
    id: voucherId,
    companyId,
    voucherNo: finalVoucherNo,
    totalDebitPaise: drSum,
    totalCreditPaise: crSum,
    revision: prev ? (prev.revision || 1) + 1 : 1,
    entries: voucher.entries.slice(0, 50),
    inventoryLines: voucher.inventoryLines?.slice(0, 50),
    createdBy: prev?.createdBy || FREE_OWNER_ID,
    createdAt: prev?.createdAt || nowIso,
    updatedAt: nowIso,
  };

  const nextVouchers = [...ds.vouchers];
  if (isEdit) nextVouchers[existingIdx] = saved;
  else nextVouchers.push(saved);

  const nextAudit = [
    ...ds.auditLogs,
    {
      id: makeSafeId('aud'),
      companyId,
      createdBy: FREE_OWNER_ID,
      action: isEdit ? 'ALTER_VOUCHER' : 'CREATE_VOUCHER',
      entityType: voucher.voucherType,
      entityId: voucherId,
      summary: `${isEdit ? 'Altered' : 'Created'} ${voucher.voucherType} #${finalVoucherNo} (${voucher.date})`,
      userEmail: 'free-workspace@local',
      userName: 'Free Workspace User',
      timestampIso: nowIso,
    },
  ];

  const nextDs: CompanyDataset = {
    ...ds,
    voucherTypes: nextVoucherTypes,
    vouchers: nextVouchers,
    auditLogs: nextAudit,
  };
  const nextStore: FreeWorkspaceStore = {
    ...store,
    datasets: { ...store.datasets, [companyId]: nextDs },
  };
  saveFreeWorkspace(nextStore);
  return { saved, dataset: getFreeDataset(nextStore, companyId) };
}
