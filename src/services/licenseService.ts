import type { Company, CompanyDataset, Voucher } from '../types/accounting';

export type LicenseStatus = 'pending' | 'active' | 'suspended';

export interface CustomerLicenseInfo {
  id: string;
  activationKey: string;
  customerName: string;
  contactEmail: string;
  contactPhone: string;
  planName: string;
  maxCompanies: number;
  allowCustomDates: boolean;
  status: LicenseStatus;
  isExpired: boolean;
  expiresAt: string;
  userId: string;
  notes: string;
  companiesCount: number;
  createdAt: string;
  updatedAt: string;
  activatedAt: string;
  lastLoginAt: string;
}

export interface LicensedUserProfile {
  id: string;
  userId: string;
  customerName: string;
  contactEmail: string;
  planName: string;
  maxCompanies: number;
  allowCustomDates: boolean;
  expiresAt: string;
}

export interface SuperAdminStatus {
  emailHint: string;
  envConfigured: boolean;
  needsClaim: boolean;
  remoteSyncStatus?: 'unknown' | 'connected' | 'permission_denied' | 'disabled' | 'error';
  projectId?: string;
}

async function apiJson<T>(
  url: string,
  options: {
    method?: string;
    token?: string | null;
    body?: unknown;
  } = {}
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.token) {
    headers['Authorization'] = `Bearer ${options.token}`;
  }
  const res = await fetch(url, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

// --- Super Admin API ---
export function getSuperAdminStatus(): Promise<SuperAdminStatus> {
  return apiJson<SuperAdminStatus>('/api/super-admin/status');
}

export function claimSuperAdmin(payload: {
  email: string;
  password: string;
  retypePassword: string;
}): Promise<{ token: string; admin: { email: string } }> {
  return apiJson('/api/super-admin/claim', { method: 'POST', body: payload });
}

export function loginSuperAdmin(payload: {
  email: string;
  password: string;
}): Promise<{ token: string; admin: { email: string } }> {
  return apiJson('/api/super-admin/login', { method: 'POST', body: payload });
}

export async function listCustomerLicenses(token: string): Promise<CustomerLicenseInfo[]> {
  const res = await apiJson<{ licenses: CustomerLicenseInfo[] }>('/api/super-admin/licenses', {
    token,
  });
  return res.licenses;
}

export async function createCustomerLicense(
  token: string,
  payload: {
    customerName: string;
    contactEmail?: string;
    contactPhone?: string;
    planName: string;
    maxCompanies: number;
    allowCustomDates: boolean;
    expiresAt: string;
    notes?: string;
    activationKey?: string;
  }
): Promise<CustomerLicenseInfo> {
  const res = await apiJson<{ license: CustomerLicenseInfo }>('/api/super-admin/licenses', {
    method: 'POST',
    token,
    body: payload,
  });
  return res.license;
}

export async function updateCustomerLicense(
  token: string,
  id: string,
  payload: Partial<{
    customerName: string;
    contactEmail: string;
    contactPhone: string;
    planName: string;
    maxCompanies: number;
    allowCustomDates: boolean;
    expiresAt: string;
    notes: string;
    status: LicenseStatus;
    resetActivation: boolean;
    regenerateKey: boolean;
  }>
): Promise<CustomerLicenseInfo> {
  const res = await apiJson<{ license: CustomerLicenseInfo }>(
    `/api/super-admin/licenses/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      token,
      body: payload,
    }
  );
  return res.license;
}

export async function deleteCustomerLicense(token: string, id: string): Promise<void> {
  await apiJson(`/api/super-admin/licenses/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    token,
  });
}

// --- Customer Activation & Auth API ---
export function activateLicense(payload: {
  activationKey: string;
  userId: string;
  password: string;
  retypePassword: string;
}): Promise<{ activated: boolean; userId: string; customerName: string; planName: string }> {
  return apiJson('/api/licenses/activate', { method: 'POST', body: payload });
}

export type LoginResponse =
  | { role?: 'customer'; token: string; user: LicensedUserProfile }
  | { role: 'super_admin'; token: string; admin: { email: string } }
  | { role: 'super_admin_claim'; email: string };

export function loginWithLicense(payload: {
  userId: string;
  password: string;
}): Promise<LoginResponse> {
  return apiJson('/api/auth/login', { method: 'POST', body: payload });
}

// --- Licensed Customer Workspace API ---
export async function fetchLicensedCompanies(token: string): Promise<Company[]> {
  const res = await apiJson<{ companies: Company[] }>('/api/workspace/companies', { token });
  return res.companies;
}

export async function createLicensedCompany(
  token: string,
  input: Omit<Company, 'id' | 'ownerId' | 'memberUids' | 'createdAt' | 'updatedAt' | 'seeded'>
): Promise<Company> {
  const res = await apiJson<{ company: Company }>('/api/workspace/companies', {
    method: 'POST',
    token,
    body: input,
  });
  return res.company;
}

export async function updateLicensedCompany(
  token: string,
  companyId: string,
  updates: Partial<Company>
): Promise<Company> {
  const res = await apiJson<{ company: Company }>(
    `/api/workspace/companies/${encodeURIComponent(companyId)}`,
    {
      method: 'PATCH',
      token,
      body: updates,
    }
  );
  return res.company;
}

export async function deleteLicensedCompany(token: string, companyId: string): Promise<void> {
  await apiJson(`/api/workspace/companies/${encodeURIComponent(companyId)}`, {
    method: 'DELETE',
    token,
  });
}

export async function loadLicensedDataset(token: string, companyId: string): Promise<CompanyDataset> {
  const res = await apiJson<{ dataset: CompanyDataset }>(
    `/api/workspace/companies/${encodeURIComponent(companyId)}/dataset`,
    { token }
  );
  return res.dataset;
}

export function saveLicensedMaster(
  token: string,
  companyId: string,
  subCol: string,
  data: Record<string, unknown>,
  auditSummary?: { action: string; entityType: string; summary: string }
): Promise<{ id: string; dataset: CompanyDataset }> {
  return apiJson(
    `/api/workspace/companies/${encodeURIComponent(companyId)}/records/${encodeURIComponent(subCol)}`,
    {
      method: 'POST',
      token,
      body: { data, auditSummary },
    }
  );
}

export async function deleteLicensedMaster(
  token: string,
  companyId: string,
  subCol: string,
  recordId: string,
  auditSummary?: { entityType: string; summary: string }
): Promise<CompanyDataset> {
  const res = await apiJson<{ dataset: CompanyDataset }>(
    `/api/workspace/companies/${encodeURIComponent(companyId)}/records/${encodeURIComponent(subCol)}/${encodeURIComponent(recordId)}`,
    {
      method: 'DELETE',
      token,
      body: { auditSummary },
    }
  );
  return res.dataset;
}

export function saveLicensedVoucher(
  token: string,
  companyId: string,
  voucher: Omit<Voucher, 'id' | 'companyId' | 'createdBy' | 'createdAt' | 'updatedAt'> & { id?: string },
  autoCfg?: { voucherTypeId: string; prefix: string }
): Promise<{ saved: Voucher; dataset: CompanyDataset }> {
  return apiJson(`/api/workspace/companies/${encodeURIComponent(companyId)}/vouchers`, {
    method: 'POST',
    token,
    body: { voucher, autoCfg },
  });
}

export function restoreLicensedBackup(
  token: string,
  companyId: string,
  payload: Record<string, unknown[]>
): Promise<{ restoredCount: number; dataset: CompanyDataset }> {
  return apiJson(`/api/workspace/companies/${encodeURIComponent(companyId)}/restore`, {
    method: 'POST',
    token,
    body: payload,
  });
}
