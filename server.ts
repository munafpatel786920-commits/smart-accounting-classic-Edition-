/// <reference types="node" />
import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { getApp, getApps, initializeApp as initializeAdminApp, type App as AdminApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { createServer as createViteServer } from 'vite';
import type {
  Company,
  CompanyDataset,
  Voucher,
  VoucherTypeConfig,
} from './src/types/accounting.ts';
import {
  DEFAULT_GST_RATES,
  DEFAULT_TDS_SECTIONS,
  STANDARD_GROUPS,
  VOUCHER_TYPES_META,
} from './src/utils/constants.ts';
import { makeSafeId, todayIso } from './src/utils/money.ts';
import {
  deleteCompanyRemote,
  deleteLicenseRemote,
  getFirestoreSyncInfo,
  loadFullDbFromFirestore,
  loadOrCreateSessionSecretRemote,
  makeEmptyDataset,
  pushFullDbToFirestore,
  saveAdminConfigRemote,
  saveCompanyRemote,
  saveDatasetRecordsRemote,
  saveLicenseRemote,
  type AdminConfigRecord,
  type CustomerLicenseRecord,
  type CustomerWorkspaceStore,
  type ServerDb,
} from './serverFirestore.ts';

interface SessionPayload {
  sub: string;
  role: 'super_admin' | 'customer';
  email?: string;
  exp: number;
}

interface AuthedRequest extends Request {
  session?: SessionPayload;
  license?: CustomerLicenseRecord;
}

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.resolve(DATA_DIR, 'smart-accounting-db.json');
const DEFAULT_SUPER_ADMIN_EMAIL = (process.env.SUPER_ADMIN_EMAIL || 'patelmunaf90@gmail.com')
  .trim()
  .toLowerCase();
let SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

interface OfflineSigningContext {
  privateKey: crypto.KeyObject;
  publicKeyPem: string;
  ephemeral: boolean;
}

let offlineSigningCtx: OfflineSigningContext | null = null;
let cachedAdminApp: AdminApp | null = null;

function getFirebaseProjectId(): string {
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { projectId?: string };
      if (parsed.projectId && parsed.projectId !== 'remixed-project-id') {
        return parsed.projectId;
      }
    }
  } catch {
    // ignore config read errors
  }
  return '';
}

function getFirebaseAdminAuthApp(): AdminApp | null {
  if (cachedAdminApp) return cachedAdminApp;
  const projectId = getFirebaseProjectId();
  if (!projectId) return null;
  try {
    cachedAdminApp = getApps().length ? getApp() : initializeAdminApp({ projectId });
    return cachedAdminApp;
  } catch {
    return null;
  }
}

function normalizePemEnv(raw: string): string {
  return raw.trim().replace(/^["']|["']$/g, '').replace(/\\n/g, '\n');
}

function getOfflineSigningContext(): OfflineSigningContext {
  if (offlineSigningCtx) return offlineSigningCtx;
  const envPriv = normalizePemEnv(process.env.OFFLINE_LICENSE_PRIVATE_KEY || '');
  if (envPriv) {
    const privateKey = crypto.createPrivateKey({ key: envPriv, format: 'pem' });
    const derivedPub = crypto.createPublicKey(privateKey);
    const publicKeyPem = derivedPub.export({ type: 'spki', format: 'pem' }).toString();
    offlineSigningCtx = { privateKey, publicKeyPem, ephemeral: false };
    return offlineSigningCtx;
  }
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  offlineSigningCtx = { privateKey, publicKeyPem, ephemeral: true };
  return offlineSigningCtx;
}

function signOfflineLicensePayload(payload: {
  v: 1;
  lid: string;
  k: string;
  n: string;
  p: string;
  mc: number;
  cd: boolean;
  exp: string;
  iat: string;
}): { offlineKey: string; publicKeyPem: string; ephemeral: boolean } {
  const ctx = getOfflineSigningContext();
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.sign('sha256', Buffer.from(payloadB64, 'utf8'), {
    key: ctx.privateKey,
    dsaEncoding: 'ieee-p1363',
  });
  const sigB64 = sig.toString('base64url');
  return {
    offlineKey: `SAO1.${payloadB64}.${sigB64}`,
    publicKeyPem: ctx.publicKeyPem,
    ephemeral: ctx.ephemeral,
  };
}

interface OfflineKeyRegistryEntry {
  shortKey: string;
  licenseId: string;
  customerName: string;
  planName: string;
  maxCompanies: number;
  allowCustomDates: boolean;
  expiresAt: string;
  offlineKey: string;
  publicKeyPem: string;
  ephemeral: boolean;
  updatedAt: string;
}

const OFFLINE_KEYS_FILE = path.resolve(DATA_DIR, 'offline-keys.json');
let offlineKeysCache: Record<string, OfflineKeyRegistryEntry> | null = null;
const shortKeyRateMap = new Map<string, { count: number; resetAt: number }>();

function loadOfflineKeysRegistry(): Record<string, OfflineKeyRegistryEntry> {
  if (offlineKeysCache) return offlineKeysCache;
  ensureDbDir();
  if (!fs.existsSync(OFFLINE_KEYS_FILE)) {
    offlineKeysCache = {};
    return offlineKeysCache;
  }
  try {
    const raw = fs.readFileSync(OFFLINE_KEYS_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, OfflineKeyRegistryEntry>;
    offlineKeysCache = parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    offlineKeysCache = {};
  }
  return offlineKeysCache;
}

function saveOfflineKeyRegistryEntry(entry: OfflineKeyRegistryEntry): void {
  const registry = loadOfflineKeysRegistry();
  registry[entry.shortKey] = entry;
  ensureDbDir();
  const tmpFile = path.resolve(DATA_DIR, `offline-keys.${process.pid}.tmp`);
  fs.writeFileSync(tmpFile, JSON.stringify(registry, null, 2), 'utf8');
  fs.renameSync(tmpFile, OFFLINE_KEYS_FILE);
}

function checkShortKeyRateLimit(ip: string): boolean {
  const now = Date.now();
  const windowMs = 60_000;
  const maxAttempts = 20;
  const cur = shortKeyRateMap.get(ip);
  if (!cur || cur.resetAt <= now) {
    shortKeyRateMap.set(ip, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (cur.count >= maxAttempts) return false;
  cur.count += 1;
  return true;
}

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const USER_ID_RE = /^[a-zA-Z0-9_.\-@]{3,64}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const ALLOWED_SUBCOLS = new Set([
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
]);

let cachedDb: ServerDb | null = null;
let remoteHydrated = false;
let needsFullPush = false;
let lastHydrateAttemptAt = 0;
let hydrateInFlight: Promise<void> | null = null;
let writeChain: Promise<void> = Promise.resolve();

function ensureDbDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function readLocalDbFile(): ServerDb {
  ensureDbDir();
  if (!fs.existsSync(DB_FILE)) {
    return {
      adminConfig: { email: DEFAULT_SUPER_ADMIN_EMAIL },
      licenses: [],
      workspaces: {},
    };
  }
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<ServerDb>;
    return {
      adminConfig: {
        email: parsed.adminConfig?.email || DEFAULT_SUPER_ADMIN_EMAIL,
        passwordHash: parsed.adminConfig?.passwordHash,
        passwordSalt: parsed.adminConfig?.passwordSalt,
        claimedAt: parsed.adminConfig?.claimedAt,
      },
      licenses: Array.isArray(parsed.licenses) ? parsed.licenses : [],
      workspaces: parsed.workspaces && typeof parsed.workspaces === 'object' ? parsed.workspaces : {},
    };
  } catch {
    return {
      adminConfig: { email: DEFAULT_SUPER_ADMIN_EMAIL },
      licenses: [],
      workspaces: {},
    };
  }
}

function writeLocalDbFile(db: ServerDb): void {
  ensureDbDir();
  const tmpFile = path.resolve(DATA_DIR, `smart-accounting-db.${process.pid}.tmp`);
  fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmpFile, DB_FILE);
}

function hasAnyStoredAccountData(db: ServerDb): boolean {
  return Boolean(db.adminConfig.passwordHash || db.adminConfig.claimedAt || db.licenses.length > 0);
}

async function initOrHydrateStore(): Promise<void> {
  if (hydrateInFlight) return hydrateInFlight;
  hydrateInFlight = (async () => {
    lastHydrateAttemptAt = Date.now();
    if (!cachedDb) {
      cachedDb = readLocalDbFile();
    }

    if (!process.env.SESSION_SECRET) {
      SESSION_SECRET = await loadOrCreateSessionSecretRemote(SESSION_SECRET);
    }

    const remoteResult = await loadFullDbFromFirestore(DEFAULT_SUPER_ADMIN_EMAIL);
    if (!remoteResult) {
      if (hasAnyStoredAccountData(cachedDb)) {
        needsFullPush = true;
      }
      return;
    }

    const { db: remoteDb, hasRemoteData } = remoteResult;
    if (needsFullPush && hasAnyStoredAccountData(cachedDb)) {
      const pushed = await pushFullDbToFirestore(cachedDb);
      if (pushed) {
        needsFullPush = false;
        remoteHydrated = true;
      }
      return;
    }

    if (hasRemoteData) {
      cachedDb = remoteDb;
      writeLocalDbFile(cachedDb);
      remoteHydrated = true;
      needsFullPush = false;
      return;
    }

    if (hasAnyStoredAccountData(cachedDb)) {
      const migrated = await pushFullDbToFirestore(cachedDb);
      if (migrated) {
        remoteHydrated = true;
        needsFullPush = false;
      } else {
        needsFullPush = true;
      }
      return;
    }

    remoteHydrated = true;
    needsFullPush = false;
  })().finally(() => {
    hydrateInFlight = null;
  });
  return hydrateInFlight;
}

function enqueueRemoteSync(task: () => Promise<boolean>, snapshotDb: ServerDb): Promise<void> {
  const run = async () => {
    if (needsFullPush) {
      const pushed = await pushFullDbToFirestore(snapshotDb);
      if (pushed) {
        needsFullPush = false;
        remoteHydrated = true;
        return;
      }
    }
    const ok = await task();
    if (!ok) {
      needsFullPush = true;
    } else {
      remoteHydrated = true;
    }
  };
  writeChain = writeChain.then(run, run);
  return writeChain;
}

function readDb(): ServerDb {
  if (!cachedDb) {
    cachedDb = readLocalDbFile();
  }
  return cachedDb;
}

function writeDb(db: ServerDb): void {
  cachedDb = db;
  writeLocalDbFile(db);
}

function hashPassword(password: string): { salt: string; hash: string } {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}

function verifyScryptPassword(password: string, salt: string, expectedHexHash: string): boolean {
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHexHash, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function verifyEnvSecret(input: string, envSecret: string): boolean {
  const a = crypto.createHash('sha256').update(input).digest();
  const b = crypto.createHash('sha256').update(envSecret).digest();
  return crypto.timingSafeEqual(a, b);
}

function createSignedToken(payload: Omit<SessionPayload, 'exp'>): string {
  const fullPayload: SessionPayload = {
    ...payload,
    exp: Date.now() + SESSION_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifySignedToken(token: string): SessionPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [encoded, sig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', SESSION_SECRET)
      .update(encoded)
      .digest('base64url');
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!parsed || typeof parsed.sub !== 'string' || typeof parsed.exp !== 'number') return null;
    if (parsed.exp <= Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  return token || null;
}

function generateActivationKey(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const group = (len: number) => {
    const bytes = crypto.randomBytes(len);
    let out = '';
    for (let i = 0; i < len; i++) {
      out += alphabet[bytes[i] % alphabet.length];
    }
    return out;
  };
  return `SA-${group(4)}-${group(4)}-${group(4)}`;
}

function isLicenseExpired(lic: CustomerLicenseRecord): boolean {
  if (!lic.expiresAt) return false;
  return lic.expiresAt < todayIso();
}

function sanitizeLicense(lic: CustomerLicenseRecord, companiesCount = 0) {
  return {
    id: lic.id,
    activationKey: lic.activationKey,
    customerName: lic.customerName,
    contactEmail: lic.contactEmail || '',
    contactPhone: lic.contactPhone || '',
    planName: lic.planName,
    maxCompanies: lic.maxCompanies,
    allowCustomDates: lic.allowCustomDates,
    status: lic.status,
    isExpired: isLicenseExpired(lic),
    expiresAt: lic.expiresAt,
    userId: lic.userId || '',
    notes: lic.notes || '',
    companiesCount,
    createdAt: lic.createdAt,
    updatedAt: lic.updatedAt,
    activatedAt: lic.activatedAt || '',
    lastLoginAt: lic.lastLoginAt || '',
  };
}

function buildSeededDataset(
  companyId: string,
  ownerId: string,
  userLabel: string,
  userEmail: string,
  meta: { name: string; address?: string; currencySymbol?: string }
): CompanyDataset {
  const nowIso = new Date().toISOString();
  const ds = makeEmptyDataset();

  ds.members = [
    {
      uid: ownerId,
      email: userEmail || `${ownerId}@license.local`,
      displayName: userLabel,
      role: 'admin',
      canCreateVoucher: true,
      canAlterVoucher: true,
      canDeleteVoucher: true,
      canViewReports: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];

  ds.groups = STANDARD_GROUPS.map((g) => ({
    id: g.id,
    companyId,
    createdBy: ownerId,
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
    createdBy: ownerId,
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
      createdBy: ownerId,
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
    { id: 'unit_nos', symbol: 'Nos', formalName: 'Numbers', decimalPlaces: 0, companyId, createdBy: ownerId },
    { id: 'unit_pcs', symbol: 'Pcs', formalName: 'Pieces', decimalPlaces: 0, companyId, createdBy: ownerId },
    { id: 'unit_kgs', symbol: 'Kgs', formalName: 'Kilograms', decimalPlaces: 3, companyId, createdBy: ownerId },
    { id: 'unit_ltr', symbol: 'Ltr', formalName: 'Litres', decimalPlaces: 2, companyId, createdBy: ownerId },
    { id: 'unit_box', symbol: 'Box', formalName: 'Boxes', decimalPlaces: 0, companyId, createdBy: ownerId },
  ];

  ds.godowns = [
    {
      id: 'gdw_main',
      companyId,
      createdBy: ownerId,
      name: 'Main Location',
      address: meta.address || 'Head Office Warehouse',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];

  ds.tdsSections = DEFAULT_TDS_SECTIONS.map((t) => ({
    ...t,
    companyId,
    createdBy: ownerId,
    createdAt: nowIso,
    updatedAt: nowIso,
  }));

  ds.currencies = [
    {
      id: 'cur_inr',
      companyId,
      createdBy: ownerId,
      symbol: meta.currencySymbol || '₹',
      formalName: 'Indian Rupee',
      exchangeRate: 1,
      decimalPlaces: 2,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];

  ds.auditLogs = [
    {
      id: makeSafeId('aud'),
      companyId,
      createdBy: ownerId,
      action: 'CREATE_COMPANY',
      entityType: 'Company',
      entityId: companyId,
      summary: `Created company "${meta.name}" with standard Chart of Accounts`,
      userEmail: userEmail || '',
      userName: userLabel,
      timestampIso: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];

  return ds;
}

function sortDataset(ds: CompanyDataset): CompanyDataset {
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

function requireSuperAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Super Admin authentication required.' });
    return;
  }
  const payload = verifySignedToken(token);
  if (!payload || payload.role !== 'super_admin') {
    res.status(403).json({ error: 'Invalid or expired Super Admin session.' });
    return;
  }
  req.session = payload;
  next();
}

function requireLicenseUser(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'License login required.' });
    return;
  }
  const payload = verifySignedToken(token);
  if (!payload || payload.role !== 'customer') {
    res.status(403).json({ error: 'Invalid or expired customer session.' });
    return;
  }
  const db = readDb();
  const lic = db.licenses.find((l) => l.id === payload.sub);
  if (!lic) {
    res.status(403).json({ error: 'License record not found.' });
    return;
  }
  if (lic.status !== 'active') {
    res.status(403).json({ error: 'Customer access has been suspended.' });
    return;
  }
  if (isLicenseExpired(lic)) {
    res.status(403).json({ error: `Your license expired on ${lic.expiresAt}. Please renew your license.` });
    return;
  }
  req.session = payload;
  req.license = lic;
  next();
}

function ensureWorkspace(db: ServerDb, licenseId: string): CustomerWorkspaceStore {
  if (!db.workspaces[licenseId]) {
    db.workspaces[licenseId] = { companies: [], datasets: {} };
  }
  return db.workspaces[licenseId];
}

function getEffectiveAdminEmail(db: ServerDb): string {
  const envEmail = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase();
  if (envEmail) return envEmail;
  return (db.adminConfig.email || DEFAULT_SUPER_ADMIN_EMAIL).trim().toLowerCase();
}

async function startServer(): Promise<void> {
  await initOrHydrateStore();

  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '6mb' }));

  app.use('/api', async (_req, _res, next) => {
    if (!remoteHydrated && Date.now() - lastHydrateAttemptAt > 15_000) {
      await initOrHydrateStore();
    }
    next();
  });

  // --- Offline License Key Public Verification & Super Admin Signing ---
  app.get('/api/offline-license/public-key', (_req, res) => {
    const ctx = getOfflineSigningContext();
    res.json({
      publicKeyPem: ctx.publicKeyPem,
      algorithm: 'ES256',
      ephemeral: ctx.ephemeral,
    });
  });

  app.post('/api/super-admin/offline-key', async (req, res) => {
    const bearer = extractBearerToken(req);
    if (!bearer) {
      res.status(401).json({ error: 'Super Admin authentication token required.' });
      return;
    }

    const adminApp = getFirebaseAdminAuthApp();
    let authorized = false;
    if (adminApp) {
      try {
        const decoded = await getAdminAuth(adminApp).verifyIdToken(bearer);
        const email = (decoded.email || '').trim().toLowerCase();
        const db = readDb();
        if (email && email === getEffectiveAdminEmail(db)) {
          authorized = true;
        }
      } catch {
        // Fallback check below for legacy server-session token if used
      }
    }
    if (!authorized) {
      const legacy = verifySignedToken(bearer);
      if (legacy && legacy.role === 'super_admin') {
        authorized = true;
      }
    }
    if (!authorized) {
      res.status(403).json({ error: 'Only the authorized Super Admin can generate signed offline keys.' });
      return;
    }

    const licenseId = String(req.body?.licenseId || '').trim().slice(0, 128);
    const activationKey = String(req.body?.activationKey || '')
      .trim()
      .toUpperCase()
      .replace(/\s+/g, '-')
      .replace(/[^A-Z0-9_-]/g, '')
      .slice(0, 64);
    const customerName = String(req.body?.customerName || '').trim().slice(0, 120);
    const planName = String(req.body?.planName || 'Classic Pro').trim().slice(0, 60) || 'Classic Pro';
    const rawMax = Number(req.body?.maxCompanies);
    const maxCompanies = Number.isFinite(rawMax) ? Math.min(1000, Math.max(1, Math.trunc(rawMax))) : 5;
    const allowCustomDates = req.body?.allowCustomDates !== false;
    const expiresAt = String(req.body?.expiresAt || '').trim();

    if (!licenseId || !SAFE_ID_RE.test(licenseId)) {
      res.status(400).json({ error: 'Valid license ID is required.' });
      return;
    }
    if (!activationKey || activationKey.length < 6) {
      res.status(400).json({ error: 'Valid activation key is required.' });
      return;
    }
    if (!customerName) {
      res.status(400).json({ error: 'Customer name is required.' });
      return;
    }
    if (expiresAt && !DATE_RE.test(expiresAt)) {
      res.status(400).json({ error: 'Expiry date must be YYYY-MM-DD or blank for lifetime.' });
      return;
    }

    const payload = {
      v: 1 as const,
      lid: licenseId,
      k: activationKey,
      n: customerName,
      p: planName,
      mc: maxCompanies,
      cd: allowCustomDates,
      exp: expiresAt,
      iat: todayIso(),
    };

    try {
      const signed = signOfflineLicensePayload(payload);
      saveOfflineKeyRegistryEntry({
        shortKey: activationKey,
        licenseId,
        customerName,
        planName,
        maxCompanies,
        allowCustomDates,
        expiresAt,
        offlineKey: signed.offlineKey,
        publicKeyPem: signed.publicKeyPem,
        ephemeral: signed.ephemeral,
        updatedAt: new Date().toISOString(),
      });
      res.json({
        shortKey: activationKey,
        offlineKey: signed.offlineKey,
        publicKeyPem: signed.publicKeyPem,
        ephemeral: signed.ephemeral,
        payload,
      });
    } catch {
      res.status(500).json({ error: 'Unable to sign offline license key. Check server signing key configuration.' });
    }
  });

  app.post('/api/offline-license/activate-by-key', (req, res) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    if (!checkShortKeyRateLimit(ip)) {
      res.status(429).json({ error: 'Too many activation attempts. Please wait a minute and try again.' });
      return;
    }

    const shortKey = String(req.body?.activationKey || '')
      .trim()
      .toUpperCase()
      .replace(/\s+/g, '');
    if (!shortKey || !/^[A-Z0-9-]{8,40}$/.test(shortKey)) {
      res.json({ found: false });
      return;
    }

    const registry = loadOfflineKeysRegistry();
    const entry = registry[shortKey];
    if (!entry) {
      res.json({ found: false });
      return;
    }

    if (entry.expiresAt && DATE_RE.test(entry.expiresAt) && entry.expiresAt < todayIso()) {
      res.status(403).json({
        found: true,
        error: `This Offline License Key expired on ${entry.expiresAt}. Contact Super Admin to renew.`,
      });
      return;
    }

    res.json({
      found: true,
      shortKey: entry.shortKey,
      offlineKey: entry.offlineKey,
      publicKeyPem: entry.publicKeyPem,
      customerName: entry.customerName,
      planName: entry.planName,
      expiresAt: entry.expiresAt,
    });
  });

  // --- Super Admin Endpoints ---
  app.get('/api/super-admin/status', (_req, res) => {
    const db = readDb();
    const envPassword = (process.env.SUPER_ADMIN_PASSWORD || '').trim();
    const hasClaimedHash = Boolean(db.adminConfig.passwordHash && db.adminConfig.passwordSalt);
    const syncInfo = getFirestoreSyncInfo();
    res.json({
      emailHint: getEffectiveAdminEmail(db),
      envConfigured: Boolean(envPassword),
      needsClaim: !envPassword && !hasClaimedHash,
      remoteSyncStatus: syncInfo.status,
      projectId: syncInfo.projectId,
    });
  });

  app.post('/api/super-admin/claim', async (req, res) => {
    const envPassword = (process.env.SUPER_ADMIN_PASSWORD || '').trim();
    const db = readDb();
    if (envPassword || (db.adminConfig.passwordHash && db.adminConfig.passwordSalt)) {
      res.status(409).json({ error: 'Super Admin access is already configured. Please sign in.' });
      return;
    }

    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const retypePassword = String(req.body?.retypePassword || '');
    const expectedEmail = getEffectiveAdminEmail(db);

    if (!email || email !== expectedEmail) {
      res.status(400).json({ error: `Super Admin email must match ${expectedEmail}.` });
      return;
    }
    if (password.length < 4 || password.length > 128) {
      res.status(400).json({ error: 'Password must be between 4 and 128 characters.' });
      return;
    }
    if (password !== retypePassword) {
      res.status(400).json({ error: 'Passwords do not match.' });
      return;
    }

    const { salt, hash } = hashPassword(password);
    db.adminConfig = {
      email: expectedEmail,
      passwordHash: hash,
      passwordSalt: salt,
      claimedAt: new Date().toISOString(),
    };
    writeDb(db);
    await enqueueRemoteSync(() => saveAdminConfigRemote(db.adminConfig), db);

    const token = createSignedToken({
      sub: 'super_admin',
      role: 'super_admin',
      email: expectedEmail,
    });
    res.json({
      token,
      admin: { email: expectedEmail },
    });
  });

  app.post('/api/super-admin/login', (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const db = readDb();
    const expectedEmail = getEffectiveAdminEmail(db);
    if (email !== expectedEmail) {
      res.status(401).json({ error: 'Invalid Super Admin email or password.' });
      return;
    }

    const envPassword = (process.env.SUPER_ADMIN_PASSWORD || '').trim();
    let ok = false;
    if (envPassword) {
      ok = verifyEnvSecret(password, envPassword);
    } else if (db.adminConfig.passwordHash && db.adminConfig.passwordSalt) {
      ok = verifyScryptPassword(password, db.adminConfig.passwordSalt, db.adminConfig.passwordHash);
    } else {
      res.status(409).json({
        error: 'Super Admin password is not set yet. Complete initial setup first.',
        needsClaim: true,
      });
      return;
    }

    if (!ok) {
      res.status(401).json({ error: 'Invalid Super Admin email or password.' });
      return;
    }

    const token = createSignedToken({
      sub: 'super_admin',
      role: 'super_admin',
      email: expectedEmail,
    });
    res.json({
      token,
      admin: { email: expectedEmail },
    });
  });

  app.get('/api/super-admin/licenses', requireSuperAdmin, (_req: AuthedRequest, res) => {
    const db = readDb();
    const items = [...db.licenses]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((lic) => sanitizeLicense(lic, db.workspaces[lic.id]?.companies?.length || 0));
    res.json({ licenses: items });
  });

  app.post('/api/super-admin/licenses', requireSuperAdmin, async (req: AuthedRequest, res) => {
    const customerName = String(req.body?.customerName || '').trim().slice(0, 120);
    if (!customerName) {
      res.status(400).json({ error: 'Customer / Business name is required.' });
      return;
    }

    const contactEmail = String(req.body?.contactEmail || '').trim().slice(0, 160);
    const contactPhone = String(req.body?.contactPhone || '').trim().slice(0, 40);
    const planName = String(req.body?.planName || 'Classic Pro').trim().slice(0, 60) || 'Classic Pro';
    const rawMax = Number(req.body?.maxCompanies);
    const maxCompanies = Number.isFinite(rawMax) ? Math.min(100, Math.max(1, Math.trunc(rawMax))) : 5;
    const allowCustomDates = req.body?.allowCustomDates !== false;
    const rawExpiry = String(req.body?.expiresAt || '').trim();
    if (rawExpiry && !DATE_RE.test(rawExpiry)) {
      res.status(400).json({ error: 'Expiry date must be YYYY-MM-DD or blank for lifetime.' });
      return;
    }
    const notes = String(req.body?.notes || '').trim().slice(0, 400);

    const db = readDb();
    const customKey = String(req.body?.activationKey || '').trim().toUpperCase().replace(/\s+/g, '');
    let activationKey = customKey || generateActivationKey();
    if (!/^[A-Z0-9-]{8,40}$/.test(activationKey)) {
      res.status(400).json({ error: 'Activation key must be 8-40 alphanumeric characters/hyphens.' });
      return;
    }
    while (db.licenses.some((l) => l.activationKey === activationKey)) {
      if (customKey) {
        res.status(409).json({ error: 'This activation key already exists.' });
        return;
      }
      activationKey = generateActivationKey();
    }

    const nowIso = new Date().toISOString();
    const created: CustomerLicenseRecord = {
      id: makeSafeId('lic'),
      activationKey,
      customerName,
      contactEmail,
      contactPhone,
      planName,
      maxCompanies,
      allowCustomDates,
      status: 'pending',
      expiresAt: rawExpiry,
      notes,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    db.licenses.push(created);
    writeDb(db);
    await enqueueRemoteSync(() => saveLicenseRemote(created), db);
    res.status(201).json({ license: sanitizeLicense(created, 0) });
  });

  app.patch('/api/super-admin/licenses/:id', requireSuperAdmin, async (req: AuthedRequest, res) => {
    const { id } = req.params;
    if (!SAFE_ID_RE.test(id)) {
      res.status(400).json({ error: 'Invalid license ID.' });
      return;
    }
    const db = readDb();
    const idx = db.licenses.findIndex((l) => l.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'License not found.' });
      return;
    }

    const cur = db.licenses[idx];
    const next = { ...cur, updatedAt: new Date().toISOString() };

    if (typeof req.body?.customerName === 'string' && req.body.customerName.trim()) {
      next.customerName = req.body.customerName.trim().slice(0, 120);
    }
    if (typeof req.body?.contactEmail === 'string') {
      next.contactEmail = req.body.contactEmail.trim().slice(0, 160);
    }
    if (typeof req.body?.contactPhone === 'string') {
      next.contactPhone = req.body.contactPhone.trim().slice(0, 40);
    }
    if (typeof req.body?.planName === 'string' && req.body.planName.trim()) {
      next.planName = req.body.planName.trim().slice(0, 60);
    }
    if (req.body?.maxCompanies !== undefined) {
      const n = Number(req.body.maxCompanies);
      if (Number.isFinite(n)) next.maxCompanies = Math.min(100, Math.max(1, Math.trunc(n)));
    }
    if (typeof req.body?.allowCustomDates === 'boolean') {
      next.allowCustomDates = req.body.allowCustomDates;
    }
    if (typeof req.body?.expiresAt === 'string') {
      const exp = req.body.expiresAt.trim();
      if (exp && !DATE_RE.test(exp)) {
        res.status(400).json({ error: 'Invalid expiry date format.' });
        return;
      }
      next.expiresAt = exp;
    }
    if (typeof req.body?.notes === 'string') {
      next.notes = req.body.notes.trim().slice(0, 400);
    }
    if (req.body?.status === 'pending' || req.body?.status === 'active' || req.body?.status === 'suspended') {
      if (req.body.status === 'active' && !next.userId) {
        res.status(400).json({ error: 'Customer must activate with an Activation Key before status becomes active.' });
        return;
      }
      next.status = req.body.status;
    }
    if (req.body?.resetActivation === true) {
      next.userId = undefined;
      next.userIdLower = undefined;
      next.passwordHash = undefined;
      next.passwordSalt = undefined;
      next.activatedAt = undefined;
      next.status = 'pending';
      if (req.body?.regenerateKey === true) {
        let newKey = generateActivationKey();
        while (db.licenses.some((l) => l.activationKey === newKey)) {
          newKey = generateActivationKey();
        }
        next.activationKey = newKey;
      }
    }

    db.licenses[idx] = next;
    writeDb(db);
    await enqueueRemoteSync(() => saveLicenseRemote(next), db);
    res.json({ license: sanitizeLicense(next, db.workspaces[next.id]?.companies?.length || 0) });
  });

  app.delete('/api/super-admin/licenses/:id', requireSuperAdmin, async (req: AuthedRequest, res) => {
    const { id } = req.params;
    if (!SAFE_ID_RE.test(id)) {
      res.status(400).json({ error: 'Invalid license ID.' });
      return;
    }
    const db = readDb();
    const idx = db.licenses.findIndex((l) => l.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'License not found.' });
      return;
    }
    db.licenses.splice(idx, 1);
    delete db.workspaces[id];
    writeDb(db);
    await enqueueRemoteSync(() => deleteLicenseRemote(id), db);
    res.json({ deleted: true });
  });

  // --- Customer License Activation & Sign In ---
  app.post('/api/licenses/activate', async (req, res) => {
    const activationKey = String(req.body?.activationKey || '').trim().toUpperCase().replace(/\s+/g, '');
    const userId = String(req.body?.userId || '').trim();
    const password = String(req.body?.password || '');
    const retypePassword = String(req.body?.retypePassword || '');

    if (!activationKey) {
      res.status(400).json({ error: 'Activation Key is required.' });
      return;
    }
    if (!USER_ID_RE.test(userId)) {
      res.status(400).json({
        error: 'Login ID must be 3-64 characters (letters, numbers, _, ., -, or @).',
      });
      return;
    }
    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Password must be between 6 and 128 characters.' });
      return;
    }
    if (password !== retypePassword) {
      res.status(400).json({ error: 'Password and Retype Password do not match.' });
      return;
    }

    const db = readDb();
    const idx = db.licenses.findIndex((l) => l.activationKey === activationKey);
    if (idx === -1) {
      res.status(404).json({ error: 'Invalid Activation Key. Please enter a valid license key.' });
      return;
    }

    const lic = db.licenses[idx];
    if (lic.status === 'suspended') {
      res.status(403).json({ error: 'This license key has been suspended.' });
      return;
    }
    if (isLicenseExpired(lic)) {
      res.status(403).json({ error: `This license key expired on ${lic.expiresAt}.` });
      return;
    }
    if (lic.status === 'active' && lic.userId) {
      res.status(409).json({
        error: 'This Activation Key is already activated. Please use License Login with your ID & password.',
      });
      return;
    }

    const userIdLower = userId.toLowerCase();
    const idTaken = db.licenses.some((l) => l.id !== lic.id && l.userIdLower === userIdLower);
    if (idTaken) {
      res.status(409).json({ error: 'This Login ID is already in use. Please choose a different ID.' });
      return;
    }

    const { salt, hash } = hashPassword(password);
    const nowIso = new Date().toISOString();
    const updatedLic: CustomerLicenseRecord = {
      ...lic,
      userId,
      userIdLower,
      passwordHash: hash,
      passwordSalt: salt,
      status: 'active',
      activatedAt: nowIso,
      updatedAt: nowIso,
    };
    db.licenses[idx] = updatedLic;
    ensureWorkspace(db, lic.id);
    writeDb(db);
    await enqueueRemoteSync(() => saveLicenseRemote(updatedLic), db);

    res.json({
      activated: true,
      userId,
      customerName: lic.customerName,
      planName: lic.planName,
    });
  });

  app.post('/api/auth/login', async (req, res) => {
    const userId = String(req.body?.userId || '').trim();
    const password = String(req.body?.password || '');
    if (!userId || !password) {
      res.status(400).json({ error: 'Login ID and password are required.' });
      return;
    }

    const db = readDb();
    const userIdLower = userId.toLowerCase();

    // If Super Admin email is entered in the main login form, authenticate or route to Super Admin Panel
    const expectedAdminEmail = getEffectiveAdminEmail(db);
    if (userIdLower === expectedAdminEmail) {
      const envPassword = (process.env.SUPER_ADMIN_PASSWORD || '').trim();
      if (envPassword) {
        if (!verifyEnvSecret(password, envPassword)) {
          res.status(401).json({ error: 'Invalid Super Admin password.' });
          return;
        }
        const token = createSignedToken({
          sub: 'super_admin',
          role: 'super_admin',
          email: expectedAdminEmail,
        });
        res.json({
          role: 'super_admin',
          token,
          admin: { email: expectedAdminEmail },
        });
        return;
      }
      if (db.adminConfig.passwordHash && db.adminConfig.passwordSalt) {
        if (!verifyScryptPassword(password, db.adminConfig.passwordSalt, db.adminConfig.passwordHash)) {
          res.status(401).json({ error: 'Invalid Super Admin password.' });
          return;
        }
        const token = createSignedToken({
          sub: 'super_admin',
          role: 'super_admin',
          email: expectedAdminEmail,
        });
        res.json({
          role: 'super_admin',
          token,
          admin: { email: expectedAdminEmail },
        });
        return;
      }
      res.json({
        role: 'super_admin_claim',
        email: expectedAdminEmail,
      });
      return;
    }

    const idx = db.licenses.findIndex((l) => l.userIdLower === userIdLower);
    if (idx === -1) {
      res.status(401).json({ error: 'Invalid Login ID or password.' });
      return;
    }

    const lic = db.licenses[idx];
    if (!lic.passwordHash || !lic.passwordSalt) {
      res.status(403).json({ error: 'License is not activated yet. Activate with your key first.' });
      return;
    }
    if (!verifyScryptPassword(password, lic.passwordSalt, lic.passwordHash)) {
      res.status(401).json({ error: 'Invalid Login ID or password.' });
      return;
    }
    if (lic.status === 'suspended') {
      res.status(403).json({ error: 'Your customer access is currently suspended by Super Admin.' });
      return;
    }
    if (lic.status !== 'active') {
      res.status(403).json({ error: 'This license is not active yet.' });
      return;
    }
    if (isLicenseExpired(lic)) {
      res.status(403).json({ error: `Your license expired on ${lic.expiresAt}. Contact Super Admin to renew.` });
      return;
    }

    const nowIso = new Date().toISOString();
    const updatedLic = { ...lic, lastLoginAt: nowIso, updatedAt: nowIso };
    db.licenses[idx] = updatedLic;
    ensureWorkspace(db, lic.id);
    writeDb(db);
    await enqueueRemoteSync(() => saveLicenseRemote(updatedLic), db);

    const token = createSignedToken({ sub: lic.id, role: 'customer', email: lic.contactEmail || '' });
    res.json({
      token,
      user: {
        id: lic.id,
        userId: lic.userId,
        customerName: lic.customerName,
        contactEmail: lic.contactEmail || '',
        planName: lic.planName,
        maxCompanies: lic.maxCompanies,
        allowCustomDates: lic.allowCustomDates,
        expiresAt: lic.expiresAt,
      },
    });
  });

  app.get('/api/auth/session', requireLicenseUser, (req: AuthedRequest, res) => {
    const lic = req.license!;
    res.json({
      user: {
        id: lic.id,
        userId: lic.userId,
        customerName: lic.customerName,
        contactEmail: lic.contactEmail || '',
        planName: lic.planName,
        maxCompanies: lic.maxCompanies,
        allowCustomDates: lic.allowCustomDates,
        expiresAt: lic.expiresAt,
      },
    });
  });

  // --- Licensed Customer Accounting Workspace Routes ---
  app.get('/api/workspace/companies', requireLicenseUser, (req: AuthedRequest, res) => {
    const lic = req.license!;
    const db = readDb();
    const ws = ensureWorkspace(db, lic.id);
    const companies = [...ws.companies].sort((a, b) => a.name.localeCompare(b.name));
    res.json({ companies });
  });

  app.post('/api/workspace/companies', requireLicenseUser, async (req: AuthedRequest, res) => {
    const lic = req.license!;
    const input = req.body as Partial<Company>;
    const name = String(input?.name || '').trim().slice(0, 160);
    if (!name) {
      res.status(400).json({ error: 'Company name is required.' });
      return;
    }

    const db = readDb();
    const ws = ensureWorkspace(db, lic.id);
    if (ws.companies.length >= lic.maxCompanies) {
      res.status(403).json({
        error: `Company limit (${lic.maxCompanies}) reached for your ${lic.planName} license.`,
      });
      return;
    }

    const companyId = makeSafeId('co');
    const nowIso = new Date().toISOString();
    const prefixes: Record<string, string> = {};
    for (const vt of VOUCHER_TYPES_META) prefixes[vt.kind] = vt.prefix;

    const created: Company = {
      ...(input as Omit<Company, 'id' | 'ownerId' | 'memberUids' | 'createdAt' | 'updatedAt' | 'seeded'>),
      id: companyId,
      ownerId: lic.id,
      memberUids: [lic.id],
      name,
      currencySymbol: String(input.currencySymbol || '₹').slice(0, 8),
      decimalPlaces:
        typeof input.decimalPlaces === 'number' ? Math.trunc(input.decimalPlaces) : 2,
      dateFormat: String(input.dateFormat || 'DD-MM-YYYY').slice(0, 16),
      voucherNumbering: input.voucherNumbering === 'manual' ? 'manual' : 'automatic',
      gstEnabled: input.gstEnabled ?? true,
      inventoryEnabled: input.inventoryEnabled ?? true,
      payrollEnabled: input.payrollEnabled ?? true,
      tdsEnabled: input.tdsEnabled ?? true,
      billWiseEnabled: input.billWiseEnabled ?? true,
      costCenterEnabled: input.costCenterEnabled ?? true,
      theme: input.theme || 'classic-cream',
      logoText: (input.logoText || name.slice(0, 2).toUpperCase()).slice(0, 12),
      gstRates: Array.isArray(input.gstRates) && input.gstRates.length ? input.gstRates.slice(0, 15) : DEFAULT_GST_RATES,
      voucherPrefixes: input.voucherPrefixes || prefixes,
      seeded: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const seededDataset = buildSeededDataset(
      companyId,
      lic.id,
      lic.customerName || lic.userId || 'Admin',
      lic.contactEmail || '',
      {
        name: created.name,
        address: created.address,
        currencySymbol: created.currencySymbol,
      }
    );
    ws.companies.push(created);
    ws.datasets[companyId] = seededDataset;
    writeDb(db);
    await enqueueRemoteSync(() => saveCompanyRemote(lic.id, created, seededDataset), db);
    res.status(201).json({ company: created });
  });

  app.patch('/api/workspace/companies/:companyId', requireLicenseUser, async (req: AuthedRequest, res) => {
    const lic = req.license!;
    const { companyId } = req.params;
    if (!SAFE_ID_RE.test(companyId)) {
      res.status(400).json({ error: 'Invalid company ID.' });
      return;
    }

    const db = readDb();
    const ws = ensureWorkspace(db, lic.id);
    const idx = ws.companies.findIndex((c) => c.id === companyId);
    if (idx === -1) {
      res.status(404).json({ error: 'Company not found.' });
      return;
    }

    const updates = { ...(req.body as Partial<Company>) };
    delete updates.id;
    delete updates.ownerId;
    delete updates.createdAt;
    const updatedCompany: Company = {
      ...ws.companies[idx],
      ...updates,
      id: ws.companies[idx].id,
      ownerId: ws.companies[idx].ownerId,
      updatedAt: new Date().toISOString(),
    };
    ws.companies[idx] = updatedCompany;
    writeDb(db);
    await enqueueRemoteSync(() => saveCompanyRemote(lic.id, updatedCompany), db);
    res.json({ company: updatedCompany });
  });

  app.delete('/api/workspace/companies/:companyId', requireLicenseUser, async (req: AuthedRequest, res) => {
    const lic = req.license!;
    const { companyId } = req.params;
    if (!SAFE_ID_RE.test(companyId)) {
      res.status(400).json({ error: 'Invalid company ID.' });
      return;
    }
    const db = readDb();
    const ws = ensureWorkspace(db, lic.id);
    ws.companies = ws.companies.filter((c) => c.id !== companyId);
    delete ws.datasets[companyId];
    writeDb(db);
    await enqueueRemoteSync(() => deleteCompanyRemote(lic.id, companyId), db);
    res.json({ deleted: true });
  });

  app.get('/api/workspace/companies/:companyId/dataset', requireLicenseUser, async (req: AuthedRequest, res) => {
    const lic = req.license!;
    const { companyId } = req.params;
    if (!SAFE_ID_RE.test(companyId)) {
      res.status(400).json({ error: 'Invalid company ID.' });
      return;
    }
    const db = readDb();
    const ws = ensureWorkspace(db, lic.id);
    const company = ws.companies.find((c) => c.id === companyId);
    if (!company) {
      res.status(404).json({ error: 'Company not found.' });
      return;
    }
    if (!ws.datasets[companyId] || ws.datasets[companyId].groups.length === 0) {
      const seededDataset = buildSeededDataset(
        companyId,
        lic.id,
        lic.customerName || lic.userId || 'Admin',
        lic.contactEmail || '',
        {
          name: company.name,
          address: company.address,
          currencySymbol: company.currencySymbol,
        }
      );
      ws.datasets[companyId] = seededDataset;
      writeDb(db);
      await enqueueRemoteSync(() => saveCompanyRemote(lic.id, company, seededDataset), db);
    }
    res.json({ dataset: sortDataset(ws.datasets[companyId]) });
  });

  app.post('/api/workspace/companies/:companyId/records/:subCol', requireLicenseUser, async (req: AuthedRequest, res) => {
    const lic = req.license!;
    const { companyId, subCol } = req.params;
    if (!SAFE_ID_RE.test(companyId) || !ALLOWED_SUBCOLS.has(subCol)) {
      res.status(400).json({ error: 'Invalid company or collection.' });
      return;
    }
    const db = readDb();
    const ws = ensureWorkspace(db, lic.id);
    if (!ws.companies.some((c) => c.id === companyId)) {
      res.status(404).json({ error: 'Company not found.' });
      return;
    }
    const ds = ws.datasets[companyId] || makeEmptyDataset();
    const data = (req.body?.data || {}) as Record<string, unknown>;
    const auditSummary = req.body?.auditSummary as
      | { action: string; entityType: string; summary: string }
      | undefined;

    const recordId =
      (typeof data.id === 'string' && SAFE_ID_RE.test(data.id.trim()) && data.id.trim()) ||
      (subCol === 'members' && typeof data.uid === 'string' && SAFE_ID_RE.test(data.uid) ? data.uid : '') ||
      makeSafeId(subCol.slice(0, 3));

    const nowIso = new Date().toISOString();
    const key = subCol as keyof CompanyDataset;
    const list = Array.isArray(ds[key])
      ? ([...(ds[key] as unknown as Record<string, unknown>[])])
      : [];
    const matchField = subCol === 'members' ? 'uid' : 'id';
    const existingIdx = list.findIndex((item) => item[matchField] === recordId);

    const savedRecord: Record<string, unknown> = {
      ...(existingIdx >= 0 ? list[existingIdx] : {}),
      ...data,
      companyId,
      createdBy: existingIdx >= 0 ? list[existingIdx].createdBy || lic.id : lic.id,
      createdAt: existingIdx >= 0 ? list[existingIdx].createdAt || nowIso : nowIso,
      updatedAt: nowIso,
    };
    if (subCol !== 'members') savedRecord.id = recordId;
    else savedRecord.uid = recordId;

    if (existingIdx >= 0) list[existingIdx] = savedRecord;
    else list.push(savedRecord);

    const remoteWrites: { subCol: string; docId: string; data: Record<string, unknown> }[] = [
      { subCol, docId: recordId, data: savedRecord },
    ];

    const nextAudit = [...ds.auditLogs];
    if (auditSummary?.summary) {
      const auditEntry = {
        id: makeSafeId('aud'),
        companyId,
        createdBy: lic.id,
        action: auditSummary.action || 'SAVE_RECORD',
        entityType: auditSummary.entityType || subCol,
        entityId: recordId,
        summary: auditSummary.summary,
        userEmail: lic.contactEmail || '',
        userName: lic.customerName || lic.userId || 'User',
        timestampIso: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      nextAudit.push(auditEntry);
      remoteWrites.push({
        subCol: 'auditLogs',
        docId: auditEntry.id,
        data: auditEntry as unknown as Record<string, unknown>,
      });
    }

    ws.datasets[companyId] = {
      ...ds,
      [key]: list,
      auditLogs: nextAudit,
    };
    writeDb(db);
    await enqueueRemoteSync(() => saveDatasetRecordsRemote(lic.id, companyId, remoteWrites), db);
    res.json({ id: recordId, dataset: sortDataset(ws.datasets[companyId]) });
  });

  app.delete(
    '/api/workspace/companies/:companyId/records/:subCol/:recordId',
    requireLicenseUser,
    async (req: AuthedRequest, res) => {
      const lic = req.license!;
      const { companyId, subCol, recordId } = req.params;
      if (!SAFE_ID_RE.test(companyId) || !ALLOWED_SUBCOLS.has(subCol) || !SAFE_ID_RE.test(recordId)) {
        res.status(400).json({ error: 'Invalid record parameters.' });
        return;
      }
      const db = readDb();
      const ws = ensureWorkspace(db, lic.id);
      const ds = ws.datasets[companyId];
      if (!ds) {
        res.status(404).json({ error: 'Company dataset not found.' });
        return;
      }
      const key = subCol as keyof CompanyDataset;
      const matchField = subCol === 'members' ? 'uid' : 'id';
      const list = Array.isArray(ds[key])
        ? (ds[key] as unknown as Record<string, unknown>[]).filter((item) => item[matchField] !== recordId)
        : [];
      const nextAudit = [...ds.auditLogs];
      const remoteWrites: { subCol: string; docId: string; data: Record<string, unknown> }[] = [];
      const auditSummary = req.body?.auditSummary as { entityType: string; summary: string } | undefined;
      if (auditSummary?.summary) {
        const nowIso = new Date().toISOString();
        const auditEntry = {
          id: makeSafeId('aud'),
          companyId,
          createdBy: lic.id,
          action: 'DELETE',
          entityType: auditSummary.entityType || subCol,
          entityId: recordId,
          summary: auditSummary.summary,
          userEmail: lic.contactEmail || '',
          userName: lic.customerName || lic.userId || 'User',
          timestampIso: nowIso,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        nextAudit.push(auditEntry);
        remoteWrites.push({
          subCol: 'auditLogs',
          docId: auditEntry.id,
          data: auditEntry as unknown as Record<string, unknown>,
        });
      }

      ws.datasets[companyId] = {
        ...ds,
        [key]: list,
        auditLogs: nextAudit,
      };
      writeDb(db);
      await enqueueRemoteSync(
        () =>
          saveDatasetRecordsRemote(lic.id, companyId, remoteWrites, [
            { subCol, docId: recordId },
          ]),
        db
      );
      res.json({ dataset: sortDataset(ws.datasets[companyId]) });
    }
  );

  app.post('/api/workspace/companies/:companyId/vouchers', requireLicenseUser, async (req: AuthedRequest, res) => {
    const lic = req.license!;
    const { companyId } = req.params;
    if (!SAFE_ID_RE.test(companyId)) {
      res.status(400).json({ error: 'Invalid company ID.' });
      return;
    }
    const db = readDb();
    const ws = ensureWorkspace(db, lic.id);
    if (!ws.companies.some((c) => c.id === companyId)) {
      res.status(404).json({ error: 'Company not found.' });
      return;
    }
    const ds = ws.datasets[companyId] || makeEmptyDataset();
    const voucher = req.body?.voucher as
      | (Omit<Voucher, 'id' | 'companyId' | 'createdBy' | 'createdAt' | 'updatedAt'> & { id?: string })
      | undefined;
    const autoCfg = req.body?.autoCfg as { voucherTypeId: string; prefix: string } | undefined;

    if (!voucher || !Array.isArray(voucher.entries)) {
      res.status(400).json({ error: 'Invalid voucher payload.' });
      return;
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
      voucher.voucherType === 'Memorandum' ||
      voucher.voucherType === 'Optional';

    const drSum = voucher.entries
      .filter((e) => e.drCr === 'Dr')
      .reduce((s, e) => s + e.amountPaise, 0);
    const crSum = voucher.entries
      .filter((e) => e.drCr === 'Cr')
      .reduce((s, e) => s + e.amountPaise, 0);

    if (!isNonAccounting && !voucher.isCancelled && drSum !== crSum) {
      res.status(400).json({
        error: `Unbalanced voucher: Debit (${drSum}) does not equal Credit (${crSum}).`,
      });
      return;
    }
    if (!isNonAccounting && !voucher.isCancelled && drSum === 0) {
      res.status(400).json({ error: 'Voucher total amount cannot be zero.' });
      return;
    }

    const voucherId =
      (voucher.id && SAFE_ID_RE.test(voucher.id) && voucher.id) || makeSafeId('vch');
    const existingIdx = ds.vouchers.findIndex((v) => v.id === voucherId);
    const isEdit = existingIdx >= 0;
    let finalVoucherNo = String(voucher.voucherNo || '');
    const nextVoucherTypes: VoucherTypeConfig[] = [...ds.voucherTypes];
    let updatedVoucherType: VoucherTypeConfig | null = null;

    if (!isEdit && autoCfg && !finalVoucherNo.trim()) {
      const vtIdx = nextVoucherTypes.findIndex((vt) => vt.id === autoCfg.voucherTypeId);
      const nextNum = vtIdx >= 0 ? Number(nextVoucherTypes[vtIdx].nextNumber || 1) : 1;
      finalVoucherNo = `${autoCfg.prefix}${String(nextNum).padStart(4, '0')}`;
      if (vtIdx >= 0) {
        updatedVoucherType = { ...nextVoucherTypes[vtIdx], nextNumber: nextNum + 1 };
        nextVoucherTypes[vtIdx] = updatedVoucherType;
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
      res.status(409).json({
        error: `Voucher number "${trimmedVoucherNo}" already exists for ${voucher.voucherType}. Enter a unique number.`,
      });
      return;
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
      createdBy: prev?.createdBy || lic.id,
      createdAt: prev?.createdAt || nowIso,
      updatedAt: nowIso,
    };

    const nextVouchers = [...ds.vouchers];
    if (isEdit) nextVouchers[existingIdx] = saved;
    else nextVouchers.push(saved);

    const auditEntry = {
      id: makeSafeId('aud'),
      companyId,
      createdBy: lic.id,
      action: isEdit ? 'ALTER_VOUCHER' : 'CREATE_VOUCHER',
      entityType: voucher.voucherType,
      entityId: voucherId,
      summary: `${isEdit ? 'Altered' : 'Created'} ${voucher.voucherType} #${finalVoucherNo} (${voucher.date})`,
      userEmail: lic.contactEmail || '',
      userName: lic.customerName || lic.userId || 'User',
      timestampIso: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const nextAudit = [...ds.auditLogs, auditEntry];

    ws.datasets[companyId] = {
      ...ds,
      voucherTypes: nextVoucherTypes,
      vouchers: nextVouchers,
      auditLogs: nextAudit,
    };
    writeDb(db);

    const remoteWrites: { subCol: string; docId: string; data: Record<string, unknown> }[] = [
      { subCol: 'vouchers', docId: voucherId, data: saved as unknown as Record<string, unknown> },
      { subCol: 'auditLogs', docId: auditEntry.id, data: auditEntry as unknown as Record<string, unknown> },
    ];
    if (updatedVoucherType) {
      remoteWrites.push({
        subCol: 'voucherTypes',
        docId: updatedVoucherType.id,
        data: updatedVoucherType as unknown as Record<string, unknown>,
      });
    }
    await enqueueRemoteSync(() => saveDatasetRecordsRemote(lic.id, companyId, remoteWrites), db);
    res.json({ saved, dataset: sortDataset(ws.datasets[companyId]) });
  });

  app.post('/api/workspace/companies/:companyId/restore', requireLicenseUser, async (req: AuthedRequest, res) => {
    const lic = req.license!;
    const { companyId } = req.params;
    if (!SAFE_ID_RE.test(companyId)) {
      res.status(400).json({ error: 'Invalid company ID.' });
      return;
    }
    const db = readDb();
    const ws = ensureWorkspace(db, lic.id);
    if (!ws.companies.some((c) => c.id === companyId)) {
      res.status(404).json({ error: 'Company not found.' });
      return;
    }
    const ds = ws.datasets[companyId] || makeEmptyDataset();
    const payload = (req.body || {}) as Record<string, unknown[]>;
    const cols = [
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
      'budgets',
    ];
    let restoredCount = 0;
    const nowIso = new Date().toISOString();
    const nextDs = { ...ds };
    const remoteWrites: { subCol: string; docId: string; data: Record<string, unknown> }[] = [];

    for (const col of cols) {
      const items = payload[col];
      if (!Array.isArray(items)) continue;
      const key = col as keyof CompanyDataset;
      const existingList = [...((nextDs[key] as unknown as Record<string, unknown>[]) || [])];
      const map = new Map(existingList.map((item) => [String(item.id), item]));
      for (const raw of items) {
        if (!raw || typeof raw !== 'object') continue;
        const row = raw as Record<string, unknown>;
        const recId =
          typeof row.id === 'string' && SAFE_ID_RE.test(row.id) ? row.id : makeSafeId(col.slice(0, 3));
        const restoredRow = {
          ...row,
          id: recId,
          companyId,
          createdBy: lic.id,
          createdAt: row.createdAt || nowIso,
          updatedAt: nowIso,
        };
        map.set(recId, restoredRow);
        remoteWrites.push({ subCol: col, docId: recId, data: restoredRow });
        restoredCount++;
      }
      (nextDs as Record<string, unknown>)[key] = Array.from(map.values());
    }

    ws.datasets[companyId] = nextDs;
    writeDb(db);
    await enqueueRemoteSync(() => saveDatasetRecordsRemote(lic.id, companyId, remoteWrites), db);
    res.json({ restoredCount, dataset: sortDataset(ws.datasets[companyId]) });
  });

  // --- Vite / Static SPA Middleware ---
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Smart Accounting server running on port ${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
