/// <reference types="node" />
import fs from 'node:fs';
import path from 'node:path';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore, type Firestore, type WriteBatch } from 'firebase-admin/firestore';
import type { Company, CompanyDataset } from './src/types/accounting.ts';

export type LicenseStatus = 'pending' | 'active' | 'suspended';

export interface CustomerLicenseRecord {
  id: string;
  activationKey: string;
  customerName: string;
  contactEmail?: string;
  contactPhone?: string;
  planName: string;
  maxCompanies: number;
  allowCustomDates: boolean;
  status: LicenseStatus;
  expiresAt: string;
  userId?: string;
  userIdLower?: string;
  passwordHash?: string;
  passwordSalt?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
  activatedAt?: string;
  lastLoginAt?: string;
}

export interface AdminConfigRecord {
  email: string;
  passwordHash?: string;
  passwordSalt?: string;
  claimedAt?: string;
}

export interface CustomerWorkspaceStore {
  companies: Company[];
  datasets: Record<string, CompanyDataset>;
}

export interface ServerDb {
  adminConfig: AdminConfigRecord;
  licenses: CustomerLicenseRecord[];
  workspaces: Record<string, CustomerWorkspaceStore>;
}

interface FirebaseAppletConfig {
  projectId?: string;
  firestoreDatabaseId?: string;
}

const META_COL = 'server_meta';
const LICENSES_COL = 'server_licenses';

const SUBCOL_KEYS: (keyof CompanyDataset)[] = [
  'groups',
  'ledgers',
  'voucherTypes',
  'vouchers',
  'stockGroups',
  'stockCategories',
  'units',
  'godowns',
  'stockItems',
  'costCategories',
  'costCentres',
  'currencies',
  'priceLists',
  'employees',
  'payHeads',
  'payrollCategories',
  'attendanceTypes',
  'payrollRecords',
  'tdsSections',
  'bankReconciliations',
  'budgets',
  'auditLogs',
  'backups',
  'members',
];

export type FirestoreSyncStatus =
  | 'unknown'
  | 'connected'
  | 'permission_denied'
  | 'disabled'
  | 'error';

let cachedFirestore: Firestore | null | undefined;
let firestoreDisabledReason: string | null = null;
let warnedPermission = false;
let lastSyncStatus: FirestoreSyncStatus = 'unknown';
let lastProjectId = '';

function readFirebaseConfig(): FirebaseAppletConfig | null {
  try {
    const customPath = path.resolve(process.cwd(), 'firebase-custom-config.json');
    if (fs.existsSync(customPath)) {
      const raw = fs.readFileSync(customPath, 'utf8');
      return JSON.parse(raw) as FirebaseAppletConfig;
    }
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (!fs.existsSync(cfgPath)) return null;
    const raw = fs.readFileSync(cfgPath, 'utf8');
    return JSON.parse(raw) as FirebaseAppletConfig;
  } catch {
    return null;
  }
}

export function getAdminFirestore(): Firestore | null {
  if (cachedFirestore !== undefined) return cachedFirestore;
  const cfg = readFirebaseConfig();
  const projectId = (cfg?.projectId || '').trim();
  const databaseId = (cfg?.firestoreDatabaseId || '').trim();
  lastProjectId = projectId;

  if (
    !projectId ||
    projectId === 'remixed-project-id' ||
    databaseId === 'remixed-firestore-database-id'
  ) {
    firestoreDisabledReason = 'Firebase configuration missing or placeholder.';
    lastSyncStatus = 'disabled';
    cachedFirestore = null;
    return null;
  }

  try {
    const app = getApps().length ? getApp() : initializeApp({ projectId });
    cachedFirestore =
      databaseId && databaseId !== '(default)'
        ? getFirestore(app, databaseId)
        : getFirestore(app);
    return cachedFirestore;
  } catch (err) {
    firestoreDisabledReason = err instanceof Error ? err.message : String(err);
    lastSyncStatus = 'error';
    cachedFirestore = null;
    return null;
  }
}

export function getFirestoreSyncInfo(): { status: FirestoreSyncStatus; projectId: string } {
  return { status: lastSyncStatus, projectId: lastProjectId };
}

export function isPermissionError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; message?: unknown };
  const code = e.code;
  const msg = typeof e.message === 'string' ? e.message.toLowerCase() : '';
  return code === 7 || code === 'permission-denied' || msg.includes('permission_denied') || msg.includes('permission denied');
}

function logFirestoreWarning(context: string, err: unknown): void {
  if (isPermissionError(err)) {
    lastSyncStatus = 'permission_denied';
    if (!warnedPermission) {
      warnedPermission = true;
      console.warn(
        `[Firestore Admin] Permission denied during ${context}. Grant roles/datastore.user to the runtime service account to persist Licensed Accounts & Super Admin config in Firestore.`
      );
    }
    return;
  }
  lastSyncStatus = 'error';
  const msg = err instanceof Error ? err.message : String(err);
  console.warn(`[Firestore Admin] ${context} failed: ${msg}`);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function cleanFirestoreValue<T>(value: T): T {
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => cleanFirestoreValue(item)) as unknown as T;
  }
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) {
        out[k] = cleanFirestoreValue(v);
      }
    }
    return out as T;
  }
  return value;
}

async function commitOperationsInChunks(
  fsDb: Firestore,
  ops: ((batch: WriteBatch) => void)[]
): Promise<void> {
  const CHUNK_SIZE = 400;
  for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
    const batch = fsDb.batch();
    const slice = ops.slice(i, i + CHUNK_SIZE);
    for (const apply of slice) {
      apply(batch);
    }
    await batch.commit();
  }
}

export function makeEmptyDataset(): CompanyDataset {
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

export async function loadFullDbFromFirestore(defaultEmail: string): Promise<{
  db: ServerDb;
  hasRemoteData: boolean;
} | null> {
  const fsDb = getAdminFirestore();
  if (!fsDb) {
    if (firestoreDisabledReason) {
      console.warn(`[Firestore Admin] Disabled: ${firestoreDisabledReason}`);
    }
    return null;
  }

  try {
    const [adminSnap, licensesSnap] = await Promise.all([
      fsDb.collection(META_COL).doc('adminConfig').get(),
      fsDb.collection(LICENSES_COL).get(),
    ]);

    const adminData = adminSnap.exists ? (adminSnap.data() as Partial<AdminConfigRecord>) : null;
    const adminConfig: AdminConfigRecord = {
      email: (adminData?.email || defaultEmail).trim().toLowerCase(),
      passwordHash: adminData?.passwordHash,
      passwordSalt: adminData?.passwordSalt,
      claimedAt: adminData?.claimedAt,
    };

    const licenses: CustomerLicenseRecord[] = [];
    const workspaces: Record<string, CustomerWorkspaceStore> = {};

    await Promise.all(
      licensesSnap.docs.map(async (licDoc) => {
        const lic = licDoc.data() as CustomerLicenseRecord;
        licenses.push({ ...lic, id: lic.id || licDoc.id });

        const companiesSnap = await licDoc.ref.collection('companies').get();
        const companies: Company[] = [];
        const datasets: Record<string, CompanyDataset> = {};

        await Promise.all(
          companiesSnap.docs.map(async (compDoc) => {
            const comp = compDoc.data() as Company;
            const companyId = comp.id || compDoc.id;
            companies.push({ ...comp, id: companyId });

            const ds = makeEmptyDataset();
            await Promise.all(
              SUBCOL_KEYS.map(async (subCol) => {
                const subSnap = await compDoc.ref.collection(subCol).get();
                (ds as unknown as Record<string, unknown[]>)[subCol] = subSnap.docs.map((d) =>
                  d.data()
                );
              })
            );
            datasets[companyId] = ds;
          })
        );

        workspaces[licDoc.id] = { companies, datasets };
      })
    );

    const hasRemoteData = Boolean(
      (adminSnap.exists && (adminData?.passwordHash || adminData?.claimedAt)) ||
        licenses.length > 0
    );

    lastSyncStatus = 'connected';
    warnedPermission = false;
    return {
      db: { adminConfig, licenses, workspaces },
      hasRemoteData,
    };
  } catch (err) {
    logFirestoreWarning('initial load', err);
    return null;
  }
}

export async function pushFullDbToFirestore(serverDb: ServerDb): Promise<boolean> {
  const fsDb = getAdminFirestore();
  if (!fsDb) return false;

  try {
    const ops: ((batch: WriteBatch) => void)[] = [];

    ops.push((batch) => {
      batch.set(
        fsDb.collection(META_COL).doc('adminConfig'),
        cleanFirestoreValue(serverDb.adminConfig)
      );
    });

    for (const lic of serverDb.licenses) {
      const licRef = fsDb.collection(LICENSES_COL).doc(lic.id);
      ops.push((batch) => {
        batch.set(licRef, cleanFirestoreValue(lic));
      });

      const ws = serverDb.workspaces[lic.id];
      if (!ws) continue;

      for (const comp of ws.companies) {
        const compRef = licRef.collection('companies').doc(comp.id);
        ops.push((batch) => {
          batch.set(compRef, cleanFirestoreValue(comp));
        });

        const ds = ws.datasets[comp.id];
        if (!ds) continue;

        for (const subCol of SUBCOL_KEYS) {
          const rows = (ds[subCol] as unknown as Record<string, unknown>[]) || [];
          const idField = subCol === 'members' ? 'uid' : 'id';
          for (const row of rows) {
            const docId = String(row[idField] || '');
            if (!docId) continue;
            const docRef = compRef.collection(subCol).doc(docId);
            ops.push((batch) => {
              batch.set(docRef, cleanFirestoreValue(row));
            });
          }
        }
      }
    }

    await commitOperationsInChunks(fsDb, ops);
    warnedPermission = false;
    return true;
  } catch (err) {
    logFirestoreWarning('full sync', err);
    return false;
  }
}

export async function saveAdminConfigRemote(config: AdminConfigRecord): Promise<boolean> {
  const fsDb = getAdminFirestore();
  if (!fsDb) return false;
  try {
    await fsDb.collection(META_COL).doc('adminConfig').set(cleanFirestoreValue(config));
    return true;
  } catch (err) {
    logFirestoreWarning('save adminConfig', err);
    return false;
  }
}

export async function saveLicenseRemote(license: CustomerLicenseRecord): Promise<boolean> {
  const fsDb = getAdminFirestore();
  if (!fsDb) return false;
  try {
    await fsDb.collection(LICENSES_COL).doc(license.id).set(cleanFirestoreValue(license));
    return true;
  } catch (err) {
    logFirestoreWarning(`save license ${license.id}`, err);
    return false;
  }
}

export async function deleteLicenseRemote(licenseId: string): Promise<boolean> {
  const fsDb = getAdminFirestore();
  if (!fsDb) return false;
  try {
    await fsDb.recursiveDelete(fsDb.collection(LICENSES_COL).doc(licenseId));
    return true;
  } catch (err) {
    logFirestoreWarning(`delete license ${licenseId}`, err);
    return false;
  }
}

export async function saveCompanyRemote(
  licenseId: string,
  company: Company,
  seededDataset?: CompanyDataset
): Promise<boolean> {
  const fsDb = getAdminFirestore();
  if (!fsDb) return false;
  try {
    const compRef = fsDb
      .collection(LICENSES_COL)
      .doc(licenseId)
      .collection('companies')
      .doc(company.id);

    const ops: ((batch: WriteBatch) => void)[] = [
      (batch) => {
        batch.set(compRef, cleanFirestoreValue(company));
      },
    ];

    if (seededDataset) {
      for (const subCol of SUBCOL_KEYS) {
        const rows = (seededDataset[subCol] as unknown as Record<string, unknown>[]) || [];
        const idField = subCol === 'members' ? 'uid' : 'id';
        for (const row of rows) {
          const docId = String(row[idField] || '');
          if (!docId) continue;
          const docRef = compRef.collection(subCol).doc(docId);
          ops.push((batch) => {
            batch.set(docRef, cleanFirestoreValue(row));
          });
        }
      }
    }

    await commitOperationsInChunks(fsDb, ops);
    return true;
  } catch (err) {
    logFirestoreWarning(`save company ${company.id}`, err);
    return false;
  }
}

export async function deleteCompanyRemote(licenseId: string, companyId: string): Promise<boolean> {
  const fsDb = getAdminFirestore();
  if (!fsDb) return false;
  try {
    const compRef = fsDb
      .collection(LICENSES_COL)
      .doc(licenseId)
      .collection('companies')
      .doc(companyId);
    await fsDb.recursiveDelete(compRef);
    return true;
  } catch (err) {
    logFirestoreWarning(`delete company ${companyId}`, err);
    return false;
  }
}

export async function saveDatasetRecordsRemote(
  licenseId: string,
  companyId: string,
  writes: { subCol: string; docId: string; data: Record<string, unknown> }[],
  deletes: { subCol: string; docId: string }[] = []
): Promise<boolean> {
  const fsDb = getAdminFirestore();
  if (!fsDb) return false;
  try {
    const compRef = fsDb
      .collection(LICENSES_COL)
      .doc(licenseId)
      .collection('companies')
      .doc(companyId);

    const ops: ((batch: WriteBatch) => void)[] = [];
    for (const item of writes) {
      const ref = compRef.collection(item.subCol).doc(item.docId);
      ops.push((batch) => {
        batch.set(ref, cleanFirestoreValue(item.data));
      });
    }
    for (const del of deletes) {
      const ref = compRef.collection(del.subCol).doc(del.docId);
      ops.push((batch) => {
        batch.delete(ref);
      });
    }

    if (ops.length > 0) {
      await commitOperationsInChunks(fsDb, ops);
    }
    return true;
  } catch (err) {
    logFirestoreWarning(`sync records for company ${companyId}`, err);
    return false;
  }
}

export async function loadOrCreateSessionSecretRemote(fallbackSecret: string): Promise<string> {
  const fsDb = getAdminFirestore();
  if (!fsDb) return fallbackSecret;
  try {
    const ref = fsDb.collection(META_COL).doc('sessionConfig');
    const snap = await ref.get();
    const existing = snap.exists ? (snap.data()?.secret as string | undefined) : undefined;
    if (existing && typeof existing === 'string' && existing.length >= 32) {
      return existing;
    }
    await ref.set({ secret: fallbackSecret, updatedAt: new Date().toISOString() });
    return fallbackSecret;
  } catch {
    return fallbackSecret;
  }
}
