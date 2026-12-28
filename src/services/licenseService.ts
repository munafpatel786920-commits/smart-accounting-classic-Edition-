import {
  createUserWithEmailAndPassword,
  deleteUser,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import { makeSafeId, todayIso } from '../utils/money';

export const SUPER_ADMIN_EMAIL = 'patelmunaf90@gmail.com';
const FIREBASE_PROVIDERS_URL =
  'https://console.firebase.google.com/project/inspired-stratum-652jj/authentication/providers';
const FIREBASE_USERS_URL =
  'https://console.firebase.google.com/project/inspired-stratum-652jj/authentication/users';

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
  activationKey?: string;
}

export type LoginResponse =
  | { role: 'customer'; user: LicensedUserProfile }
  | { role: 'super_admin'; admin: { email: string } };

export function isSuperAdminEmail(value: string): boolean {
  return value.trim().toLowerCase() === SUPER_ADMIN_EMAIL;
}

export function isEmailPasswordDisabledError(err: unknown): boolean {
  const code = (err as { code?: string })?.code || '';
  const msg = err instanceof Error ? err.message : String(err || '');
  return code === 'auth/operation-not-allowed' || msg.includes('operation-not-allowed');
}

export function getFirebaseProvidersUrl(): string {
  return FIREBASE_PROVIDERS_URL;
}

export function getFirebaseUsersUrl(): string {
  return FIREBASE_USERS_URL;
}

export function toFirebaseAuthEmail(userId: string): string {
  const clean = userId.trim().toLowerCase();
  if (clean.includes('@')) return clean;
  const safe = clean.replace(/[^a-z0-9._-]/g, '');
  if (safe.length < 3) {
    throw new Error('Login ID must be at least 3 characters (letters, numbers, dot, underscore, hyphen).');
  }
  return `${safe}@license.smartaccounting.app`;
}

export function normalizeActivationKey(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '-')
    .replace(/[^A-Z0-9_-]/g, '');
}

function generateActivationKey(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  const chars = Array.from(bytes, (b) => alphabet[b % alphabet.length]);
  return `SA-${chars.slice(0, 4).join('')}-${chars.slice(4, 8).join('')}-${chars.slice(8, 12).join('')}`;
}

function tsToIso(val: unknown): string {
  if (!val) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'object' && val !== null && 'toDate' in val) {
    const d = (val as { toDate: () => Date }).toDate();
    return d.toISOString();
  }
  return '';
}

function formatAuthError(err: unknown, context: 'login' | 'activate' | 'admin_login' | 'admin_setup'): Error {
  const code = (err as { code?: string })?.code || '';
  if (code === 'auth/operation-not-allowed') {
    const tagged = new Error(
      'Firebase Email/Password login is not enabled yet. Enable "Email/Password" in Firebase Console -> Authentication -> Sign-in method.'
    ) as Error & { code?: string };
    tagged.code = 'auth/operation-not-allowed';
    return tagged;
  }
  if (code === 'auth/email-already-in-use') {
    if (context === 'admin_setup') {
      return new Error(
        'Super Admin account already exists in Firebase. Switch to "Sign In" and enter your password (or click Forgot Password).'
      );
    }
    return new Error('This Login ID is already registered. Please choose another Login ID.');
  }
  if (code === 'auth/weak-password') {
    return new Error('Password must be at least 6 characters.');
  }
  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found'
  ) {
    if (context === 'admin_login') {
      return new Error(
        'Incorrect password, or First-Time Super Admin password has not been set up yet.'
      );
    }
    return new Error('Invalid Login ID or Password.');
  }
  if (code === 'auth/too-many-requests') {
    return new Error('Too many failed attempts. Please wait a few minutes and try again.');
  }
  if (code === 'auth/network-request-failed') {
    return new Error('Network error while connecting to Google Firebase. Please check your internet connection.');
  }
  return err instanceof Error ? err : new Error(String(err || 'Authentication failed.'));
}

export async function validateActiveLicenseForUid(uid: string): Promise<LicensedUserProfile | null> {
  const existing = pendingLicenseChecks.get(uid);
  if (existing) return existing;

  const task = (async (): Promise<LicensedUserProfile | null> => {
    const userPath = `users/${uid}`;
    let userData: Record<string, unknown> | undefined;
    try {
      const snap = await getDoc(doc(db, 'users', uid));
      if (!snap.exists()) return null;
      userData = snap.data() as Record<string, unknown>;
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, userPath);
    }

    const activationKey = typeof userData?.activationKey === 'string' ? userData.activationKey : '';
    if (!activationKey) return null;

    const codePath = `activation_codes/${activationKey}`;
    try {
      const codeSnap = await getDoc(doc(db, 'activation_codes', activationKey));
      if (!codeSnap.exists()) {
        throw new Error('License record not found. Contact administrator.');
      }
      const codeData = codeSnap.data() as Record<string, unknown>;
      const claimedByUid = typeof codeData.claimedByUid === 'string' ? codeData.claimedByUid : '';
      const status = String(codeData.status || 'pending');
      const expiresAt = typeof codeData.expiresAt === 'string' ? codeData.expiresAt : '';

      if (claimedByUid !== uid || status === 'pending') {
        throw new Error('License activation was reset by administrator. Please re-activate with your new key.');
      }
      if (status === 'suspended') {
        throw new Error('Your license access has been suspended by administrator.');
      }
      if (expiresAt && expiresAt < todayIso()) {
        throw new Error(`Your license expired on ${expiresAt}. Contact administrator to renew.`);
      }

      return {
        id: String(codeData.licenseId || userData?.licenseId || uid),
        userId: String(codeData.userId || userData?.userId || uid),
        customerName: String(codeData.customerName || userData?.customerName || 'Licensed Customer'),
        contactEmail: String(userData?.email || ''),
        planName: String(codeData.planName || userData?.planName || 'Classic Pro'),
        maxCompanies: Number(codeData.maxCompanies ?? userData?.maxCompanies ?? 5),
        allowCustomDates: Boolean(codeData.allowCustomDates ?? userData?.allowCustomDates ?? true),
        expiresAt,
        activationKey,
      };
    } catch (err) {
      if (err instanceof Error && !err.message.startsWith('{') && !err.message.includes('Missing or insufficient permissions')) {
        throw err;
      }
      const code = (err as { code?: string })?.code || '';
      if (code === 'permission-denied' || String(err).includes('Missing or insufficient permissions')) {
        throw new Error('License activation is no longer active for this Login ID. Contact administrator.');
      }
      handleFirestoreError(err, OperationType.GET, codePath);
    }
  })();

  pendingLicenseChecks.set(uid, task);
  try {
    return await task;
  } finally {
    if (pendingLicenseChecks.get(uid) === task) {
      pendingLicenseChecks.delete(uid);
    }
  }
}

let activationInProgress = false;
const pendingLicenseChecks = new Map<string, Promise<LicensedUserProfile | null>>();

export function isActivationInProgress(): boolean {
  return activationInProgress;
}

// --- Customer Activation & Auth ---
export async function activateLicense(payload: {
  activationKey: string;
  userId: string;
  password: string;
  retypePassword: string;
}): Promise<{ activated: boolean; userId: string; customerName: string; planName: string }> {
  const codeId = normalizeActivationKey(payload.activationKey);
  const cleanId = payload.userId.trim();

  if (codeId.length < 6) {
    throw new Error('Please enter a valid Activation Key.');
  }
  if (!/^[a-zA-Z0-9_.@-]{3,64}$/.test(cleanId)) {
    throw new Error('Login ID must be 3-64 characters (letters, numbers, ., _, -, @).');
  }
  if (isSuperAdminEmail(cleanId)) {
    throw new Error('This email is reserved for Super Admin.');
  }
  if (payload.password.length < 6) {
    throw new Error('Password must be at least 6 characters.');
  }
  if (payload.password !== payload.retypePassword) {
    throw new Error('Password and Retype Password do not match.');
  }

  const loginEmail = toFirebaseAuthEmail(cleanId);
  activationInProgress = true;
  let cred: Awaited<ReturnType<typeof createUserWithEmailAndPassword>> | null = null;
  let createdFreshAuthUser = false;

  const rollbackAuth = async () => {
    try {
      if (createdFreshAuthUser && cred?.user) {
        await deleteUser(cred.user);
      } else {
        await signOut(auth).catch(() => {});
      }
    } catch {
      await signOut(auth).catch(() => {});
    }
  };

  try {
    try {
      cred = await createUserWithEmailAndPassword(auth, loginEmail, payload.password);
      createdFreshAuthUser = true;
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/email-already-in-use') {
        try {
          const signedIn = await signInWithEmailAndPassword(auth, loginEmail, payload.password);
          const existingProfile = await getDoc(doc(db, 'users', signedIn.user.uid)).catch(() => null);
          const prevKey = existingProfile?.exists() ? String(existingProfile.data()?.activationKey || '') : '';
          if (prevKey) {
            let prevStillActiveForUser = false;
            try {
              const prevCodeSnap = await getDoc(doc(db, 'activation_codes', prevKey));
              if (prevCodeSnap.exists()) {
                const pd = prevCodeSnap.data() as Record<string, unknown>;
                prevStillActiveForUser = pd.status !== 'pending' && pd.claimedByUid === signedIn.user.uid;
              }
            } catch {
              // Deleted or unclaimed activation code permits re-activation with a new key
            }
            if (prevStillActiveForUser) {
              await signOut(auth).catch(() => {});
              throw new Error('This Login ID is already registered with a license. Please use License Login instead.');
            }
          }
          cred = signedIn;
          createdFreshAuthUser = false;
        } catch (recoverErr) {
          if (recoverErr instanceof Error && recoverErr.message.includes('already registered')) {
            throw recoverErr;
          }
          throw new Error('This Login ID is already registered. Please enter its current password or choose another Login ID.');
        }
      } else {
        throw formatAuthError(err, 'activate');
      }
    }

    const codeRef = doc(db, 'activation_codes', codeId);
    let snap;
    try {
      snap = await getDoc(codeRef);
    } catch (err) {
      await rollbackAuth();
      const errCode = (err as { code?: string })?.code || '';
      if (errCode === 'permission-denied') {
        throw new Error('Invalid, already used, or suspended Activation Key.');
      }
      throw err;
    }

    if (!snap.exists()) {
      await rollbackAuth();
      throw new Error('Invalid Activation Key. Please check the key from your administrator.');
    }

    const codeData = snap.data() as Record<string, unknown>;
    const status = String(codeData.status || 'pending');
    const expiresAt = typeof codeData.expiresAt === 'string' ? codeData.expiresAt : '';
    if (status !== 'pending') {
      await rollbackAuth();
      throw new Error(
        status === 'suspended'
          ? 'This Activation Key is suspended.'
          : 'This Activation Key has already been activated.'
      );
    }
    if (expiresAt && expiresAt < todayIso()) {
      await rollbackAuth();
      throw new Error(`This license key expired on ${expiresAt}.`);
    }

    const customerName = String(codeData.customerName || 'Customer').slice(0, 120);
    const planName = String(codeData.planName || 'Classic Pro').slice(0, 60);
    const maxCompanies = Math.max(1, Math.min(1000, Math.trunc(Number(codeData.maxCompanies) || 5)));
    const allowCustomDates = Boolean(codeData.allowCustomDates);
    const licenseId = String(codeData.licenseId || codeId);

    await updateProfile(cred.user, { displayName: customerName }).catch(() => {});

    const userRef = doc(db, 'users', cred.user.uid);
    const existingUserSnap = await getDoc(userRef).catch(() => null);

    const batch = writeBatch(db);
    batch.update(codeRef, {
      status: 'active',
      claimedByUid: cred.user.uid,
      userId: cleanId.slice(0, 64),
      loginEmail: loginEmail.slice(0, 180),
      activatedAt: new Date().toISOString(),
      updatedAt: serverTimestamp(),
    });

    if (existingUserSnap?.exists()) {
      batch.update(userRef, {
        displayName: customerName,
        email: loginEmail.slice(0, 180),
        userId: cleanId.slice(0, 64),
        licenseId,
        activationKey: codeId,
        customerName,
        planName,
        maxCompanies,
        allowCustomDates,
        expiresAt: expiresAt.slice(0, 12),
        licenseStatus: 'active',
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(userRef, {
        uid: cred.user.uid,
        displayName: customerName,
        email: loginEmail.slice(0, 180),
        userId: cleanId.slice(0, 64),
        licenseId,
        activationKey: codeId,
        customerName,
        planName,
        maxCompanies,
        allowCustomDates,
        expiresAt: expiresAt.slice(0, 12),
        licenseStatus: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    try {
      await batch.commit();
    } catch (commitErr) {
      await rollbackAuth();
      const errCode = (commitErr as { code?: string })?.code || '';
      if (errCode === 'permission-denied') {
        throw new Error('Could not complete license activation (permission denied). Check that the key is pending and try again.');
      }
      throw commitErr;
    }

    await signOut(auth).catch(() => {});
    return {
      activated: true,
      userId: cleanId,
      customerName,
      planName,
    };
  } catch (err) {
    if (cred?.user && auth.currentUser?.uid === cred.user.uid) {
      await rollbackAuth();
    }
    throw err instanceof Error ? err : new Error('License activation failed.');
  } finally {
    activationInProgress = false;
  }
}

async function ensureSuperAdminUserDoc(uid: string): Promise<void> {
  try {
    const userRef = doc(db, 'users', uid);
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      await setDoc(userRef, {
        uid,
        displayName: 'Super Admin',
        email: SUPER_ADMIN_EMAIL,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch {
    // Non-blocking profile write
  }
}

async function signInOrAutoSetupSuperAdmin(password: string): Promise<{ admin: { email: string } }> {
  try {
    const cred = await signInWithEmailAndPassword(auth, SUPER_ADMIN_EMAIL, password);
    void ensureSuperAdminUserDoc(cred.user.uid);
    return { admin: { email: SUPER_ADMIN_EMAIL } };
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    const maybeNotCreatedYet =
      code === 'auth/invalid-credential' ||
      code === 'auth/wrong-password' ||
      code === 'auth/user-not-found';

    if (maybeNotCreatedYet) {
      if (password.length < 6) {
        throw new Error('Super Admin password must be at least 6 characters.');
      }
      try {
        const created = await createUserWithEmailAndPassword(auth, SUPER_ADMIN_EMAIL, password);
        await updateProfile(created.user, { displayName: 'Super Admin' }).catch(() => {});
        await ensureSuperAdminUserDoc(created.user.uid);
        return { admin: { email: SUPER_ADMIN_EMAIL } };
      } catch (createErr) {
        const createCode = (createErr as { code?: string })?.code || '';
        if (createCode === 'auth/email-already-in-use') {
          throw new Error(
            `${SUPER_ADMIN_EMAIL} is already registered in Firebase (wrong password, or created earlier via Google Sign-In without a password). Click "Forgot Password? Reset via Email" below to set your password via email link.`
          );
        }
        throw formatAuthError(createErr, 'admin_login');
      }
    }

    throw formatAuthError(err, 'admin_login');
  }
}

export async function loginWithLicense(payload: {
  userId: string;
  password: string;
}): Promise<LoginResponse> {
  const cleanId = payload.userId.trim();
  if (!cleanId || !payload.password) {
    throw new Error('Please enter both Login ID and Password.');
  }

  if (isSuperAdminEmail(cleanId)) {
    const adminRes = await signInOrAutoSetupSuperAdmin(payload.password);
    return { role: 'super_admin', admin: adminRes.admin };
  }

  const loginEmail = toFirebaseAuthEmail(cleanId);
  let cred;
  try {
    cred = await signInWithEmailAndPassword(auth, loginEmail, payload.password);
  } catch (err) {
    throw formatAuthError(err, 'login');
  }

  try {
    const profile = await validateActiveLicenseForUid(cred.user.uid);
    if (!profile) {
      await signOut(auth);
      throw new Error('No active license found for this Login ID. Please activate a license first.');
    }
    return { role: 'customer', user: profile };
  } catch (err) {
    await signOut(auth).catch(() => {});
    throw err instanceof Error ? err : new Error('License verification failed.');
  }
}

// --- Super Admin Firebase Auth & Firestore License Management ---
export async function loginSuperAdmin(payload: {
  email: string;
  password: string;
}): Promise<{ admin: { email: string } }> {
  const cleanEmail = payload.email.trim().toLowerCase();
  if (!isSuperAdminEmail(cleanEmail)) {
    throw new Error(`Only the authorized Super Admin (${SUPER_ADMIN_EMAIL}) can sign in here.`);
  }
  return signInOrAutoSetupSuperAdmin(payload.password);
}

export async function claimSuperAdmin(payload: {
  email: string;
  password: string;
  retypePassword: string;
}): Promise<{ admin: { email: string } }> {
  const cleanEmail = payload.email.trim().toLowerCase();
  if (!isSuperAdminEmail(cleanEmail)) {
    throw new Error(`Only ${SUPER_ADMIN_EMAIL} is authorized for Super Admin setup.`);
  }
  if (payload.password.length < 6) {
    throw new Error('Super Admin password must be at least 6 characters.');
  }
  if (payload.password !== payload.retypePassword) {
    throw new Error('Password and Retype Password do not match.');
  }

  let cred;
  try {
    cred = await createUserWithEmailAndPassword(auth, SUPER_ADMIN_EMAIL, payload.password);
  } catch (err) {
    throw formatAuthError(err, 'admin_setup');
  }

  await updateProfile(cred.user, { displayName: 'Super Admin' }).catch(() => {});
  try {
    const userRef = doc(db, 'users', cred.user.uid);
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      await setDoc(userRef, {
        uid: cred.user.uid,
        displayName: 'Super Admin',
        email: SUPER_ADMIN_EMAIL,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch {
    // Non-blocking profile write
  }

  return { admin: { email: SUPER_ADMIN_EMAIL } };
}

export async function sendSuperAdminPasswordReset(email: string): Promise<void> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail.includes('@')) {
    throw new Error('Enter a valid email address to receive a password reset link.');
  }
  try {
    await sendPasswordResetEmail(auth, cleanEmail);
  } catch (err) {
    throw formatAuthError(err, 'admin_login');
  }
}

export async function listCustomerLicenses(): Promise<CustomerLicenseInfo[]> {
  if (!auth.currentUser || !isSuperAdminEmail(auth.currentUser.email || '')) {
    throw new Error('Super Admin sign-in required.');
  }
  try {
    const [licSnap, codeSnap] = await Promise.all([
      getDocs(query(collection(db, 'licenses'), limit(200))),
      getDocs(query(collection(db, 'activation_codes'), limit(200))),
    ]);

    const codeById = new Map<string, Record<string, unknown>>();
    for (const d of codeSnap.docs) {
      codeById.set(d.id, d.data() as Record<string, unknown>);
    }

    const today = todayIso();
    return licSnap.docs
      .map((d) => {
        const data = d.data() as Record<string, unknown>;
        const activationKey = String(data.activationKey || '');
        const codeData = codeById.get(activationKey);
        const status = (String(codeData?.status || data.status || 'pending') as LicenseStatus);
        const expiresAt = String(data.expiresAt || '');
        const isExpired = Boolean(expiresAt && expiresAt < today);
        return {
          id: d.id,
          activationKey,
          customerName: String(data.customerName || ''),
          contactEmail: String(data.contactEmail || ''),
          contactPhone: String(data.contactPhone || ''),
          planName: String(data.planName || 'Classic Pro'),
          maxCompanies: Number(data.maxCompanies || 5),
          allowCustomDates: Boolean(data.allowCustomDates ?? true),
          status,
          isExpired,
          expiresAt,
          userId: String(codeData?.userId || ''),
          notes: String(data.notes || ''),
          companiesCount: 0,
          createdAt: tsToIso(data.createdAt),
          updatedAt: tsToIso(data.updatedAt),
          activatedAt: String(codeData?.activatedAt || ''),
          lastLoginAt: '',
        };
      })
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'licenses');
  }
}

export async function createCustomerLicense(payload: {
  customerName: string;
  contactEmail?: string;
  contactPhone?: string;
  planName: string;
  maxCompanies: number;
  allowCustomDates: boolean;
  expiresAt: string;
  notes?: string;
  activationKey?: string;
}): Promise<CustomerLicenseInfo> {
  if (!auth.currentUser || !isSuperAdminEmail(auth.currentUser.email || '')) {
    throw new Error('Super Admin sign-in required.');
  }

  const customerName = payload.customerName.trim().slice(0, 120);
  if (!customerName) {
    throw new Error('Customer / Business Name is required.');
  }

  const activationKey = payload.activationKey
    ? normalizeActivationKey(payload.activationKey)
    : generateActivationKey();
  if (activationKey.length < 6 || activationKey.length > 64) {
    throw new Error('Activation Key must be 6-64 characters (letters, numbers, hyphen, underscore).');
  }

  try {
    const existingCode = await getDoc(doc(db, 'activation_codes', activationKey));
    if (existingCode.exists()) {
      throw new Error(`Activation Key "${activationKey}" already exists. Choose a different key.`);
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('already exists')) throw err;
    handleFirestoreError(err, OperationType.GET, `activation_codes/${activationKey}`);
  }

  const licenseId = makeSafeId('lic');
  const maxCompanies = Math.max(1, Math.min(1000, Math.trunc(Number(payload.maxCompanies) || 5)));
  const planName = (payload.planName || 'Classic Pro').trim().slice(0, 60);
  const expiresAt = (payload.expiresAt || '').trim().slice(0, 12);
  const contactEmail = (payload.contactEmail || '').trim().slice(0, 160);
  const contactPhone = (payload.contactPhone || '').trim().slice(0, 40);
  const notes = (payload.notes || '').trim().slice(0, 400);

  const batch = writeBatch(db);
  batch.set(doc(db, 'licenses', licenseId), {
    id: licenseId,
    activationKey,
    customerName,
    contactEmail,
    contactPhone,
    planName,
    maxCompanies,
    allowCustomDates: Boolean(payload.allowCustomDates),
    status: 'pending',
    expiresAt,
    notes,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'activation_codes', activationKey), {
    id: activationKey,
    licenseId,
    customerName,
    planName,
    maxCompanies,
    allowCustomDates: Boolean(payload.allowCustomDates),
    status: 'pending',
    expiresAt,
    claimedByUid: '',
    userId: '',
    loginEmail: '',
    activatedAt: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `licenses/${licenseId}`);
  }

  const nowIso = new Date().toISOString();
  const today = todayIso();
  return {
    id: licenseId,
    activationKey,
    customerName,
    contactEmail,
    contactPhone,
    planName,
    maxCompanies,
    allowCustomDates: Boolean(payload.allowCustomDates),
    status: 'pending',
    isExpired: Boolean(expiresAt && expiresAt < today),
    expiresAt,
    userId: '',
    notes,
    companiesCount: 0,
    createdAt: nowIso,
    updatedAt: nowIso,
    activatedAt: '',
    lastLoginAt: '',
  };
}

export async function updateCustomerLicense(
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
  if (!auth.currentUser || !isSuperAdminEmail(auth.currentUser.email || '')) {
    throw new Error('Super Admin sign-in required.');
  }

  const licRef = doc(db, 'licenses', id);
  let licData: Record<string, unknown>;
  try {
    const licSnap = await getDoc(licRef);
    if (!licSnap.exists()) throw new Error('License not found.');
    licData = licSnap.data() as Record<string, unknown>;
  } catch (err) {
    if (err instanceof Error && err.message === 'License not found.') throw err;
    handleFirestoreError(err, OperationType.GET, `licenses/${id}`);
  }

  const oldKey = String(licData.activationKey || '');
  let existingCodeData: Record<string, unknown> | undefined;
  if (oldKey) {
    try {
      const codeSnap = await getDoc(doc(db, 'activation_codes', oldKey));
      if (codeSnap.exists()) existingCodeData = codeSnap.data() as Record<string, unknown>;
    } catch {
      // ignore if missing
    }
  }

  const nextKey = payload.regenerateKey ? generateActivationKey() : oldKey;
  const customerName = (payload.customerName ?? String(licData.customerName || '')).trim().slice(0, 120);
  const contactEmail = (payload.contactEmail ?? String(licData.contactEmail || '')).trim().slice(0, 160);
  const contactPhone = (payload.contactPhone ?? String(licData.contactPhone || '')).trim().slice(0, 40);
  const planName = (payload.planName ?? String(licData.planName || 'Classic Pro')).trim().slice(0, 60);
  const maxCompanies = Math.max(
    1,
    Math.min(1000, Math.trunc(Number(payload.maxCompanies ?? licData.maxCompanies ?? 5)))
  );
  const allowCustomDates = Boolean(payload.allowCustomDates ?? licData.allowCustomDates ?? true);
  const expiresAt = (payload.expiresAt ?? String(licData.expiresAt || '')).trim().slice(0, 12);
  const notes = (payload.notes ?? String(licData.notes || '')).trim().slice(0, 400);

  const resetActivation = Boolean(payload.resetActivation);
  const currentClaimedUid = resetActivation ? '' : String(existingCodeData?.claimedByUid || '');
  const currentUserId = resetActivation ? '' : String(existingCodeData?.userId || '');
  const currentLoginEmail = resetActivation ? '' : String(existingCodeData?.loginEmail || '');
  const currentActivatedAt = resetActivation ? '' : String(existingCodeData?.activatedAt || '');

  const nextStatus: LicenseStatus = resetActivation
    ? 'pending'
    : payload.status ||
      (currentClaimedUid
        ? ((existingCodeData?.status as LicenseStatus) || 'active')
        : ((licData.status as LicenseStatus) || 'pending'));

  const batch = writeBatch(db);
  batch.update(licRef, {
    activationKey: nextKey,
    customerName,
    contactEmail,
    contactPhone,
    planName,
    maxCompanies,
    allowCustomDates,
    status: nextStatus,
    expiresAt,
    notes,
    updatedAt: serverTimestamp(),
  });

  if (payload.regenerateKey && oldKey && oldKey !== nextKey && existingCodeData) {
    batch.delete(doc(db, 'activation_codes', oldKey));
    batch.set(doc(db, 'activation_codes', nextKey), {
      id: nextKey,
      licenseId: id,
      customerName,
      planName,
      maxCompanies,
      allowCustomDates,
      status: nextStatus,
      expiresAt,
      claimedByUid: currentClaimedUid,
      userId: currentUserId,
      loginEmail: currentLoginEmail,
      activatedAt: currentActivatedAt,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } else if (nextKey) {
    if (existingCodeData) {
      batch.update(doc(db, 'activation_codes', nextKey), {
        customerName,
        planName,
        maxCompanies,
        allowCustomDates,
        status: nextStatus,
        expiresAt,
        claimedByUid: currentClaimedUid,
        userId: currentUserId,
        loginEmail: currentLoginEmail,
        activatedAt: currentActivatedAt,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(doc(db, 'activation_codes', nextKey), {
        id: nextKey,
        licenseId: id,
        customerName,
        planName,
        maxCompanies,
        allowCustomDates,
        status: nextStatus,
        expiresAt,
        claimedByUid: currentClaimedUid,
        userId: currentUserId,
        loginEmail: currentLoginEmail,
        activatedAt: currentActivatedAt,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `licenses/${id}`);
  }

  const today = todayIso();
  return {
    id,
    activationKey: nextKey,
    customerName,
    contactEmail,
    contactPhone,
    planName,
    maxCompanies,
    allowCustomDates,
    status: nextStatus,
    isExpired: Boolean(expiresAt && expiresAt < today),
    expiresAt,
    userId: currentUserId,
    notes,
    companiesCount: 0,
    createdAt: tsToIso(licData.createdAt),
    updatedAt: new Date().toISOString(),
    activatedAt: currentActivatedAt,
    lastLoginAt: '',
  };
}

export async function deleteCustomerLicense(id: string): Promise<void> {
  if (!auth.currentUser || !isSuperAdminEmail(auth.currentUser.email || '')) {
    throw new Error('Super Admin sign-in required.');
  }
  const licRef = doc(db, 'licenses', id);
  try {
    const licSnap = await getDoc(licRef);
    const key = licSnap.exists() ? String((licSnap.data() as Record<string, unknown>).activationKey || '') : '';
    const batch = writeBatch(db);
    batch.delete(licRef);
    if (key) {
      batch.delete(doc(db, 'activation_codes', key));
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `licenses/${id}`);
  }
}

export interface SignedOfflineKeyResult {
  shortKey: string;
  offlineKey: string;
  publicKeyPem: string;
  ephemeral: boolean;
}

export async function issueSignedOfflineKey(lic: CustomerLicenseInfo): Promise<SignedOfflineKeyResult> {
  if (!auth.currentUser || !isSuperAdminEmail(auth.currentUser.email || '')) {
    throw new Error('Super Admin sign-in required to generate Offline Activation Keys.');
  }
  const idToken = await auth.currentUser.getIdToken();
  const res = await fetch('/api/super-admin/offline-key', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      licenseId: lic.id,
      activationKey: lic.activationKey,
      customerName: lic.customerName,
      planName: lic.planName,
      maxCompanies: lic.maxCompanies,
      allowCustomDates: lic.allowCustomDates,
      expiresAt: lic.expiresAt || '',
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    error?: string;
    shortKey?: string;
    offlineKey?: string;
    publicKeyPem?: string;
    ephemeral?: boolean;
  };
  if (!res.ok || !data.offlineKey || !data.publicKeyPem) {
    throw new Error(data.error || 'Failed to generate signed Offline Activation Key.');
  }
  return {
    shortKey: data.shortKey || lic.activationKey,
    offlineKey: data.offlineKey,
    publicKeyPem: data.publicKeyPem,
    ephemeral: Boolean(data.ephemeral),
  };
}

