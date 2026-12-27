import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import type {
  AccountGroup,
  AttendanceType,
  AuditLog,
  BackupMeta,
  BankReconciliationEntry,
  BudgetMaster,
  Company,
  CompanyDataset,
  CompanyMember,
  CostCategory,
  CostCentre,
  CurrencyMaster,
  Employee,
  Godown,
  Ledger,
  PayHead,
  PayrollCategory,
  PayrollRecord,
  PriceList,
  StockCategory,
  StockGroup,
  StockItem,
  TdsSection,
  UnitOfMeasure,
  Voucher,
  VoucherKind,
  VoucherTypeConfig,
} from '../types/accounting';
import {
  DEFAULT_GST_RATES,
  DEFAULT_TDS_SECTIONS,
  STANDARD_GROUPS,
  VOUCHER_TYPES_META,
} from '../utils/constants';
import { makeSafeId } from '../utils/money';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function cleanValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => cleanValue(item));
  }
  if (isPlainObject(value)) {
    const nested: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) nested[k] = cleanValue(v);
    }
    return nested;
  }
  return value;
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  return cleanValue(obj) as Record<string, unknown>;
}

export async function ensureUserProfile(): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid: user.uid,
        displayName: (user.displayName || user.email?.split('@')[0] || 'User').slice(0, 120),
        email: (user.email || '').slice(0, 180),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}`);
  }
}

export async function fetchUserCompanies(): Promise<Company[]> {
  const uid = auth.currentUser?.uid;
  if (!uid) return [];
  const path = 'companies';
  try {
    const q = query(
      collection(db, path),
      where('memberUids', 'array-contains', uid),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<Company, 'id'>) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createCompanyWithDefaults(
  input: Omit<Company, 'id' | 'ownerId' | 'memberUids' | 'createdAt' | 'updatedAt' | 'seeded'>
): Promise<Company> {
  const user = auth.currentUser;
  if (!user) throw new Error('User not authenticated');
  const companyId = makeSafeId('co');
  const companyRef = doc(db, 'companies', companyId);

  const prefixes: Record<string, string> = {};
  for (const vt of VOUCHER_TYPES_META) prefixes[vt.kind] = vt.prefix;

  const companyPayload = stripUndefined({
    ...input,
    id: companyId,
    ownerId: user.uid,
    memberUids: [user.uid],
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
    seeded: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    // 1. Create company first so Master Gate exists for subcollection writes
    await setDoc(companyRef, companyPayload);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `companies/${companyId}`);
  }

  // 2. Seed default groups, ledgers, voucher types, units, godown, TDS sections, and member record
  await seedCompanyDefaults(companyId, {
    name: input.name,
    address: input.address,
    currencySymbol: input.currencySymbol || '₹',
  });

  try {
    const freshSnap = await getDoc(companyRef);
    return { id: freshSnap.id, ...(freshSnap.data() as Omit<Company, 'id'>) };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `companies/${companyId}`);
  }
}

export async function seedCompanyDefaults(
  companyId: string,
  meta: { name: string; address?: string; currencySymbol?: string }
): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('User not authenticated');
  const companyRef = doc(db, 'companies', companyId);

  const [existingGroupsSnap, existingVtSnap] = await Promise.all([
    getDocs(query(collection(db, 'companies', companyId, 'groups'), limit(1))),
    getDocs(query(collection(db, 'companies', companyId, 'voucherTypes'), limit(1))),
  ]);

  if (existingGroupsSnap.empty) {
    try {
      // Batch 1: admin member + standard groups + core ledgers
      const batch1 = writeBatch(db);

      const memberRef = doc(db, 'companies', companyId, 'members', user.uid);
      batch1.set(memberRef, {
        uid: user.uid,
        email: (user.email || 'owner@local').slice(0, 180),
        displayName: (user.displayName || 'Admin').slice(0, 120),
        role: 'admin',
        canCreateVoucher: true,
        canAlterVoucher: true,
        canDeleteVoucher: true,
        canViewReports: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      for (const g of STANDARD_GROUPS) {
        batch1.set(doc(db, 'companies', companyId, 'groups', g.id), {
          id: g.id,
          companyId,
          createdBy: user.uid,
          name: g.name,
          parentGroupId: g.parentId,
          parentGroupName: g.parentName,
          nature: g.nature,
          affectsGrossProfit: g.affectsGrossProfit,
          isPrimary: g.isPrimary,
          isReserved: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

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

      for (const l of coreLedgers) {
        batch1.set(doc(db, 'companies', companyId, 'ledgers', l.id), {
          id: l.id,
          companyId,
          createdBy: user.uid,
          name: l.name,
          underGroupId: l.groupId,
          underGroupName: l.groupName,
          openingBalancePaise: 0,
          openingBalanceType: l.obType,
          gstApplicable: l.gstApplicable ?? false,
          billWiseEnabled: false,
          tdsApplicable: false,
          costCenterApplicable: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      await batch1.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `companies/${companyId}/seed_accounts`);
    }
  }

  if (existingVtSnap.empty) {
    try {
      // Batch 2: voucher types + units + godown + TDS sections + currency + audit log
      const batch2 = writeBatch(db);

      for (const vt of VOUCHER_TYPES_META) {
        const vtId = `vt_${vt.abbr.toLowerCase().replace(/[^a-z0-9]/g, '')}`;
        batch2.set(doc(db, 'companies', companyId, 'voucherTypes', vtId), {
          id: vtId,
          companyId,
          createdBy: user.uid,
          name: vt.kind,
          baseType: vt.kind,
          abbreviation: vt.abbr,
          numberingMethod: 'automatic',
          prefix: vt.prefix,
          nextNumber: 1,
          active: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      const defaultUnits = [
        { id: 'unit_nos', symbol: 'Nos', formalName: 'Numbers', decimalPlaces: 0 },
        { id: 'unit_pcs', symbol: 'Pcs', formalName: 'Pieces', decimalPlaces: 0 },
        { id: 'unit_kgs', symbol: 'Kgs', formalName: 'Kilograms', decimalPlaces: 3 },
        { id: 'unit_ltr', symbol: 'Ltr', formalName: 'Litres', decimalPlaces: 2 },
        { id: 'unit_box', symbol: 'Box', formalName: 'Boxes', decimalPlaces: 0 },
      ];
      for (const u of defaultUnits) {
        batch2.set(doc(db, 'companies', companyId, 'units', u.id), {
          ...u,
          companyId,
          createdBy: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      batch2.set(doc(db, 'companies', companyId, 'godowns', 'gdw_main'), {
        id: 'gdw_main',
        companyId,
        createdBy: user.uid,
        name: 'Main Location',
        address: meta.address || 'Head Office Warehouse',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      for (const t of DEFAULT_TDS_SECTIONS) {
        batch2.set(doc(db, 'companies', companyId, 'tdsSections', t.id), {
          ...t,
          companyId,
          createdBy: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      batch2.set(doc(db, 'companies', companyId, 'currencies', 'cur_inr'), {
        id: 'cur_inr',
        companyId,
        createdBy: user.uid,
        symbol: meta.currencySymbol || '₹',
        formalName: 'Indian Rupee',
        exchangeRate: 1,
        decimalPlaces: 2,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const audId = makeSafeId('aud');
      batch2.set(doc(db, 'companies', companyId, 'auditLogs', audId), {
        id: audId,
        companyId,
        createdBy: user.uid,
        action: 'CREATE_COMPANY',
        entityType: 'Company',
        entityId: companyId,
        summary: `Created company "${meta.name}" with standard Chart of Accounts`,
        userEmail: user.email || '',
        userName: user.displayName || 'Admin',
        timestampIso: new Date().toISOString(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      await batch2.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `companies/${companyId}/seed_config`);
    }
  }

  if (existingGroupsSnap.empty || existingVtSnap.empty) {
    try {
      await updateDoc(companyRef, {
        seeded: true,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      console.warn('Unable to update company seeded sentinel flag:', err);
    }
  }
}

export async function updateCompanyRecord(
  companyId: string,
  updates: Partial<Company>
): Promise<void> {
  const ref = doc(db, 'companies', companyId);
  try {
    const clean = stripUndefined({ ...updates });
    delete clean.id;
    delete clean.ownerId;
    delete clean.createdAt;
    await updateDoc(ref, {
      ...clean,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `companies/${companyId}`);
  }
}

export async function deleteCompanyRecord(companyId: string): Promise<void> {
  const ref = doc(db, 'companies', companyId);
  try {
    await deleteDoc(ref);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `companies/${companyId}`);
  }
}

async function fetchSub<T>(companyId: string, subCol: string, maxRows = 500): Promise<T[]> {
  const path = `companies/${companyId}/${subCol}`;
  try {
    const q = query(collection(db, path), limit(maxRows));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as DocumentData) }) as T);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function loadCompanyDataset(companyId: string): Promise<CompanyDataset> {
  const [
    groups,
    ledgers,
    voucherTypes,
    vouchers,
    stockGroups,
    stockCategories,
    units,
    godowns,
    stockItems,
    costCategories,
    costCentres,
    currencies,
    priceLists,
    employees,
    payHeads,
    payrollCategories,
    attendanceTypes,
    payrollRecords,
    tdsSections,
    bankReconciliations,
    budgets,
    auditLogs,
    backups,
    members,
  ] = await Promise.all([
    fetchSub<AccountGroup>(companyId, 'groups', 200),
    fetchSub<Ledger>(companyId, 'ledgers', 500),
    fetchSub<VoucherTypeConfig>(companyId, 'voucherTypes', 50),
    fetchSub<Voucher>(companyId, 'vouchers', 1000),
    fetchSub<StockGroup>(companyId, 'stockGroups', 200),
    fetchSub<StockCategory>(companyId, 'stockCategories', 200),
    fetchSub<UnitOfMeasure>(companyId, 'units', 100),
    fetchSub<Godown>(companyId, 'godowns', 100),
    fetchSub<StockItem>(companyId, 'stockItems', 500),
    fetchSub<CostCategory>(companyId, 'costCategories', 100),
    fetchSub<CostCentre>(companyId, 'costCentres', 200),
    fetchSub<CurrencyMaster>(companyId, 'currencies', 50),
    fetchSub<PriceList>(companyId, 'priceLists', 200),
    fetchSub<Employee>(companyId, 'employees', 300),
    fetchSub<PayHead>(companyId, 'payHeads', 100),
    fetchSub<PayrollCategory>(companyId, 'payrollCategories', 100),
    fetchSub<AttendanceType>(companyId, 'attendanceTypes', 50),
    fetchSub<PayrollRecord>(companyId, 'payrollRecords', 500),
    fetchSub<TdsSection>(companyId, 'tdsSections', 100),
    fetchSub<BankReconciliationEntry>(companyId, 'bankReconciliations', 500),
    fetchSub<BudgetMaster>(companyId, 'budgets', 200),
    fetchSub<AuditLog>(companyId, 'auditLogs', 200),
    fetchSub<BackupMeta>(companyId, 'backups', 50),
    fetchSub<CompanyMember>(companyId, 'members', 50),
  ]);

  return {
    groups: groups.sort((a, b) => a.name.localeCompare(b.name)),
    ledgers: ledgers.sort((a, b) => a.name.localeCompare(b.name)),
    voucherTypes: voucherTypes.sort((a, b) => a.name.localeCompare(b.name)),
    vouchers: vouchers.sort((a, b) => (a.date === b.date ? a.voucherNo.localeCompare(b.voucherNo) : a.date.localeCompare(b.date))),
    stockGroups: stockGroups.sort((a, b) => a.name.localeCompare(b.name)),
    stockCategories: stockCategories.sort((a, b) => a.name.localeCompare(b.name)),
    units,
    godowns,
    stockItems: stockItems.sort((a, b) => a.name.localeCompare(b.name)),
    costCategories,
    costCentres,
    currencies,
    priceLists,
    employees: employees.sort((a, b) => a.name.localeCompare(b.name)),
    payHeads,
    payrollCategories,
    attendanceTypes,
    payrollRecords: payrollRecords.sort((a, b) => b.date.localeCompare(a.date)),
    tdsSections,
    bankReconciliations,
    budgets,
    auditLogs: auditLogs.sort((a, b) => b.timestampIso.localeCompare(a.timestampIso)),
    backups: backups.sort((a, b) => b.timestampIso.localeCompare(a.timestampIso)),
    members,
  };
}

export async function saveRecord<T extends { id?: string }>(
  companyId: string,
  subCol: string,
  data: T,
  auditSummary?: { action: string; entityType: string; summary: string }
): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('User not authenticated');
  const id = (data.id && data.id.trim()) || makeSafeId(subCol.slice(0, 3));
  const path = `companies/${companyId}/${subCol}/${id}`;
  try {
    const existingSnap = await getDoc(doc(db, path));
    const isUpdate = existingSnap.exists();
    const clean = stripUndefined(data as Record<string, unknown>);
    delete clean.createdAt;
    delete clean.updatedAt;
    delete clean.createdBy;

    const batch = writeBatch(db);
    if (isUpdate) {
      const existingData = existingSnap.data();
      batch.set(doc(db, path), {
        ...existingData,
        ...clean,
        id,
        companyId,
        createdBy: existingData.createdBy || user.uid,
        createdAt: existingData.createdAt,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(doc(db, path), {
        ...clean,
        id,
        companyId,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    if (auditSummary) {
      const audId = makeSafeId('aud');
      batch.set(doc(db, 'companies', companyId, 'auditLogs', audId), {
        id: audId,
        companyId,
        createdBy: user.uid,
        action: auditSummary.action,
        entityType: auditSummary.entityType,
        entityId: id,
        summary: auditSummary.summary.slice(0, 300),
        userEmail: user.email || '',
        userName: user.displayName || 'User',
        timestampIso: new Date().toISOString(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteRecord(
  companyId: string,
  subCol: string,
  recordId: string,
  auditSummary?: { entityType: string; summary: string }
): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('User not authenticated');
  const path = `companies/${companyId}/${subCol}/${recordId}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, path));
    if (auditSummary) {
      const audId = makeSafeId('aud');
      batch.set(doc(db, 'companies', companyId, 'auditLogs', audId), {
        id: audId,
        companyId,
        createdBy: user.uid,
        action: 'DELETE',
        entityType: auditSummary.entityType,
        entityId: recordId,
        summary: auditSummary.summary.slice(0, 300),
        userEmail: user.email || '',
        userName: user.displayName || 'User',
        timestampIso: new Date().toISOString(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function saveRecordsBatch<T extends { id?: string }>(
  companyId: string,
  subCol: string,
  records: { data: T; label?: string }[],
  auditSummary?: { action: string; entityType: string; summary: string }
): Promise<string[]> {
  const user = auth.currentUser;
  if (!user) throw new Error('User not authenticated');
  if (records.length === 0) return [];

  const colPath = `companies/${companyId}/${subCol}`;
  const existingMap = new Map<string, DocumentData>();
  try {
    const snap = await getDocs(query(collection(db, colPath), limit(1000)));
    for (const d of snap.docs) {
      existingMap.set(d.id, d.data());
    }
  } catch {
    // Non-fatal; individual writes will still check or fail rules cleanly
  }

  const savedIds: string[] = [];
  let batch = writeBatch(db);
  let ops = 0;

  try {
    for (const item of records) {
      const id = ((item.data.id && item.data.id.trim()) || makeSafeId(subCol.slice(0, 3))).replace(
        /[^a-zA-Z0-9_-]/g,
        ''
      );
      if (!id) continue;
      savedIds.push(id);
      const clean = stripUndefined(item.data as Record<string, unknown>);
      delete clean.createdAt;
      delete clean.updatedAt;
      delete clean.createdBy;
      const existingData = existingMap.get(id);
      const ref = doc(db, colPath, id);
      if (existingData) {
        batch.set(ref, {
          ...existingData,
          ...clean,
          id,
          companyId,
          createdBy: existingData.createdBy || user.uid,
          createdAt: existingData.createdAt,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(ref, {
          ...clean,
          id,
          companyId,
          createdBy: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      ops++;
      if (ops >= 400) {
        await batch.commit();
        batch = writeBatch(db);
        ops = 0;
      }
    }

    if (auditSummary) {
      const audId = makeSafeId('aud');
      batch.set(doc(db, 'companies', companyId, 'auditLogs', audId), {
        id: audId,
        companyId,
        createdBy: user.uid,
        action: auditSummary.action,
        entityType: auditSummary.entityType,
        entityId: savedIds[0] || companyId,
        summary: auditSummary.summary.slice(0, 300),
        userEmail: user.email || '',
        userName: user.displayName || 'User',
        timestampIso: new Date().toISOString(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      ops++;
    }

    if (ops > 0) await batch.commit();
    return savedIds;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, colPath);
  }
}

/**
 * Atomic double-entry voucher save using Firestore transaction.
 * Rejects unbalanced vouchers before persisting.
 */
export async function saveVoucherAtomic(
  companyId: string,
  voucher: Omit<Voucher, 'id' | 'companyId' | 'createdBy' | 'createdAt' | 'updatedAt'> & { id?: string },
  autoNumberConfig?: { voucherTypeId: string; prefix: string; minNextNumber?: number }
): Promise<Voucher> {
  const user = auth.currentUser;
  if (!user) throw new Error('User not authenticated');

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

  const voucherId = voucher.id || makeSafeId('vch');
  const vchRef = doc(db, 'companies', companyId, 'vouchers', voucherId);
  const audId = makeSafeId('aud');
  const audRef = doc(db, 'companies', companyId, 'auditLogs', audId);

  const manualNo = (voucher.voucherNo || '').trim();
  if (manualNo) {
    const dupSnap = await getDocs(
      query(collection(db, 'companies', companyId, 'vouchers'), where('voucherNo', '==', manualNo), limit(10))
    );
    const hasDup = dupSnap.docs.some(
      (d) => d.id !== voucherId && d.data()?.voucherType === voucher.voucherType
    );
    if (hasDup) {
      throw new Error(`Voucher number "${manualNo}" already exists for ${voucher.voucherType}. Enter a unique number.`);
    }
  }

  try {
    let finalVoucherNo = manualNo;
    let finalRevision = 1;
    await runTransaction(db, async (tx) => {
      const existingSnap = await tx.get(vchRef);
      const isEdit = existingSnap.exists();
      let vtSnap = null;
      const vtRef = autoNumberConfig
        ? doc(db, 'companies', companyId, 'voucherTypes', autoNumberConfig.voucherTypeId)
        : null;

      if (!isEdit && vtRef && !finalVoucherNo.trim()) {
        vtSnap = await tx.get(vtRef);
        const storedNext = vtSnap.exists() ? Number(vtSnap.data().nextNumber || 1) : 1;
        const nextNum = Math.max(storedNext, Number(autoNumberConfig!.minNextNumber || 1));
        finalVoucherNo = `${autoNumberConfig!.prefix}${String(nextNum).padStart(4, '0')}`;
        if (vtSnap.exists()) {
          tx.update(vtRef, { nextNumber: nextNum + 1, updatedAt: serverTimestamp() });
        }
      }

      if (!finalVoucherNo.trim()) {
        finalVoucherNo = `${voucher.voucherType.slice(0, 3).toUpperCase()}-${String(Date.now()).slice(-4)}`;
      }

      finalRevision = isEdit ? Number(existingSnap.data().revision || 1) + 1 : 1;

      const clean = stripUndefined({
        ...voucher,
        id: voucherId,
        companyId,
        voucherNo: finalVoucherNo,
        totalDebitPaise: drSum,
        totalCreditPaise: crSum,
        revision: finalRevision,
        entries: voucher.entries.slice(0, 50),
        inventoryLines: voucher.inventoryLines?.slice(0, 50),
        createdBy: isEdit ? existingSnap.data().createdBy || user.uid : user.uid,
        createdAt: isEdit ? existingSnap.data().createdAt : serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.set(vchRef, clean);

      tx.set(audRef, {
        id: audId,
        companyId,
        createdBy: user.uid,
        action: isEdit ? 'ALTER_VOUCHER' : 'CREATE_VOUCHER',
        entityType: voucher.voucherType,
        entityId: voucherId,
        summary: `${isEdit ? 'Altered' : 'Created'} ${voucher.voucherType} #${finalVoucherNo} (${voucher.date}) Dr/Cr ${(drSum / 100).toFixed(2)}`,
        userEmail: user.email || '',
        userName: user.displayName || 'User',
        timestampIso: new Date().toISOString(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });

    return {
      ...voucher,
      id: voucherId,
      companyId,
      voucherNo: finalVoucherNo,
      totalDebitPaise: drSum,
      totalCreditPaise: crSum,
      revision: finalRevision,
      createdBy: user.uid,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `companies/${companyId}/vouchers/${voucherId}`);
  }
}

export async function saveCompanyMember(
  companyId: string,
  member: Omit<CompanyMember, 'createdAt' | 'updatedAt'>
): Promise<void> {
  const path = `companies/${companyId}/members/${member.uid}`;
  try {
    const snap = await getDoc(doc(db, path));
    const isEdit = snap.exists();
    await setDoc(doc(db, path), {
      ...member,
      createdAt: isEdit ? snap.data().createdAt : serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteCompanyMember(companyId: string, memberUid: string): Promise<void> {
  const path = `companies/${companyId}/members/${memberUid}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function restoreCompanyBackup(
  companyId: string,
  payload: Record<string, Record<string, unknown>[]>
): Promise<{ restoredCount: number }> {
  const user = auth.currentUser;
  if (!user) throw new Error('User not authenticated');
  const allowedCollections = [
    'groups', 'ledgers', 'voucherTypes', 'vouchers',
    'stockGroups', 'stockCategories', 'units', 'godowns', 'stockItems',
    'costCategories', 'costCentres', 'currencies', 'priceLists',
    'employees', 'payHeads', 'payrollCategories', 'attendanceTypes',
    'payrollRecords', 'tdsSections', 'bankReconciliations', 'budgets',
  ];

  let restoredCount = 0;
  try {
    let batch = writeBatch(db);
    let ops = 0;

    for (const colName of allowedCollections) {
      const rows = payload[colName];
      if (!Array.isArray(rows) || rows.length === 0) continue;

      const existingMap = new Map<string, DocumentData>();
      try {
        const snap = await getDocs(query(collection(db, 'companies', companyId, colName), limit(1000)));
        for (const d of snap.docs) {
          existingMap.set(d.id, d.data());
        }
      } catch {
        // Proceed cleanly
      }

      for (const row of rows) {
        if (!row || typeof row !== 'object') continue;
        const rawId = String(row.id || makeSafeId(colName.slice(0, 3))).replace(/[^a-zA-Z0-9_-]/g, '');
        const id = rawId.slice(0, 128);
        if (!id || !/^[a-zA-Z0-9_-]{1,128}$/.test(id)) continue;

        const clean = stripUndefined(row);
        delete clean.createdAt;
        delete clean.updatedAt;
        delete clean.createdBy;
        delete clean.id;
        delete clean.companyId;

        // Enforce rules limit (<= 60 top-level keys including 5 required base keys)
        const extraKeys = Object.keys(clean);
        if (extraKeys.length > 55) {
          for (const k of extraKeys.slice(55)) {
            delete clean[k];
          }
        }

        const existingData = existingMap.get(id);
        const ref = doc(db, 'companies', companyId, colName, id);
        if (existingData && existingData.createdAt) {
          batch.set(ref, {
            ...clean,
            id,
            companyId,
            createdBy: existingData.createdBy || user.uid,
            createdAt: existingData.createdAt,
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.set(ref, {
            ...clean,
            id,
            companyId,
            createdBy: user.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        ops++;
        restoredCount++;
        if (ops >= 400) {
          await batch.commit();
          batch = writeBatch(db);
          ops = 0;
        }
      }
    }
    if (ops > 0) await batch.commit();

    await saveRecord(companyId, 'auditLogs', {
      id: makeSafeId('aud'),
      companyId,
      createdBy: user.uid,
      action: 'RESTORE_BACKUP',
      entityType: 'Company',
      entityId: companyId,
      summary: `Restored ${restoredCount} records from backup file`,
      userEmail: user.email || '',
      userName: user.displayName || 'Admin',
      timestampIso: new Date().toISOString(),
    });

    return { restoredCount };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `companies/${companyId}/restore`);
  }
}

export function getNextVoucherPreview(
  voucherType: VoucherKind,
  voucherTypes: VoucherTypeConfig[],
  existingVouchers: Voucher[]
): { prefix: string; nextNo: string; nextNumber: number; configId?: string; isManual: boolean } {
  const cfg = voucherTypes.find((v) => v.baseType === voucherType || v.name === voucherType);
  const meta = VOUCHER_TYPES_META.find((m) => m.kind === voucherType);
  const prefix = cfg?.prefix ?? meta?.prefix ?? `${voucherType.slice(0, 3).toUpperCase()}-`;
  const isManual = cfg?.numberingMethod === 'manual';
  const sameType = existingVouchers.filter((v) => v.voucherType === voucherType);
  let maxSuffix = 0;
  for (const v of sameType) {
    const no = (v.voucherNo || '').trim();
    if (prefix && no.startsWith(prefix)) {
      const rest = no.slice(prefix.length);
      if (/^\d+$/.test(rest)) {
        const parsed = parseInt(rest, 10);
        if (parsed > maxSuffix) maxSuffix = parsed;
      }
    }
  }
  const num = Math.max(cfg?.nextNumber ?? 1, sameType.length + 1, maxSuffix + 1);
  return {
    prefix,
    nextNo: isManual ? '' : `${prefix}${String(num).padStart(4, '0')}`,
    nextNumber: num,
    configId: cfg?.id,
    isManual,
  };
}
