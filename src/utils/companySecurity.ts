import type { Company } from '../types/accounting';

const ALLOWED_LOGO_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const SAFE_DATA_URL_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const PBKDF2_ITERATIONS = 100_000;
const MAX_LOGO_DATA_URL_LENGTH = 160_000;
const MAX_RAW_FILE_BYTES = 5 * 1024 * 1024; // 5 MB

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/[^0-9a-f]/gi, '');
  const out = new Uint8Array(Math.floor(clean.length / 2));
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function timingSafeEqualStr(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function isSafeLogoDataUrl(url?: string): boolean {
  if (!url) return false;
  return url.length <= MAX_LOGO_DATA_URL_LENGTH && SAFE_DATA_URL_RE.test(url);
}

/**
 * Generates a salted PBKDF2-SHA256 hash using the browser Web Crypto API.
 * Plaintext passwords are never stored in Firestore or localStorage.
 */
export async function hashCompanyPassword(
  password: string,
  existingSaltHex?: string
): Promise<{ hash: string; salt: string }> {
  const enc = new TextEncoder();
  let saltBytes: Uint8Array<ArrayBuffer>;
  let saltHex: string;

  if (existingSaltHex) {
    const raw = hexToBytes(existingSaltHex);
    saltBytes = new Uint8Array(raw.length);
    saltBytes.set(raw);
    saltHex = existingSaltHex;
  } else {
    saltBytes = new Uint8Array(16);
    crypto.getRandomValues(saltBytes);
    saltHex = bytesToHex(saltBytes);
  }

  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );

  const derived = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );

  return {
    hash: bytesToHex(new Uint8Array(derived)),
    salt: saltHex,
  };
}

export function isCompanyLocked(company?: Company | null): boolean {
  return Boolean(
    company?.securityEnabled &&
      company?.securityId &&
      company?.securityPasswordHash &&
      company?.securitySalt
  );
}

export async function verifyCompanyCredentials(
  company: Company,
  inputId: string,
  inputPassword: string
): Promise<boolean> {
  if (!isCompanyLocked(company)) return true;
  const expectedId = (company.securityId || '').trim().toLowerCase();
  const actualId = inputId.trim().toLowerCase();
  if (!expectedId || actualId !== expectedId) return false;
  if (!inputPassword) return false;

  const { hash } = await hashCompanyPassword(inputPassword, company.securitySalt);
  return timingSafeEqualStr(hash, company.securityPasswordHash || '');
}

/**
 * Validates and compresses a PNG/JPG/WebP logo image into a compact data URL
 * (max 200x200 px, <= 160 KB base64) safe for company headers & invoices.
 */
export async function compressLogoFile(file: File): Promise<string> {
  if (!ALLOWED_LOGO_TYPES.has(file.type)) {
    throw new Error('Only PNG, JPG, or WebP image files are allowed for the company logo.');
  }
  if (file.size > MAX_RAW_FILE_BYTES) {
    throw new Error('Logo image must be smaller than 5 MB.');
  }

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Invalid or corrupted image file.'));
    el.src = rawDataUrl;
  });

  const maxSide = 200;
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
  const w = Math.max(1, Math.round((img.naturalWidth || maxSide) * scale));
  const h = Math.max(1, Math.round((img.naturalHeight || maxSide) * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is unavailable in this browser.');
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);

  // Prefer WebP for compact transparent logos; fallback to PNG / JPEG
  let out = canvas.toDataURL('image/webp', 0.85);
  if (!SAFE_DATA_URL_RE.test(out) || out.length > MAX_LOGO_DATA_URL_LENGTH) {
    out = canvas.toDataURL('image/png');
  }
  if (out.length > MAX_LOGO_DATA_URL_LENGTH) {
    // Flatten onto white background and encode as JPEG for dense photos
    ctx.globalCompositeOperation = 'destination-over';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    out = canvas.toDataURL('image/jpeg', 0.78);
  }
  if (!SAFE_DATA_URL_RE.test(out) || out.length > MAX_LOGO_DATA_URL_LENGTH) {
    throw new Error('Could not compress logo small enough. Please choose a simpler PNG or JPG logo.');
  }

  return out;
}
