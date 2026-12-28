import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  enterAppFullscreen,
  exitAppFullscreen,
  isAppFullscreen,
  subscribeAppFullscreen,
} from '../utils/keyboard';
import {
  ArrowLeft,
  Ban,
  Check,
  CheckCircle2,
  Copy,
  Download,
  KeyRound,
  LogOut,
  Mail,
  Maximize2,
  MessageCircle,
  Minimize2,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { BrandMark } from './BrandMark';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { auth } from '../firebase';
import {
  claimSuperAdmin,
  createCustomerLicense,
  deleteCustomerLicense,
  getFirebaseProvidersUrl,
  getFirebaseUsersUrl,
  isEmailPasswordDisabledError,
  issueSignedOfflineKey,
  isSuperAdminEmail,
  listCustomerLicenses,
  loginSuperAdmin,
  sendSuperAdminPasswordReset,
  SUPER_ADMIN_EMAIL,
  updateCustomerLicense,
  type CustomerLicenseInfo,
} from '../services/licenseService';
import { cacheOfflinePublicKey, downloadOfflineLicenseFile } from '../utils/offlineLicense';
import { formatDateDisplay } from '../utils/money';

interface SuperAdminPanelProps {
  onBack: () => void;
  onOpenWorkspace?: () => void;
  initialNotice?: string;
  initialAuthMode?: 'signin' | 'setup';
}

function addDaysIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function normalizeWhatsAppDigits(phone: string): string {
  let digits = phone.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 11 && digits.startsWith('0')) {
    digits = `91${digits.slice(1)}`;
  } else if (digits.length === 10) {
    digits = `91${digits}`;
  }
  return digits;
}

function buildWhatsAppKeyLink(lic: CustomerLicenseInfo): string {
  const digits = normalizeWhatsAppDigits(lic.contactPhone || '');
  const validity = lic.expiresAt ? formatDateDisplay(lic.expiresAt) : 'Lifetime';
  const appUrl = typeof window !== 'undefined' ? window.location.origin : '';
  const lines = [
    `*Smart Accounting (Classic Edition)*`,
    `Hello ${lic.customerName},`,
    `Your software license has been issued.`,
    ``,
    `*Activation Key:* ${lic.activationKey}`,
    `*Plan:* ${lic.planName} (Max ${lic.maxCompanies} Companies)`,
    `*Validity:* ${validity}`,
    ...(lic.userId
      ? [`*Login ID:* ${lic.userId}`, `Open the app and sign in via Workspace Access -> License Login.`]
      : [
          `*How to Activate:*`,
          `1. Open Smart Accounting`,
          `2. Click "Activate New License"`,
          `3. Enter the Activation Key above and create your Login ID & Password`,
        ]),
    ...(appUrl ? [`App Link: ${appUrl}`] : []),
  ];
  const encoded = encodeURIComponent(lines.join('\n'));
  return digits ? `https://wa.me/${digits}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

function buildWhatsAppOfflineKeyLink(lic: CustomerLicenseInfo, shortKey: string): string {
  const digits = normalizeWhatsAppDigits(lic.contactPhone || '');
  const validity = lic.expiresAt ? formatDateDisplay(lic.expiresAt) : 'Lifetime';
  const lines = [
    `*Smart Accounting (Classic Edition) — Offline License*`,
    `Hello ${lic.customerName},`,
    `Your Offline Activation Key is ready:`,
    ``,
    `*Activation Key:* ${shortKey}`,
    `*Plan:* ${lic.planName} (Max ${lic.maxCompanies} Companies)`,
    `*Validity:* ${validity}`,
    ``,
    `*How to Activate Offline:*`,
    `1. Open Smart Accounting`,
    `2. Click "Activate New License"`,
    `3. Enter the Activation Key above (or import the .lic file)`,
    `4. Create your Login ID & Password — then use offline anytime!`,
  ];
  const encoded = encodeURIComponent(lines.join('\n'));
  return digits ? `https://wa.me/${digits}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

export function SuperAdminPanel({
  onBack,
  onOpenWorkspace,
  initialNotice = '',
  initialAuthMode = 'signin',
}: SuperAdminPanelProps) {
  const [authMode, setAuthMode] = useState<'signin' | 'setup'>(initialAuthMode);
  const [isAdminSignedIn, setIsAdminSignedIn] = useState<boolean>(() =>
    Boolean(auth.currentUser && isSuperAdminEmail(auth.currentUser.email || ''))
  );
  const [adminEmail, setAdminEmail] = useState(SUPER_ADMIN_EMAIL);
  const [password, setPassword] = useState('');
  const [retypePassword, setRetypePassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [authNotice, setAuthNotice] = useState(initialNotice);
  const [showAuthProviderHelp, setShowAuthProviderHelp] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);

  const [licenses, setLicenses] = useState<CustomerLicenseInfo[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [panelError, setPanelError] = useState('');
  const [panelNotice, setPanelNotice] = useState('');
  const [copiedKeyId, setCopiedKeyId] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [filterTab, setFilterTab] = useState<'all' | 'active' | 'pending' | 'suspended' | 'expired'>('all');

  // New Customer License form
  const [customerName, setCustomerName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [planName, setPlanName] = useState('Classic Pro');
  const [maxCompanies, setMaxCompanies] = useState('5');
  const [expiresAt, setExpiresAt] = useState(() => addDaysIso(365));
  const [allowCustomDates, setAllowCustomDates] = useState(true);
  const [customKey, setCustomKey] = useState('');
  const [notes, setNotes] = useState('');
  const [creating, setCreating] = useState(false);
  const [lastIssued, setLastIssued] = useState<CustomerLicenseInfo | null>(null);

  // Edit modal state
  const [editing, setEditing] = useState<CustomerLicenseInfo | null>(null);
  const [editCustomerName, setEditCustomerName] = useState('');
  const [editContactPhone, setEditContactPhone] = useState('');
  const [editPlan, setEditPlan] = useState('Classic Pro');
  const [editMaxCompanies, setEditMaxCompanies] = useState('5');
  const [editExpiresAt, setEditExpiresAt] = useState('');
  const [editAllowCustomDates, setEditAllowCustomDates] = useState(true);
  const [editNotes, setEditNotes] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // Offline key modal state
  const [offlineModal, setOfflineModal] = useState<{
    lic: CustomerLicenseInfo;
    offlineKey: string;
    publicKeyPem: string;
    ephemeral: boolean;
  } | null>(null);
  const [generatingOfflineForId, setGeneratingOfflineForId] = useState<string | null>(null);
  const [copiedOffline, setCopiedOffline] = useState(false);
  const [copiedPubKey, setCopiedPubKey] = useState(false);
  const [showPublicKeyBox, setShowPublicKeyBox] = useState(false);

  const [isFullscreen, setIsFullscreen] = useState<boolean>(() => isAppFullscreen());

  useEffect(() => {
    setIsFullscreen(isAppFullscreen());
    return subscribeAppFullscreen(() => {
      setIsFullscreen(isAppFullscreen());
    });
  }, []);

  useEffect(() => {
    return onAuthStateChanged(auth, (u) => {
      setIsAdminSignedIn(Boolean(u && isSuperAdminEmail(u.email || '')));
    });
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (!isAppFullscreen()) {
        await enterAppFullscreen();
      } else {
        await exitAppFullscreen();
      }
    } catch {
      // ignore iframe restrictions
    }
  };

  const loadLicenses = useCallback(async () => {
    setLoadingList(true);
    setPanelError('');
    try {
      const rows = await listCustomerLicenses();
      setLicenses(rows);
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'Failed to load licenses from Firebase.');
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    if (isAdminSignedIn) {
      void loadLicenses();
    }
  }, [isAdminSignedIn, loadLicenses]);

  const handleAuthSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setAuthNotice('');
    setShowAuthProviderHelp(false);
    setAuthBusy(true);
    try {
      if (authMode === 'setup') {
        await claimSuperAdmin({
          email: adminEmail.trim(),
          password,
          retypePassword,
        });
        setPassword('');
        setRetypePassword('');
        setIsAdminSignedIn(true);
      } else {
        await loginSuperAdmin({
          email: adminEmail.trim(),
          password,
        });
        setPassword('');
        setIsAdminSignedIn(true);
      }
    } catch (err) {
      setShowAuthProviderHelp(isEmailPasswordDisabledError(err));
      setAuthError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleForgotPassword = async () => {
    setAuthError('');
    setAuthNotice('');
    setShowAuthProviderHelp(false);
    setAuthBusy(true);
    try {
      await sendSuperAdminPasswordReset(adminEmail.trim());
      setAuthNotice(`Password reset email sent to ${adminEmail.trim()}. Check your inbox/spam folder.`);
    } catch (err) {
      setShowAuthProviderHelp(isEmailPasswordDisabledError(err));
      setAuthError(err instanceof Error ? err.message : 'Unable to send reset email.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleCreateLicense = async (e: FormEvent) => {
    e.preventDefault();
    if (!isAdminSignedIn) return;
    setPanelError('');
    setPanelNotice('');
    setCreating(true);
    try {
      const created = await createCustomerLicense({
        customerName: customerName.trim(),
        contactEmail: contactEmail.trim(),
        contactPhone: contactPhone.trim(),
        planName,
        maxCompanies: Number(maxCompanies) || 5,
        allowCustomDates,
        expiresAt: expiresAt.trim(),
        notes: notes.trim(),
        activationKey: customKey.trim() || undefined,
      });
      setLastIssued(created);
      setCustomerName('');
      setContactEmail('');
      setContactPhone('');
      setCustomKey('');
      setNotes('');
      setPanelNotice(`Access issued for ${created.customerName} in Google Firebase. Share key ${created.activationKey}.`);
      await loadLicenses();
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'Failed to issue license.');
    } finally {
      setCreating(false);
    }
  };

  const handleToggleSuspend = async (lic: CustomerLicenseInfo) => {
    if (!isAdminSignedIn) return;
    setPanelError('');
    setPanelNotice('');
    try {
      const nextStatus =
        lic.status === 'suspended' ? (lic.userId ? 'active' : 'pending') : 'suspended';
      await updateCustomerLicense(lic.id, { status: nextStatus });
      setPanelNotice(
        nextStatus === 'suspended'
          ? `Suspended access for ${lic.customerName}.`
          : `Restored access for ${lic.customerName}.`
      );
      await loadLicenses();
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'Failed to update customer access.');
    }
  };

  const handleResetActivation = async (lic: CustomerLicenseInfo) => {
    if (!isAdminSignedIn) return;
    setPanelError('');
    setPanelNotice('');
    try {
      const updated = await updateCustomerLicense(lic.id, {
        resetActivation: true,
        regenerateKey: true,
      });
      setLastIssued(updated);
      setPanelNotice(
        `Activation reset for ${updated.customerName}. New key: ${updated.activationKey}`
      );
      await loadLicenses();
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'Failed to reset activation.');
    }
  };

  const handleDelete = async (lic: CustomerLicenseInfo) => {
    if (!isAdminSignedIn) return;
    setPanelError('');
    setPanelNotice('');
    try {
      await deleteCustomerLicense(lic.id);
      if (lastIssued?.id === lic.id) setLastIssued(null);
      setPanelNotice(`Deleted customer license for ${lic.customerName}.`);
      await loadLicenses();
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'Failed to delete license.');
    }
  };

  const openEditModal = (lic: CustomerLicenseInfo) => {
    setEditing(lic);
    setEditCustomerName(lic.customerName);
    setEditContactPhone(lic.contactPhone || '');
    setEditPlan(lic.planName);
    setEditMaxCompanies(String(lic.maxCompanies));
    setEditExpiresAt(lic.expiresAt);
    setEditAllowCustomDates(lic.allowCustomDates);
    setEditNotes(lic.notes);
  };

  const handleSaveEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!isAdminSignedIn || !editing) return;
    setSavingEdit(true);
    setPanelError('');
    try {
      await updateCustomerLicense(editing.id, {
        customerName: editCustomerName.trim(),
        contactPhone: editContactPhone.trim(),
        planName: editPlan,
        maxCompanies: Number(editMaxCompanies) || 5,
        expiresAt: editExpiresAt.trim(),
        allowCustomDates: editAllowCustomDates,
        notes: editNotes.trim(),
      });
      setPanelNotice(`Updated license settings for ${editCustomerName.trim()}.`);
      setEditing(null);
      await loadLicenses();
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'Failed to save changes.');
    } finally {
      setSavingEdit(false);
    }
  };

  const copyKey = async (id: string, key: string) => {
    try {
      await navigator.clipboard.writeText(key);
      setCopiedKeyId(id);
      window.setTimeout(() => setCopiedKeyId((cur) => (cur === id ? null : cur)), 2000);
    } catch {
      setPanelNotice(`Activation Key: ${key}`);
    }
  };

  const handleOpenOfflineKey = async (lic: CustomerLicenseInfo) => {
    if (!isAdminSignedIn) return;
    if (lic.status === 'suspended') {
      setPanelError('Cannot issue an Offline Key for a suspended license.');
      return;
    }
    if (lic.isExpired) {
      setPanelError(`License expired on ${lic.expiresAt}. Extend validity first.`);
      return;
    }
    setPanelError('');
    setGeneratingOfflineForId(lic.id);
    setCopiedOffline(false);
    setCopiedPubKey(false);
    setShowPublicKeyBox(false);
    try {
      const signed = await issueSignedOfflineKey(lic);
      cacheOfflinePublicKey(signed.publicKeyPem);
      setOfflineModal({
        lic,
        offlineKey: signed.offlineKey,
        publicKeyPem: signed.publicKeyPem,
        ephemeral: signed.ephemeral,
      });
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'Unable to generate Offline Activation Key.');
    } finally {
      setGeneratingOfflineForId(null);
    }
  };

  const copyOfflineText = async (text: string, kind: 'offline' | 'pubkey') => {
    try {
      await navigator.clipboard.writeText(text);
      if (kind === 'offline') {
        setCopiedOffline(true);
        window.setTimeout(() => setCopiedOffline(false), 2000);
      } else {
        setCopiedPubKey(true);
        window.setTimeout(() => setCopiedPubKey(false), 2000);
      }
    } catch {
      // user can manually copy from textarea
    }
  };

  const stats = useMemo(() => {
    const total = licenses.length;
    const active = licenses.filter((l) => l.status === 'active' && !l.isExpired).length;
    const pending = licenses.filter((l) => l.status === 'pending' && !l.isExpired).length;
    const blocked = licenses.filter((l) => l.status === 'suspended' || l.isExpired).length;
    return { total, active, pending, blocked };
  }, [licenses]);

  const filteredLicenses = useMemo(() => {
    const q = search.trim().toLowerCase();
    return licenses.filter((l) => {
      if (filterTab === 'active' && !(l.status === 'active' && !l.isExpired)) return false;
      if (filterTab === 'pending' && !(l.status === 'pending' && !l.isExpired)) return false;
      if (filterTab === 'suspended' && l.status !== 'suspended') return false;
      if (filterTab === 'expired' && !l.isExpired) return false;
      if (!q) return true;
      return (
        l.customerName.toLowerCase().includes(q) ||
        l.activationKey.toLowerCase().includes(q) ||
        l.userId.toLowerCase().includes(q) ||
        l.contactEmail.toLowerCase().includes(q) ||
        l.contactPhone.toLowerCase().includes(q) ||
        l.planName.toLowerCase().includes(q)
      );
    });
  }, [filterTab, licenses, search]);

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-[#D5DCE4] dark:bg-[#0B1220] text-[var(--sa-text)]">
      {/* Top Admin Title Bar */}
      <header className="h-11 px-4 sm:px-6 bg-[var(--sa-navy)] text-white border-b border-black/30 flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <BrandMark size={26} />
          <span className="font-display font-bold text-[15px] tracking-wide text-white truncate">
            Smart Accounting (Classic Edition) — Super Admin Panel
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            data-fullscreen-toggle="true"
            onClick={() => void toggleFullscreen()}
            className="h-7 px-2.5 rounded-[2px] hover:bg-white/15 inline-flex items-center gap-1.5 text-[12.5px] text-white/95 cursor-pointer whitespace-nowrap"
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">{isFullscreen ? 'Exit Full' : 'Full Screen'}</span>
          </button>

          {isAdminSignedIn && onOpenWorkspace && (
            <button
              type="button"
              onClick={onOpenWorkspace}
              className="h-7 px-2.5 rounded-[2px] bg-[#0f766e] hover:bg-[#0d625b] text-white text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <span>Open My Books</span>
            </button>
          )}

          {isAdminSignedIn && (
            <button
              type="button"
              onClick={() => {
                setLicenses([]);
                setLastIssued(null);
                void signOut(auth).finally(() => onBack());
              }}
              className="h-7 px-2.5 rounded-[2px] hover:bg-white/15 inline-flex items-center gap-1.5 text-[12.5px] text-white/95 cursor-pointer whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Admin Sign Out</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              if (isAdminSignedIn) {
                void signOut(auth).finally(() => onBack());
              } else {
                onBack();
              }
            }}
            className="h-7 px-3 rounded-[2px] bg-[var(--sa-accent)] hover:bg-[var(--sa-accent-hover)] text-white text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Workspace Access</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto p-4 sm:p-6 flex flex-col">
        {!isAdminSignedIn ? (
          <div className="flex-1 flex items-center justify-center">
            <div className="w-full max-w-md bg-[var(--sa-surface)] border border-[var(--sa-border-strong)] rounded-[2px] shadow-md overflow-hidden">
              <div className="h-8 px-3 bg-[#7EB6EA] dark:bg-[#1E3A5F] text-[#0F172A] dark:text-white border-b border-[var(--sa-border-strong)] flex items-center justify-between">
                <span className="text-[12.5px] font-bold tracking-wide inline-flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4" />
                  {authMode === 'setup' ? 'Super Admin First-Time Setup' : 'Super Admin Authentication'}
                </span>
              </div>

              <div className="p-6 space-y-4">
                <div className="flex items-center gap-3 pb-3 border-b border-[var(--sa-border)]">
                  <BrandMark size={38} />
                  <div>
                    <h1 className="font-display text-[16px] font-bold text-[var(--sa-text)]">
                      Customer License &amp; Access Control
                    </h1>
                    <p className="text-[12.5px] text-[var(--sa-muted)]">
                      {authMode === 'setup'
                        ? 'Create your Super Admin Firebase password for first-time activation.'
                        : 'Sign in with your Super Admin credentials to manage Cloud Firebase licenses.'}
                    </p>
                  </div>
                </div>

                {/* Mode Switch: Sign In vs First-Time Setup */}
                <div className="grid grid-cols-2 border border-[var(--sa-border-strong)] rounded-[2px] overflow-hidden text-[12px] font-bold">
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('signin');
                      setAuthError('');
                    }}
                    className={`py-1.5 cursor-pointer transition-colors ${
                      authMode === 'signin'
                        ? 'bg-[var(--sa-navy)] text-white'
                        : 'bg-[var(--sa-surface-alt)] text-[var(--sa-text-secondary)] hover:text-[var(--sa-text)]'
                    }`}
                  >
                    Sign In
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('setup');
                      setAuthError('');
                    }}
                    className={`py-1.5 cursor-pointer border-l border-[var(--sa-border-strong)] transition-colors ${
                      authMode === 'setup'
                        ? 'bg-[var(--sa-navy)] text-white'
                        : 'bg-[var(--sa-surface-alt)] text-[var(--sa-text-secondary)] hover:text-[var(--sa-text)]'
                    }`}
                  >
                    First-Time Setup
                  </button>
                </div>

                {authNotice && !authError && (
                  <div className="rounded-[2px] border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 px-3 py-2 text-[13px] font-medium">
                    {authNotice}
                  </div>
                )}

                {authError && (
                  <div
                    role="alert"
                    className="rounded-[2px] border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 px-3 py-2 text-[13px] font-medium space-y-1.5"
                  >
                    <div>{authError}</div>
                    {!showAuthProviderHelp && (
                      <div className="flex flex-wrap items-center gap-3 text-[12px] pt-0.5">
                        <button
                          type="button"
                          disabled={authBusy}
                          onClick={() => void handleForgotPassword()}
                          className="font-bold underline text-[#152c4e] dark:text-[#5eead4] cursor-pointer"
                        >
                          Forgot Password? Reset via Email →
                        </button>
                        <a
                          href={getFirebaseUsersUrl()}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-semibold underline text-[var(--sa-text-secondary)]"
                        >
                          Firebase Auth Users
                        </a>
                      </div>
                    )}
                    {showAuthProviderHelp && (
                      <div className="text-[12px]">
                        <a
                          href={getFirebaseProvidersUrl()}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-bold underline text-[#152c4e] dark:text-[#5eead4]"
                        >
                          Open Firebase Console → Enable Email/Password Provider
                        </a>
                      </div>
                    )}
                  </div>
                )}

                <form onSubmit={handleAuthSubmit} className="space-y-3 select-text">
                  <div>
                    <label
                      htmlFor="sa-admin-email"
                      className="block text-[12.5px] font-semibold text-[var(--sa-text-secondary)] mb-1"
                    >
                      Super Admin Email
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-[var(--sa-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="sa-admin-email"
                        type="email"
                        required
                        value={adminEmail}
                        onChange={(e) => setAdminEmail(e.target.value)}
                        placeholder="patelmunaf90@gmail.com"
                        className="sa-input w-full !pl-8"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="sa-admin-password"
                      className="block text-[12.5px] font-semibold text-[var(--sa-text-secondary)] mb-1"
                    >
                      {authMode === 'setup' ? 'Create Super Admin Password' : 'Password'}
                    </label>
                    <div className="relative">
                      <KeyRound className="w-4 h-4 text-[var(--sa-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="sa-admin-password"
                        type="password"
                        required
                        autoFocus
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Enter Super Admin password"
                        className="sa-input w-full !pl-8"
                      />
                    </div>
                  </div>

                  {authMode === 'setup' && (
                    <div>
                      <label
                        htmlFor="sa-admin-retype"
                        className="block text-[12.5px] font-semibold text-[var(--sa-text-secondary)] mb-1"
                      >
                        Retype Password
                      </label>
                      <div className="relative">
                        <KeyRound className="w-4 h-4 text-[var(--sa-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          id="sa-admin-retype"
                          type="password"
                          required
                          value={retypePassword}
                          onChange={(e) => setRetypePassword(e.target.value)}
                          placeholder="Retype password"
                          className="sa-input w-full !pl-8"
                        />
                      </div>
                    </div>
                  )}

                  <div className="pt-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-3">
                      <button type="button" onClick={onBack} className="sa-btn">
                        <ArrowLeft className="w-3.5 h-3.5" />
                        <span>Back</span>
                      </button>
                      {authMode === 'signin' && (
                        <button
                          type="button"
                          disabled={authBusy}
                          onClick={() => void handleForgotPassword()}
                          className="text-[12px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer"
                        >
                          Forgot Password?
                        </button>
                      )}
                    </div>
                    <button
                      type="submit"
                      disabled={authBusy}
                      className="sa-btn-primary px-5"
                    >
                      {authBusy
                        ? 'Verifying...'
                        : authMode === 'setup'
                          ? 'Save & Open Super Admin'
                          : 'Open Super Admin Panel'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          </div>
        ) : (
          <div className="w-full space-y-4">
            {/* Summary KPI Strip */}
            <section className="grid grid-cols-2 lg:grid-cols-4 border border-[var(--sa-border-strong)] rounded-[2px] bg-[var(--sa-surface)] divide-y sm:divide-y-0 sm:divide-x divide-[var(--sa-border)]">
              <div className="p-4">
                <div className="text-[12px] font-semibold text-[var(--sa-muted)] uppercase tracking-wider">
                  Total Licenses
                </div>
                <div className="font-mono text-[22px] font-bold text-[var(--sa-text)] tabular-nums mt-0.5">
                  {stats.total}
                </div>
              </div>
              <div className="p-4">
                <div className="text-[12px] font-semibold text-[var(--sa-muted)] uppercase tracking-wider">
                  Active Customers
                </div>
                <div className="font-mono text-[22px] font-bold text-emerald-700 dark:text-emerald-400 tabular-nums mt-0.5">
                  {stats.active}
                </div>
              </div>
              <div className="p-4">
                <div className="text-[12px] font-semibold text-[var(--sa-muted)] uppercase tracking-wider">
                  Pending Activation
                </div>
                <div className="font-mono text-[22px] font-bold text-amber-700 dark:text-amber-400 tabular-nums mt-0.5">
                  {stats.pending}
                </div>
              </div>
              <div className="p-4">
                <div className="text-[12px] font-semibold text-[var(--sa-muted)] uppercase tracking-wider">
                  Suspended / Expired
                </div>
                <div className="font-mono text-[22px] font-bold text-red-700 dark:text-red-400 tabular-nums mt-0.5">
                  {stats.blocked}
                </div>
              </div>
            </section>

            {panelError && (
              <div
                role="alert"
                className="rounded-[2px] border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 px-3 py-2 text-[13px] font-medium"
              >
                {panelError}
              </div>
            )}

            {panelNotice && (
              <div className="rounded-[2px] border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 px-3 py-2 text-[13px] font-medium flex flex-wrap items-center justify-between gap-2">
                <span>{panelNotice}</span>
                {lastIssued && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void copyKey(lastIssued.id, lastIssued.activationKey)}
                      className="sa-btn py-1 px-2.5 text-[12px]"
                    >
                      {copiedKeyId === lastIssued.id ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                          <span>Copied Key</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copy Key: {lastIssued.activationKey}</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={generatingOfflineForId === lastIssued.id}
                      onClick={() => void handleOpenOfflineKey(lastIssued)}
                      className="sa-btn py-1 px-2.5 text-[12px]"
                    >
                      <KeyRound className="w-3.5 h-3.5 text-[#095e54] dark:text-[#5eead4]" />
                      <span>
                        {generatingOfflineForId === lastIssued.id
                          ? 'Signing...'
                          : 'Offline Key (.lic)'}
                      </span>
                    </button>
                    <a
                      href={buildWhatsAppKeyLink(lastIssued)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-[2px] bg-[#16A34A] hover:bg-[#15803D] text-white text-[12px] font-semibold transition-colors"
                      title={
                        lastIssued.contactPhone
                          ? `Send Activation Key on WhatsApp to ${lastIssued.contactPhone}`
                          : 'Send Activation Key on WhatsApp (select contact)'
                      }
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      <span>
                        Send Key on WhatsApp
                        {lastIssued.contactPhone ? ` (${lastIssued.contactPhone})` : ''}
                      </span>
                    </a>
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
              {/* Left Column: Grant New Customer Access */}
              <section className="xl:col-span-4 bg-[var(--sa-surface)] border border-[var(--sa-border-strong)] rounded-[2px] overflow-hidden">
                <div className="h-8 px-3 bg-[#7EB6EA] dark:bg-[#1E3A5F] text-[#0F172A] dark:text-white border-b border-[var(--sa-border-strong)] flex items-center gap-2">
                  <Plus className="w-4 h-4" />
                  <span className="text-[12.5px] font-bold tracking-wide">
                    Issue New Customer License
                  </span>
                </div>

                <form onSubmit={handleCreateLicense} className="p-4 space-y-3 select-text">
                  <div>
                    <label
                      htmlFor="lic-cust-name"
                      className="block text-[12px] font-semibold text-[var(--sa-text-secondary)] mb-1"
                    >
                      Customer / Business Name *
                    </label>
                    <input
                      id="lic-cust-name"
                      type="text"
                      required
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      placeholder="e.g. Shree Ganesh Traders"
                      className="sa-input w-full"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label
                        htmlFor="lic-cust-email"
                        className="block text-[12px] font-semibold text-[var(--sa-text-secondary)] mb-1"
                      >
                        Email (Optional)
                      </label>
                      <input
                        id="lic-cust-email"
                        type="email"
                        value={contactEmail}
                        onChange={(e) => setContactEmail(e.target.value)}
                        placeholder="owner@business.com"
                        className="sa-input w-full"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="lic-cust-phone"
                        className="block text-[12px] font-semibold text-[var(--sa-text-secondary)] mb-1"
                      >
                        Phone / WhatsApp
                      </label>
                      <input
                        id="lic-cust-phone"
                        type="text"
                        value={contactPhone}
                        onChange={(e) => setContactPhone(e.target.value)}
                        placeholder="+91 98..."
                        className="sa-input w-full"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label
                        htmlFor="lic-plan"
                        className="block text-[12px] font-semibold text-[var(--sa-text-secondary)] mb-1"
                      >
                        License Plan
                      </label>
                      <select
                        id="lic-plan"
                        value={planName}
                        onChange={(e) => setPlanName(e.target.value)}
                        className="sa-input w-full"
                      >
                        <option value="Classic Standard">Classic Standard</option>
                        <option value="Classic Pro">Classic Pro</option>
                        <option value="Enterprise Multi-Company">Enterprise Multi-Company</option>
                      </select>
                    </div>
                    <div>
                      <label
                        htmlFor="lic-max-co"
                        className="block text-[12px] font-semibold text-[var(--sa-text-secondary)] mb-1"
                      >
                        Max Companies
                      </label>
                      <input
                        id="lic-max-co"
                        type="number"
                        min={1}
                        max={100}
                        value={maxCompanies}
                        onChange={(e) => setMaxCompanies(e.target.value)}
                        className="sa-input w-full font-mono"
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label
                        htmlFor="lic-expiry"
                        className="text-[12px] font-semibold text-[var(--sa-text-secondary)]"
                      >
                        Validity Expiry Date
                      </label>
                      <div className="flex items-center gap-1.5 text-[11px]">
                        <button
                          type="button"
                          onClick={() => setExpiresAt(addDaysIso(30))}
                          className="px-1.5 py-0.5 border border-[var(--sa-border)] rounded-[2px] hover:bg-[var(--sa-surface-hover)] cursor-pointer"
                        >
                          30d
                        </button>
                        <button
                          type="button"
                          onClick={() => setExpiresAt(addDaysIso(365))}
                          className="px-1.5 py-0.5 border border-[var(--sa-border)] rounded-[2px] hover:bg-[var(--sa-surface-hover)] cursor-pointer"
                        >
                          1 Yr
                        </button>
                        <button
                          type="button"
                          onClick={() => setExpiresAt('')}
                          className="px-1.5 py-0.5 border border-[var(--sa-border)] rounded-[2px] hover:bg-[var(--sa-surface-hover)] cursor-pointer"
                        >
                          Lifetime
                        </button>
                      </div>
                    </div>
                    <input
                      id="lic-expiry"
                      type="date"
                      value={expiresAt}
                      onChange={(e) => setExpiresAt(e.target.value)}
                      className="sa-input w-full font-mono"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="lic-custom-key"
                      className="block text-[12px] font-semibold text-[var(--sa-text-secondary)] mb-1"
                    >
                      Custom Activation Key (Leave blank to auto-generate)
                    </label>
                    <input
                      id="lic-custom-key"
                      type="text"
                      value={customKey}
                      onChange={(e) => setCustomKey(e.target.value.toUpperCase())}
                      placeholder="Auto-generated e.g. SA-XXXX-XXXX-XXXX"
                      className="sa-input w-full font-mono uppercase"
                    />
                  </div>

                  <label className="flex items-center gap-2 text-[12.5px] font-medium text-[var(--sa-text)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allowCustomDates}
                      onChange={(e) => setAllowCustomDates(e.target.checked)}
                    />
                    <span>Allow custom Voucher &amp; Period dates for this customer</span>
                  </label>

                  <div>
                    <label
                      htmlFor="lic-notes"
                      className="block text-[12px] font-semibold text-[var(--sa-text-secondary)] mb-1"
                    >
                      Admin Notes
                    </label>
                    <input
                      id="lic-notes"
                      type="text"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Invoice ref / payment note"
                      className="sa-input w-full"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={creating}
                    className="sa-btn-primary w-full py-2 text-[13px]"
                  >
                    <Plus className="w-4 h-4" />
                    <span>{creating ? 'Generating Key...' : 'Generate Key & Grant Access'}</span>
                  </button>
                </form>
              </section>

              {/* Right Column: Customer Access Directory */}
              <section className="xl:col-span-8 bg-[var(--sa-surface)] border border-[var(--sa-border-strong)] rounded-[2px] overflow-hidden flex flex-col">
                <div className="px-4 py-2.5 border-b border-[var(--sa-border)] bg-[var(--sa-surface-alt)] flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-1 border border-[var(--sa-border)] bg-[var(--sa-surface)] rounded-[2px] p-0.5">
                    {(
                      [
                        { id: 'all', label: 'All' },
                        { id: 'active', label: 'Active' },
                        { id: 'pending', label: 'Pending Key' },
                        { id: 'suspended', label: 'Suspended' },
                        { id: 'expired', label: 'Expired' },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setFilterTab(tab.id)}
                        className={`px-2.5 py-1 text-[12px] font-semibold rounded-[1px] cursor-pointer whitespace-nowrap ${
                          filterTab === tab.id
                            ? 'bg-[var(--sa-navy)] text-white'
                            : 'text-[var(--sa-text-secondary)] hover:text-[var(--sa-text)]'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-[var(--sa-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="Search customer, key or login ID..."
                        className="sa-input !pl-8 w-56 sm:w-64"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => isAdminSignedIn && void loadLicenses()}
                      className="sa-btn px-2.5"
                      title="Refresh customer list"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${loadingList ? 'animate-spin' : ''}`} />
                    </button>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-[12.5px]">
                    <thead>
                      <tr className="border-b border-[var(--sa-border-strong)] bg-[var(--sa-surface-alt)]/70 text-[11.5px] font-bold uppercase tracking-wider text-[var(--sa-muted)]">
                        <th className="py-2.5 px-3">Customer</th>
                        <th className="py-2.5 px-3">Activation Key</th>
                        <th className="py-2.5 px-3">Login ID</th>
                        <th className="py-2.5 px-3">Plan / Co.</th>
                        <th className="py-2.5 px-3">Status &amp; Validity</th>
                        <th className="py-2.5 px-3 text-right">Access Control</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--sa-border)]">
                      {filteredLicenses.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-10 px-4 text-center text-[var(--sa-muted)]">
                            {licenses.length === 0
                              ? 'No customer licenses issued yet. Create one on the left to generate an Activation Key.'
                              : 'No licenses match your current search or filter.'}
                          </td>
                        </tr>
                      ) : (
                        filteredLicenses.map((lic) => {
                          const statusBadge =
                            lic.status === 'suspended'
                              ? 'bg-red-100 text-red-800 border-red-300 dark:bg-red-950/60 dark:text-red-300 dark:border-red-800'
                              : lic.isExpired
                                ? 'bg-orange-100 text-orange-800 border-orange-300 dark:bg-orange-950/60 dark:text-orange-300 dark:border-orange-800'
                                : lic.status === 'active'
                                  ? 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
                                  : 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800';

                          const statusLabel =
                            lic.status === 'suspended'
                              ? 'Suspended'
                              : lic.isExpired
                                ? 'Expired'
                                : lic.status === 'active'
                                  ? 'Active'
                                  : 'Pending Activation';

                          return (
                            <tr key={lic.id} className="hover:bg-[var(--sa-surface-hover)]/40">
                              <td className="py-2.5 px-3 align-top">
                                <div className="font-bold text-[var(--sa-text)]">{lic.customerName}</div>
                                {(lic.contactEmail || lic.contactPhone) && (
                                  <div className="text-[11.5px] text-[var(--sa-muted)]">
                                    {[lic.contactEmail, lic.contactPhone].filter(Boolean).join(' · ')}
                                  </div>
                                )}
                                {lic.notes && (
                                  <div className="text-[11px] text-[var(--sa-muted)] italic mt-0.5">
                                    {lic.notes}
                                  </div>
                                )}
                              </td>

                              <td className="py-2.5 px-3 align-top">
                                <div className="inline-flex items-center gap-1.5 font-mono font-bold text-[var(--sa-navy)] dark:text-[#5eead4]">
                                  <span>{lic.activationKey}</span>
                                  <button
                                    type="button"
                                    onClick={() => void copyKey(lic.id, lic.activationKey)}
                                    className="p-1 rounded-[2px] hover:bg-[var(--sa-surface-alt)] text-[var(--sa-muted)] hover:text-[var(--sa-text)] cursor-pointer"
                                    title="Copy Activation Key"
                                  >
                                    {copiedKeyId === lic.id ? (
                                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                                    ) : (
                                      <Copy className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                </div>
                              </td>

                              <td className="py-2.5 px-3 align-top">
                                {lic.userId ? (
                                  <div>
                                    <div className="font-mono font-semibold text-[var(--sa-text)]">
                                      {lic.userId}
                                    </div>
                                    {lic.lastLoginAt && (
                                      <div className="text-[11px] text-[var(--sa-muted)]">
                                        Last: {formatDateDisplay(lic.lastLoginAt.slice(0, 10))}
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  <span className="text-[11.5px] text-[var(--sa-muted)]">
                                    Awaiting customer setup
                                  </span>
                                )}
                              </td>

                              <td className="py-2.5 px-3 align-top">
                                <div className="font-semibold text-[var(--sa-text)]">{lic.planName}</div>
                                <div className="text-[11.5px] text-[var(--sa-muted)] font-mono">
                                  {lic.companiesCount}/{lic.maxCompanies} Co. ·{' '}
                                  {lic.allowCustomDates ? 'Custom Dates' : 'Date Locked'}
                                </div>
                              </td>

                              <td className="py-2.5 px-3 align-top">
                                <span
                                  className={`inline-block px-2 py-0.5 text-[11px] font-bold border rounded-[2px] ${statusBadge}`}
                                >
                                  {statusLabel}
                                </span>
                                <div className="text-[11.5px] text-[var(--sa-muted)] font-mono mt-1">
                                  {lic.expiresAt ? `Exp: ${formatDateDisplay(lic.expiresAt)}` : 'Lifetime'}
                                </div>
                              </td>

                              <td className="py-2.5 px-3 align-top text-right">
                                <div className="inline-flex flex-wrap items-center justify-end gap-1">
                                  <a
                                    href={buildWhatsAppKeyLink(lic)}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-[2px] bg-[#16A34A] hover:bg-[#15803D] text-white text-[11.5px] font-semibold transition-colors"
                                    title={
                                      lic.contactPhone
                                        ? `Send key on WhatsApp to ${lic.contactPhone}`
                                        : 'Send key on WhatsApp'
                                    }
                                  >
                                    <MessageCircle className="w-3.5 h-3.5" />
                                    <span>WhatsApp</span>
                                  </a>
                                  <button
                                    type="button"
                                    disabled={
                                      generatingOfflineForId === lic.id ||
                                      lic.status === 'suspended' ||
                                      lic.isExpired
                                    }
                                    onClick={() => void handleOpenOfflineKey(lic)}
                                    className="sa-btn px-2 py-1 text-[11.5px] disabled:opacity-50"
                                    title="Generate signed Offline Activation Key (.lic) for offline software activation"
                                  >
                                    <KeyRound className="w-3.5 h-3.5 text-[#095e54] dark:text-[#5eead4]" />
                                    <span>
                                      {generatingOfflineForId === lic.id ? 'Signing...' : 'Offline Key'}
                                    </span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleToggleSuspend(lic)}
                                    className="sa-btn px-2 py-1 text-[11.5px]"
                                    title={
                                      lic.status === 'suspended'
                                        ? 'Restore customer access'
                                        : 'Suspend customer access'
                                    }
                                  >
                                    {lic.status === 'suspended' ? (
                                      <>
                                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                                        <span>Allow</span>
                                      </>
                                    ) : (
                                      <>
                                        <Ban className="w-3.5 h-3.5 text-amber-600" />
                                        <span>Suspend</span>
                                      </>
                                    )}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openEditModal(lic)}
                                    className="sa-btn px-2 py-1 text-[11.5px]"
                                  >
                                    Edit
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleResetActivation(lic)}
                                    className="sa-btn px-2 py-1 text-[11.5px]"
                                    title="Clear customer ID/password & generate fresh activation key"
                                  >
                                    Reset Key
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleDelete(lic)}
                                    className="sa-btn px-2 py-1 text-[11.5px] text-red-700 dark:text-red-400"
                                    title="Delete customer license"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          </div>
        )}
      </main>

      {/* Edit License Modal */}
      {editing && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/55 flex items-center justify-center p-4"
          onClick={() => setEditing(null)}
        >
          <div
            className="w-full max-w-md bg-[var(--sa-surface)] border border-[var(--sa-border-strong)] rounded-[2px] shadow-lg overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="h-8 px-3 bg-[#7EB6EA] dark:bg-[#1E3A5F] text-[#0F172A] dark:text-white border-b border-[var(--sa-border-strong)] flex items-center justify-between">
              <span className="text-[12.5px] font-bold">Edit Customer Access</span>
              <span className="font-mono text-[11.5px]">{editing.activationKey}</span>
            </div>

            <form onSubmit={handleSaveEdit} className="p-5 space-y-3 select-text">
              <div>
                <label className="block text-[12px] font-semibold text-[var(--sa-text-secondary)] mb-1">
                  Customer / Business Name
                </label>
                <input
                  type="text"
                  required
                  value={editCustomerName}
                  onChange={(e) => setEditCustomerName(e.target.value)}
                  className="sa-input w-full"
                />
              </div>

              <div>
                <label className="block text-[12px] font-semibold text-[var(--sa-text-secondary)] mb-1">
                  Phone / WhatsApp Number
                </label>
                <input
                  type="text"
                  value={editContactPhone}
                  onChange={(e) => setEditContactPhone(e.target.value)}
                  placeholder="+91 98..."
                  className="sa-input w-full"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] font-semibold text-[var(--sa-text-secondary)] mb-1">
                    Plan
                  </label>
                  <select
                    value={editPlan}
                    onChange={(e) => setEditPlan(e.target.value)}
                    className="sa-input w-full"
                  >
                    <option value="Classic Standard">Classic Standard</option>
                    <option value="Classic Pro">Classic Pro</option>
                    <option value="Enterprise Multi-Company">Enterprise Multi-Company</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-[var(--sa-text-secondary)] mb-1">
                    Max Companies
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={editMaxCompanies}
                    onChange={(e) => setEditMaxCompanies(e.target.value)}
                    className="sa-input w-full font-mono"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[12px] font-semibold text-[var(--sa-text-secondary)]">
                    Expiry Date
                  </label>
                  <button
                    type="button"
                    onClick={() => setEditExpiresAt('')}
                    className="text-[11px] text-[var(--sa-accent-text)] hover:underline cursor-pointer"
                  >
                    Set Lifetime
                  </button>
                </div>
                <input
                  type="date"
                  value={editExpiresAt}
                  onChange={(e) => setEditExpiresAt(e.target.value)}
                  className="sa-input w-full font-mono"
                />
              </div>

              <label className="flex items-center gap-2 text-[12.5px] font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={editAllowCustomDates}
                  onChange={(e) => setEditAllowCustomDates(e.target.checked)}
                />
                <span>Allow custom Voucher &amp; Period dates</span>
              </label>

              <div>
                <label className="block text-[12px] font-semibold text-[var(--sa-text-secondary)] mb-1">
                  Notes
                </label>
                <input
                  type="text"
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  className="sa-input w-full"
                />
              </div>

              <div className="pt-2 border-t border-[var(--sa-border)] flex justify-end gap-2">
                <button type="button" onClick={() => setEditing(null)} className="sa-btn">
                  Cancel
                </button>
                <button type="submit" disabled={savingEdit} className="sa-btn-primary">
                  {savingEdit ? 'Saving...' : 'Save Access Rules'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Offline Activation Key Modal */}
      {offlineModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/55 flex items-center justify-center p-4"
          onClick={() => setOfflineModal(null)}
        >
          <div
            className="w-full max-w-xl bg-[var(--sa-surface)] border border-[var(--sa-border-strong)] rounded-[2px] shadow-lg overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="h-9 px-3.5 bg-[#152c4e] dark:bg-[#0f1f36] text-white border-b border-black/25 flex items-center justify-between gap-2">
              <span className="text-[12.5px] font-bold tracking-wide inline-flex items-center gap-1.5">
                <KeyRound className="w-4 h-4 text-[#5eead4]" />
                <span>Signed Offline Activation Key</span>
              </span>
              <span className="font-mono text-[11.5px] text-white/80">
                {offlineModal.lic.activationKey}
              </span>
            </div>

            <div className="p-5 space-y-3.5 select-text">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[12px] bg-[var(--sa-surface-alt)] border border-[var(--sa-border)] p-2.5">
                <div>
                  <div className="text-[10.5px] uppercase text-[var(--sa-muted)] font-bold">Customer</div>
                  <div className="font-semibold text-[var(--sa-text)] truncate">
                    {offlineModal.lic.customerName}
                  </div>
                </div>
                <div>
                  <div className="text-[10.5px] uppercase text-[var(--sa-muted)] font-bold">Plan / Co.</div>
                  <div className="font-semibold text-[var(--sa-text)]">
                    {offlineModal.lic.planName} ({offlineModal.lic.maxCompanies})
                  </div>
                </div>
                <div>
                  <div className="text-[10.5px] uppercase text-[var(--sa-muted)] font-bold">Validity</div>
                  <div className="font-mono font-semibold text-[var(--sa-text)]">
                    {offlineModal.lic.expiresAt
                      ? formatDateDisplay(offlineModal.lic.expiresAt)
                      : 'Lifetime'}
                  </div>
                </div>
              </div>

              {offlineModal.ephemeral && (
                <div className="rounded-[2px] border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 px-3 py-2 text-[11.5px]">
                  <strong>Preview signing key active:</strong> To keep issued Offline Keys valid permanently
                  across server restarts, configure <code className="font-mono">OFFLINE_LICENSE_PRIVATE_KEY</code> in
                  your server environment secrets and embed its Public Key in your offline build.
                </div>
              )}

              <div>
                <label className="block text-[12px] font-semibold text-[var(--sa-text-secondary)] mb-1">
                  Offline Activation Key (Same short format — ready for offline activation)
                </label>
                <input
                  type="text"
                  readOnly
                  value={offlineModal.lic.activationKey}
                  onFocus={(e) => e.currentTarget.select()}
                  className="sa-input w-full font-mono text-[18px] font-bold tracking-[0.12em] text-center py-2.5 text-[#095e54] dark:text-[#5eead4]"
                />
                <p className="mt-1.5 text-[11px] text-[var(--sa-muted)]">
                  Customer yahi short key <strong>Activate New License</strong> me daalkar activate karein (ek baar
                  verify hokar hamesha offline chalega). Bina internet (air-gapped PC) ke liye neeche se{' '}
                  <strong>.lic File</strong> download karke <strong>Import .lic</strong> karein.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void copyOfflineText(offlineModal.lic.activationKey, 'offline')}
                  className="sa-btn-primary text-[12px] px-3 py-1.5"
                >
                  {copiedOffline ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>Copied Key</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy Offline Key</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadOfflineLicenseFile({
                      format: 'smart-accounting-offline-license',
                      version: 1,
                      offlineKey: offlineModal.offlineKey,
                      publicKeyPem: offlineModal.publicKeyPem,
                      customerName: offlineModal.lic.customerName,
                      activationKey: offlineModal.lic.activationKey,
                      planName: offlineModal.lic.planName,
                      expiresAt: offlineModal.lic.expiresAt || '',
                    })
                  }
                  className="sa-btn text-[12px] px-3 py-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download .lic File</span>
                </button>
                <a
                  href={buildWhatsAppOfflineKeyLink(offlineModal.lic, offlineModal.lic.activationKey)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[2px] bg-[#16A34A] hover:bg-[#15803D] text-white text-[12px] font-semibold transition-colors"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>Send on WhatsApp</span>
                </a>
              </div>

              <div className="pt-2 border-t border-[var(--sa-border)]">
                <button
                  type="button"
                  onClick={() => setShowPublicKeyBox((v) => !v)}
                  className="text-[11.5px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer"
                >
                  {showPublicKeyBox
                    ? 'Hide Offline Build Public Key ↑'
                    : 'Offline Build Setup: View Verification Public Key →'}
                </button>
                {showPublicKeyBox && (
                  <div className="mt-2 space-y-1.5">
                    <p className="text-[11px] text-[var(--sa-muted)]">
                      Embed this public key as <code className="font-mono">VITE_OFFLINE_LICENSE_PUBLIC_KEY</code> in
                      your offline desktop/PWA build so it verifies Super Admin keys with zero internet.
                    </p>
                    <textarea
                      readOnly
                      rows={4}
                      value={offlineModal.publicKeyPem}
                      onFocus={(e) => e.currentTarget.select()}
                      className="sa-input w-full font-mono text-[10.5px]"
                    />
                    <button
                      type="button"
                      onClick={() => void copyOfflineText(offlineModal.publicKeyPem, 'pubkey')}
                      className="sa-btn text-[11.5px] px-2.5 py-1"
                    >
                      {copiedPubKey ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                          <span>Copied Public Key</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copy Public Key</span>
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>

              <div className="pt-2 border-t border-[var(--sa-border)] flex justify-end">
                <button type="button" onClick={() => setOfflineModal(null)} className="sa-btn px-4">
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
