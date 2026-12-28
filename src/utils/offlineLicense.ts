import type { LicensedUserProfile } from '../services/licenseService';
import { todayIso } from './money';

const OFFLINE_PUBLIC_KEY_CACHE_KEY = 'sa_offline_public_key_pem';
const OFFLINE_LICENSE_VAULT_KEY = 'sa_offline_license_v1';
const OFFLINE_KEY_PREFIX = 'SAO1.';

export interface OfflineLicensePayload {
  v: 1;
  lid: string;
  k: string;
  n: string;
  p: string;
  mc: number;
  cd: boolean;
  exp: string;
  iat: string;
}

export interface StoredOfflineActivation {
  offlineKey: string;
  payload: OfflineLicensePayload;
  userId: string;
  userIdLower: string;
  passwordSaltB64: string;
  passwordHashB64: string;
  activatedAt: string;
  lastSeenDate: string;
  publicKeyPemUsed: string;
}

export interface OfflineLicenseFileData {
  format: 'smart-accounting-offline-license';
  version: 1;
  offlineKey: string;
  publicKeyPem?: string;
  customerName: string;
  activationKey: string;
  planName: string;
  expiresAt: string;
}

export function isOfflineSignedKey(raw: string): boolean {
  return raw.trim().startsWith(OFFLINE_KEY_PREFIX);
}

function normalizePem(raw: string): string {
  return raw.trim().replace(/^["']|["']$/g, '').replace(/\\n/g, '\n');
}

function base64UrlToUint8Array(b64url: string): Uint8Array {
  const padLen = (4 - (b64url.length % 4)) % 4;
  const b64 = (b64url + '='.repeat(padLen)).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function base64ToUint8Array(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function pemToSpkiBuffer(pem: string): ArrayBuffer {
  const cleaned = normalizePem(pem)
    .replace(/-----BEGIN PUBLIC KEY-----/g, '')
    .replace(/-----END PUBLIC KEY-----/g, '')
    .replace(/\s+/g, '');
  const bytes = base64ToUint8Array(cleaned);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function constantTimeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function hashPasswordPbkdf2(password: string, salt: Uint8Array): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(salt),
      iterations: 100_000,
      hash: 'SHA-256',
    },
    baseKey,
    256
  );
  return new Uint8Array(bits);
}

export function getBundledOfflinePublicKey(): string {
  const envVal = (import.meta.env.VITE_OFFLINE_LICENSE_PUBLIC_KEY || '') as string;
  return envVal ? normalizePem(envVal) : '';
}

export function getCachedOfflinePublicKey(): string {
  const bundled = getBundledOfflinePublicKey();
  if (bundled) return bundled;
  try {
    const cached = localStorage.getItem(OFFLINE_PUBLIC_KEY_CACHE_KEY);
    return cached ? normalizePem(cached) : '';
  } catch {
    return '';
  }
}

export function cacheOfflinePublicKey(pem: string): void {
  const clean = normalizePem(pem);
  if (!clean.includes('BEGIN PUBLIC KEY')) return;
  try {
    localStorage.setItem(OFFLINE_PUBLIC_KEY_CACHE_KEY, clean);
  } catch {
    // ignore storage errors
  }
}

export async function syncOfflinePublicKeyFromServer(): Promise<string> {
  const bundled = getBundledOfflinePublicKey();
  if (bundled) return bundled;
  try {
    const res = await fetch('/api/offline-license/public-key');
    if (res.ok) {
      const data = (await res.json()) as { publicKeyPem?: string };
      if (data.publicKeyPem && data.publicKeyPem.includes('BEGIN PUBLIC KEY')) {
        cacheOfflinePublicKey(data.publicKeyPem);
        return normalizePem(data.publicKeyPem);
      }
    }
  } catch {
    // Offline or unreachable — fall back to cached public key
  }
  return getCachedOfflinePublicKey();
}

export async function verifyOfflineSignedKey(
  rawKey: string,
  explicitPublicKeyPem?: string
): Promise<{ payload: OfflineLicensePayload; publicKeyPem: string }> {
  const token = rawKey.trim().replace(/\s+/g, '');
  if (!token.startsWith(OFFLINE_KEY_PREFIX)) {
    throw new Error('Invalid Offline Activation Key format (must start with SAO1.).');
  }
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[1] || !parts[2]) {
    throw new Error('Corrupted Offline Activation Key. Please copy the full key or import the .lic file.');
  }
  const [, payloadB64, sigB64] = parts;

  // Prefer build-embedded public key to prevent key substitution in standalone offline builds.
  const bundledPem = getBundledOfflinePublicKey();
  let publicKeyPem = bundledPem || (explicitPublicKeyPem ? normalizePem(explicitPublicKeyPem) : '');
  if (!publicKeyPem) {
    publicKeyPem = getCachedOfflinePublicKey();
  }
  if (!publicKeyPem) {
    publicKeyPem = await syncOfflinePublicKeyFromServer();
  }
  if (!publicKeyPem) {
    throw new Error(
      'Offline verification Public Key not found on this device. Import the .lic license file issued by Super Admin, or connect to internet once to sync.'
    );
  }

  let cryptoKey: CryptoKey;
  try {
    cryptoKey = await crypto.subtle.importKey(
      'spki',
      pemToSpkiBuffer(publicKeyPem),
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify']
    );
  } catch {
    throw new Error('Offline verification Public Key is invalid.');
  }

  const sigBytes = base64UrlToUint8Array(sigB64);
  const enc = new TextEncoder();
  const isValid = await crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    cryptoKey,
    toArrayBuffer(sigBytes),
    enc.encode(payloadB64)
  );
  if (!isValid) {
    throw new Error(
      'Offline Activation Key signature verification failed. This key is invalid or was issued for a different server keypair.'
    );
  }

  let parsed: OfflineLicensePayload;
  try {
    const jsonText = new TextDecoder().decode(base64UrlToUint8Array(payloadB64));
    parsed = JSON.parse(jsonText) as OfflineLicensePayload;
  } catch {
    throw new Error('Offline Activation Key payload could not be decoded.');
  }

  if (
    parsed.v !== 1 ||
    typeof parsed.lid !== 'string' ||
    !parsed.lid ||
    typeof parsed.k !== 'string' ||
    !parsed.k ||
    typeof parsed.n !== 'string' ||
    !parsed.n
  ) {
    throw new Error('Offline Activation Key is missing required license fields.');
  }

  const today = todayIso();
  if (parsed.exp && /^\d{4}-\d{2}-\d{2}$/.test(parsed.exp) && parsed.exp < today) {
    throw new Error(`This Offline License Key expired on ${parsed.exp}. Contact Super Admin to renew.`);
  }

  // Cache public key only when no bundled build-time key exists.
  if (!bundledPem) {
    cacheOfflinePublicKey(publicKeyPem);
  }

  return {
    payload: {
      v: 1,
      lid: parsed.lid,
      k: parsed.k,
      n: parsed.n,
      p: String(parsed.p || 'Classic Pro'),
      mc: Math.max(1, Math.min(1000, Math.trunc(Number(parsed.mc) || 5))),
      cd: Boolean(parsed.cd),
      exp: String(parsed.exp || ''),
      iat: String(parsed.iat || today),
    },
    publicKeyPem,
  };
}

export function getStoredOfflineActivation(): StoredOfflineActivation | null {
  try {
    const raw = localStorage.getItem(OFFLINE_LICENSE_VAULT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredOfflineActivation;
    if (!parsed || !parsed.offlineKey || !parsed.payload || !parsed.userIdLower) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function activateOfflineLicense(params: {
  offlineKey: string;
  userId: string;
  password: string;
  retypePassword: string;
  publicKeyPem?: string;
}): Promise<{ activated: boolean; userId: string; customerName: string; planName: string }> {
  const cleanId = params.userId.trim();
  if (!/^[a-zA-Z0-9_.@-]{3,64}$/.test(cleanId)) {
    throw new Error('Login ID must be 3-64 characters (letters, numbers, ., _, -, @).');
  }
  if (params.password.length < 6) {
    throw new Error('Password must be at least 6 characters.');
  }
  if (params.password !== params.retypePassword) {
    throw new Error('Password and Retype Password do not match.');
  }

  const { payload, publicKeyPem } = await verifyOfflineSignedKey(
    params.offlineKey,
    params.publicKeyPem
  );

  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const hash = await hashPasswordPbkdf2(params.password, salt);
  const today = todayIso();

  const stored: StoredOfflineActivation = {
    offlineKey: params.offlineKey.trim().replace(/\s+/g, ''),
    payload,
    userId: cleanId,
    userIdLower: cleanId.toLowerCase(),
    passwordSaltB64: uint8ArrayToBase64(salt),
    passwordHashB64: uint8ArrayToBase64(hash),
    activatedAt: new Date().toISOString(),
    lastSeenDate: today,
    publicKeyPemUsed: publicKeyPem,
  };

  try {
    localStorage.setItem(OFFLINE_LICENSE_VAULT_KEY, JSON.stringify(stored));
  } catch {
    throw new Error('Could not save offline license on this device (storage full or blocked).');
  }

  return {
    activated: true,
    userId: cleanId,
    customerName: payload.n,
    planName: payload.p,
  };
}

export async function tryActivateOfflineByShortKey(params: {
  activationKey: string;
  userId: string;
  password: string;
  retypePassword: string;
}): Promise<
  | { found: false }
  | { found: true; activated: true; userId: string; customerName: string; planName: string }
> {
  const cleanKey = params.activationKey.trim().toUpperCase().replace(/\s+/g, '');
  if (!/^[A-Z0-9-]{8,40}$/.test(cleanKey)) {
    return { found: false };
  }

  let data: {
    found?: boolean;
    error?: string;
    offlineKey?: string;
    publicKeyPem?: string;
  };
  try {
    const res = await fetch('/api/offline-license/activate-by-key', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ activationKey: cleanKey }),
    });
    data = (await res.json().catch(() => ({}))) as typeof data;
    if (!res.ok) {
      if (data.found) {
        throw new Error(data.error || 'Offline license key could not be activated.');
      }
      return { found: false };
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('Offline License Key expired')) {
      throw err;
    }
    // Server unreachable — fall through so caller can handle online/offline fallback message
    return { found: false };
  }

  if (!data.found || !data.offlineKey) {
    return { found: false };
  }

  const res = await activateOfflineLicense({
    offlineKey: data.offlineKey,
    userId: params.userId,
    password: params.password,
    retypePassword: params.retypePassword,
    publicKeyPem: data.publicKeyPem,
  });

  return {
    found: true,
    activated: true,
    userId: res.userId,
    customerName: res.customerName,
    planName: res.planName,
  };
}

export async function verifyOfflineLicenseLogin(params: {
  userId: string;
  password: string;
}): Promise<LicensedUserProfile | null> {
  const stored = getStoredOfflineActivation();
  if (!stored) return null;
  if (stored.userIdLower !== params.userId.trim().toLowerCase()) {
    return null;
  }

  const salt = base64ToUint8Array(stored.passwordSaltB64);
  const expected = base64ToUint8Array(stored.passwordHashB64);
  const derived = await hashPasswordPbkdf2(params.password, salt);
  if (!constantTimeEqualBytes(derived, expected)) {
    throw new Error('Invalid Login ID or Password for the offline license on this device.');
  }

  // Re-verify cryptographic signature on every login against the stored/bundled public key.
  const { payload } = await verifyOfflineSignedKey(stored.offlineKey, stored.publicKeyPemUsed);

  const today = todayIso();
  if (stored.lastSeenDate && today < stored.lastSeenDate) {
    throw new Error(
      `System clock appears to be set backwards (last active ${stored.lastSeenDate}). Please correct your device date.`
    );
  }
  if (payload.exp && payload.exp < today) {
    throw new Error(`Your offline license expired on ${payload.exp}. Contact Super Admin to renew.`);
  }

  try {
    localStorage.setItem(
      OFFLINE_LICENSE_VAULT_KEY,
      JSON.stringify({ ...stored, lastSeenDate: today })
    );
  } catch {
    // ignore non-critical clock update error
  }

  return {
    id: payload.lid,
    userId: stored.userId,
    customerName: payload.n,
    contactEmail: '',
    planName: payload.p,
    maxCompanies: payload.mc,
    allowCustomDates: payload.cd,
    expiresAt: payload.exp,
    activationKey: payload.k,
  };
}

export function getOfflineBooksStorageKey(licenseId: string): string {
  const safe = licenseId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'default';
  return `sa_offline_books_${safe}`;
}

export function parseOfflineLicenseFile(rawText: string): {
  offlineKey: string;
  activationKey?: string;
  publicKeyPem?: string;
} {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error('License file is empty.');
  }
  if (trimmed.startsWith(OFFLINE_KEY_PREFIX)) {
    return { offlineKey: trimmed };
  }
  try {
    const parsed = JSON.parse(trimmed) as Partial<OfflineLicenseFileData>;
    if (parsed && typeof parsed.offlineKey === 'string' && parsed.offlineKey.trim().startsWith(OFFLINE_KEY_PREFIX)) {
      return {
        offlineKey: parsed.offlineKey.trim(),
        activationKey:
          typeof parsed.activationKey === 'string' && parsed.activationKey.trim()
            ? parsed.activationKey.trim().toUpperCase()
            : undefined,
        publicKeyPem:
          typeof parsed.publicKeyPem === 'string' && parsed.publicKeyPem.includes('BEGIN PUBLIC KEY')
            ? parsed.publicKeyPem
            : undefined,
      };
    }
  } catch {
    // fall through to invalid error
  }
  throw new Error('Invalid .lic file format. Use the file downloaded from the Super Admin Panel.');
}

export function downloadOfflineLicenseFile(fileData: OfflineLicenseFileData): void {
  const blob = new Blob([JSON.stringify(fileData, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeName = fileData.customerName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40) || 'customer';
  a.href = url;
  a.download = `smart-accounting-${safeName}.lic`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
