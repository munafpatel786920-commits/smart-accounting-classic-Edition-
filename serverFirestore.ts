/// <reference types="node" />
import fs from 'node:fs';
import path from 'node:path';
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

export type FirestoreSyncStatus = 'local_only';

function readProjectId(): string {
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (!fs.existsSync(cfgPath)) return '';
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { projectId?: string };
    return (parsed.projectId || '').trim();
  } catch {
    return '';
  }
}

export function getFirestoreSyncInfo(): { status: FirestoreSyncStatus; projectId: string } {
  return { status: 'local_only', projectId: readProjectId() };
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

// Server-side Firebase Admin Firestore access is not used on the Google-hosted Starter Tier project.
export async function loadFullDbFromFirestore(_defaultEmail: string): Promise<{
  db: ServerDb;
  hasRemoteData: boolean;
} | null> {
  return null;
}

export async function pushFullDbToFirestore(_serverDb: ServerDb): Promise<boolean> {
  return false;
}

export async function saveAdminConfigRemote(_config: AdminConfigRecord): Promise<boolean> {
  return false;
}

export async function saveLicenseRemote(_license: CustomerLicenseRecord): Promise<boolean> {
  return false;
}

export async function deleteLicenseRemote(_licenseId: string): Promise<boolean> {
  return false;
}

export async function saveCompanyRemote(
  _licenseId: string,
  _company: Company,
  _seededDataset?: CompanyDataset
): Promise<boolean> {
  return false;
}

export async function deleteCompanyRemote(_licenseId: string, _companyId: string): Promise<boolean> {
  return false;
}

export async function saveDatasetRecordsRemote(
  _licenseId: string,
  _companyId: string,
  _writes: { subCol: string; docId: string; data: Record<string, unknown> }[],
  _deletes: { subCol: string; docId: string }[] = []
): Promise<boolean> {
  return false;
}

export async function loadOrCreateSessionSecretRemote(fallbackSecret: string): Promise<string> {
  return fallbackSecret;
}
