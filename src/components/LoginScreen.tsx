import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  Eye,
  EyeOff,
  KeyRound,
  LogIn,
  Maximize2,
  Minimize2,
  Play,
  ShieldCheck,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import { BrandMark } from './BrandMark';
import {
  ensureAppFullscreenIfPreferred,
  enterAppFullscreen,
  exitAppFullscreen,
  isAppFullscreen,
  matchesCharKey,
  subscribeAppFullscreen,
} from '../utils/keyboard';
import {
  activateLicense,
  getFirebaseProvidersUrl,
  getFirebaseUsersUrl,
  isEmailPasswordDisabledError,
  isSuperAdminEmail,
  loginWithLicense,
  sendSuperAdminPasswordReset,
  SUPER_ADMIN_EMAIL,
  type LicensedUserProfile,
} from '../services/licenseService';
import {
  activateOfflineLicense,
  isOfflineSignedKey,
  parseOfflineLicenseFile,
  syncOfflinePublicKeyFromServer,
  tryActivateOfflineByShortKey,
  verifyOfflineLicenseLogin,
} from '../utils/offlineLicense';

type GatewayView = 'gateway' | 'activate' | 'login' | 'modules' | 'shortcuts';
type ShowcaseTabId = 'countries' | 'billing' | 'inventory' | 'reports' | 'keyboard';

interface GatewayOption {
  id: 'activate' | 'login' | 'free' | 'modules' | 'shortcuts';
  hotkey: string;
  label: string;
  sublabel: string;
}

const GATEWAY_OPTIONS: GatewayOption[] = [
  {
    id: 'login',
    hotkey: 'L',
    label: 'License Login',
    sublabel: 'Sign in with Login ID & Password · Cloud Sync',
  },
  {
    id: 'activate',
    hotkey: 'A',
    label: 'Activate New License',
    sublabel: 'First-time setup with Activation Key, custom ID & password',
  },
  {
    id: 'free',
    hotkey: 'W',
    label: 'Start Free Workspace',
    sublabel: 'Demo / Educational Mode (1st, 2nd & 31st dates · Max 15 vouchers)',
  },
  {
    id: 'modules',
    hotkey: 'F',
    label: 'Suite Modules & Capabilities',
    sublabel: 'Vouchers, multi-godown inventory, GST/VAT & payroll overview',
  },
  {
    id: 'shortcuts',
    hotkey: 'S',
    label: 'Desktop Shortcut Keys',
    sublabel: 'Keyboard navigation reference for rapid voucher entry',
  },
];

const CAPABILITY_LEDGER = [
  {
    index: '01',
    title: 'Multi-Country Tax & Currencies',
    detail:
      '22+ country presets (India, UAE, Saudi, UK, US, EU, Singapore) with automatic Currency, GST/VAT/Sales Tax & FY rules.',
    scope: '22+ Presets',
  },
  {
    index: '02',
    title: 'Billing & Slab Price Lists',
    detail:
      'Select a Price Level on Sales invoices to auto-fill quantity-slab rates, discounts, tax breakups & round-off.',
    scope: 'Auto Slabs',
  },
  {
    index: '03',
    title: 'Multi-Godown & BOM Inventory',
    detail:
      'Bill directly from any warehouse, monitor live closing stock, and convert raw materials via Bill of Materials.',
    scope: 'Godown + BOM',
  },
  {
    index: '04',
    title: 'Statutory Reports & Cloud Books',
    detail:
      'Instant Trial Balance, P&L, Balance Sheet, GSTR/VAT summaries, TDS, BRS & payroll inside isolated license books.',
    scope: 'Live Books',
  },
];

const SHOWCASE_TABS: {
  id: ShowcaseTabId;
  label: string;
  headline: string;
  mechanism: string;
  outcome: string;
  points: string[];
}[] = [
  {
    id: 'countries',
    label: 'Multi-Country',
    headline: 'Global Multi-Country Presets with Local Tax & Currency Rules',
    mechanism: 'Select your Country when creating a company — India, UAE, Saudi, UK, USA, EU, or custom',
    outcome: 'Auto-configures Currency, GST/VAT/Sales Tax rates, Tax ID labels, Date format & FY start',
    points: [
      '22+ ready country presets (INR, AED, SAR, GBP, USD, EUR, SGD, AUD & more)',
      'Supports India GST, GCC/UK/EU VAT, US Sales Tax & multi-currency exchange rates',
      'Local date formats (DD-MM-YYYY / MM-DD-YYYY) & country-wise financial years',
    ],
  },
  {
    id: 'billing',
    label: 'Price Lists',
    headline: 'Faster Sales & Purchase Invoicing with Auto Slab Pricing',
    mechanism: 'Select a party, choose a Godown and Price Level, and enter item quantity',
    outcome: 'Rate, quantity-tier discount, tax breakup, and round-off calculate automatically',
    points: [
      'Quantity-based Price List slabs (e.g. 0–10 vs 10+ units) with effective dates',
      'Local, Interstate, Exempt, Nil-Rated, VAT, and Service Tax invoice support',
      'Print-ready classic and professional tax invoice formats',
    ],
  },
  {
    id: 'inventory',
    label: 'Godowns & BOM',
    headline: 'Warehouse-Wise Stock Visibility & Manufacturing Assembly',
    mechanism: 'Assign Godown in voucher header or define Bill of Materials components once',
    outcome: 'Track exact closing stock per Godown and post raw-to-finished consumption in one click',
    points: [
      'Live per-Godown quantity shown directly while entering Purchase or Sales bills',
      'Build from BOM panel inside Stock Journal scales raw materials automatically',
      'Physical Stock verification with book vs counted variance calculation',
    ],
  },
  {
    id: 'reports',
    label: 'Reports',
    headline: 'Always-Up-to-Date Books Ready for Audit & Tax Filing',
    mechanism: 'Every saved voucher updates ledgers, stock registers, and tax summaries live',
    outcome: 'Open Balance Sheet, P&L, GSTR/VAT, or Party Outstanding without manual posting',
    points: [
      'Drill-down from Trial Balance & P&L straight to individual vouchers',
      'Bank Reconciliation Statement (BRS) with bank-date clearance tracking',
      'Payroll attendance & salary voucher integration plus TDS section summaries',
    ],
  },
  {
    id: 'keyboard',
    label: 'Keyboard',
    headline: 'Zero-Mouse Bottleneck Built for Daily Accounting Teams',
    mechanism: 'Use Enter to advance fields, Alt+C to create masters mid-entry, Ctrl+S to save',
    outcome: 'Record high-volume daily entries without leaving the keyboard',
    points: [
      'Alt+C creates Ledgers, Stock Items, Groups, Categories, Units, or Godowns inline',
      'Multi-tab workspace switches instantly between Vouchers, Masters, and Reports',
      'Customizable keyboard shortcuts and Dark / Light theme preference',
    ],
  },
];

const DESKTOP_SHORTCUTS = [
  { key: 'L', desc: 'Open License Login screen' },
  { key: 'A', desc: 'Open Activate New License screen' },
  { key: 'W', desc: 'Launch Free Workspace preview' },
  { key: 'F', desc: 'Inspect Suite Modules & Capabilities' },
  { key: 'S', desc: 'Open Desktop Shortcut Keys guide' },
  { key: '↑ / ↓', desc: 'Move highlight across Gateway options' },
  { key: 'Enter', desc: 'Open the highlighted Gateway item' },
  { key: 'Esc', desc: 'Return to Gateway from any sub-screen' },
];

const LICENSE_PORTAL_URL = 'https://global-software-solutions-website.ai.studio';

interface LoginScreenProps {
  initialError?: string;
  onClearInitialError?: () => void;
  onStartFreeWorkspace: () => void;
  onLicenseLogin: (session: { user: LicensedUserProfile }) => void;
  onOfflineLicenseLogin?: (session: { user: LicensedUserProfile }) => void;
  onOpenSuperAdmin: (opts?: { notice?: string; authMode?: 'signin' | 'setup' }) => void;
}

export function LoginScreen({
  initialError = '',
  onClearInitialError,
  onStartFreeWorkspace,
  onLicenseLogin,
  onOfflineLicenseLogin,
  onOpenSuperAdmin,
}: LoginScreenProps) {
  const [view, setView] = useState<GatewayView>('gateway');
  const [activeIndex, setActiveIndex] = useState<number>(0);
  const [showcaseTab, setShowcaseTab] = useState<ShowcaseTabId>('countries');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(initialError);
  const [notice, setNotice] = useState('');
  const [showAuthProviderHelp, setShowAuthProviderHelp] = useState(false);
  const [showSuperAdminSetupLink, setShowSuperAdminSetupLink] = useState(false);
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [showActivatePassword, setShowActivatePassword] = useState(false);

  useEffect(() => {
    if (initialError) {
      setError(initialError);
      onClearInitialError?.();
    }
  }, [initialError, onClearInitialError]);

  // Activate New License state
  const [activationKey, setActivationKey] = useState('');
  const [importedOfflineToken, setImportedOfflineToken] = useState('');
  const [importedPublicKeyPem, setImportedPublicKeyPem] = useState('');
  const [activateUserId, setActivateUserId] = useState('');
  const [activatePassword, setActivatePassword] = useState('');
  const [activateRetypePassword, setActivateRetypePassword] = useState('');
  const licFileInputRef = useRef<HTMLInputElement>(null);

  // License Login state
  const [loginUserId, setLoginUserId] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  const [isFullscreen, setIsFullscreen] = useState<boolean>(() => isAppFullscreen());
  const gatewayMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setIsFullscreen(isAppFullscreen());
    return subscribeAppFullscreen(() => {
      setIsFullscreen(isAppFullscreen());
    });
  }, []);

  useEffect(() => {
    if (view !== 'gateway') return;
    const id = window.setTimeout(() => {
      const active = document.activeElement as HTMLElement | null;
      const inInput =
        active &&
        (active.tagName === 'INPUT' ||
          active.tagName === 'TEXTAREA' ||
          active.tagName === 'SELECT' ||
          active.isContentEditable);
      if (!inInput) {
        gatewayMenuRef.current?.focus({ preventScroll: true });
      }
    }, 10);
    return () => window.clearTimeout(id);
  }, [view]);

  const navigateView = useCallback((next: GatewayView) => {
    setError('');
    setNotice('');
    setShowAuthProviderHelp(false);
    setShowSuperAdminSetupLink(false);
    setView(next);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (!isAppFullscreen()) {
        await enterAppFullscreen();
      } else {
        await exitAppFullscreen();
      }
    } catch {
      // Ignore browser/iframe restrictions cleanly
    }
  };

  const handleImportLicenseFile = async (file: File | null) => {
    if (!file) return;
    setError('');
    setNotice('');
    try {
      const text = await file.text();
      const parsed = parseOfflineLicenseFile(text);
      setImportedOfflineToken(parsed.offlineKey);
      setActivationKey(parsed.activationKey || parsed.offlineKey);
      setImportedPublicKeyPem(parsed.publicKeyPem || '');
      setNotice('Offline license file loaded. Choose your User ID and Password below to activate.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read license file.');
    } finally {
      if (licFileInputRef.current) licFileInputRef.current.value = '';
    }
  };

  const handleActivateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    ensureAppFullscreenIfPreferred();
    setError('');
    setNotice('');
    setShowAuthProviderHelp(false);
    setShowSuperAdminSetupLink(false);

    const rawKey = activationKey.trim();
    const effectiveOfflineToken =
      importedOfflineToken || (isOfflineSignedKey(rawKey) ? rawKey.replace(/\s+/g, '') : '');
    const offlineMode = Boolean(effectiveOfflineToken);
    const cleanKey = offlineMode ? effectiveOfflineToken : rawKey.toUpperCase();
    const cleanId = activateUserId.trim();

    if (!cleanKey) {
      setError('Please enter your Activation Key or import a .lic file.');
      return;
    }
    if (!cleanId) {
      setError('Please choose your Login ID.');
      return;
    }
    if (activatePassword.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    if (activatePassword !== activateRetypePassword) {
      setError('Password and Retype Password do not match.');
      return;
    }

    setLoading(true);
    try {
      if (offlineMode) {
        const res = await activateOfflineLicense({
          offlineKey: cleanKey,
          userId: cleanId,
          password: activatePassword,
          retypePassword: activateRetypePassword,
          publicKeyPem: importedPublicKeyPem || undefined,
        });
        setActivationKey('');
        setImportedOfflineToken('');
        setImportedPublicKeyPem('');
        setActivateUserId('');
        setActivatePassword('');
        setActivateRetypePassword('');
        setLoginUserId(res.userId);
        setLoginPassword('');
        setView('login');
        setNotice(
          `Offline license activated for ${res.customerName} (${res.planName}). Sign in below using your Login ID and Password.`
        );
        return;
      }

      // Check if this short key (e.g. SA-EGRF-4LWC-N8FL) is enabled as an Offline Key on the server
      const shortOffline = await tryActivateOfflineByShortKey({
        activationKey: cleanKey,
        userId: cleanId,
        password: activatePassword,
        retypePassword: activateRetypePassword,
      });
      if (shortOffline.found) {
        setActivationKey('');
        setImportedOfflineToken('');
        setImportedPublicKeyPem('');
        setActivateUserId('');
        setActivatePassword('');
        setActivateRetypePassword('');
        setLoginUserId(shortOffline.userId);
        setLoginPassword('');
        setView('login');
        setNotice(
          `Offline license activated for ${shortOffline.customerName} (${shortOffline.planName}). Sign in below using your Login ID and Password.`
        );
        return;
      }

      const res = await activateLicense({
        activationKey: cleanKey,
        userId: cleanId,
        password: activatePassword,
        retypePassword: activateRetypePassword,
      });
      void syncOfflinePublicKeyFromServer();
      setActivationKey('');
      setImportedOfflineToken('');
      setImportedPublicKeyPem('');
      setActivateUserId('');
      setActivatePassword('');
      setActivateRetypePassword('');
      setLoginUserId(res.userId);
      setLoginPassword('');
      setView('login');
      setNotice(
        `License activated for ${res.customerName} (${res.planName}). Sign in below using your Login ID and Password.`
      );
    } catch (err) {
      if (!offlineMode) {
        setShowAuthProviderHelp(isEmailPasswordDisabledError(err));
      }
      setError(err instanceof Error ? err.message : 'License activation failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleLicenseLoginSubmit = async (e: FormEvent) => {
    e.preventDefault();
    ensureAppFullscreenIfPreferred();
    setError('');
    setNotice('');
    setShowAuthProviderHelp(false);
    setShowSuperAdminSetupLink(false);
    const cleanId = loginUserId.trim();
    if (!cleanId || !loginPassword) {
      setError('Please enter both your Login ID and Password.');
      return;
    }
    setLoading(true);
    try {
      if (!isSuperAdminEmail(cleanId) && onOfflineLicenseLogin) {
        const offlineUser = await verifyOfflineLicenseLogin({
          userId: cleanId,
          password: loginPassword,
        });
        if (offlineUser) {
          onOfflineLicenseLogin({ user: offlineUser });
          return;
        }
      }

      const res = await loginWithLicense({
        userId: cleanId,
        password: loginPassword,
      });
      if (res.role === 'super_admin') {
        onOpenSuperAdmin();
        return;
      }
      onLicenseLogin({ user: res.user });
    } catch (err) {
      const disabled = isEmailPasswordDisabledError(err);
      setShowAuthProviderHelp(disabled);
      if (!disabled && isSuperAdminEmail(cleanId)) {
        setShowSuperAdminSetupLink(true);
      }
      setError(err instanceof Error ? err.message : 'Sign in failed.');
    } finally {
      setLoading(false);
    }
  };

  const activateOption = useCallback(
    (optId: GatewayOption['id']) => {
      setError('');
      setNotice('');
      setShowAuthProviderHelp(false);
      setShowSuperAdminSetupLink(false);
      if (optId === 'free') {
        ensureAppFullscreenIfPreferred();
        onStartFreeWorkspace();
        return;
      }
      setView(optId);
    },
    [onStartFreeWorkspace]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (e.key === 'Escape' && view !== 'gateway') {
        e.preventDefault();
        e.stopPropagation();
        navigateView('gateway');
        return;
      }

      if (loading) return;

      // Alt+A / Alt+L / Alt+W / Alt+F / Alt+S work from any sub-view (even inside inputs)
      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        const idx = GATEWAY_OPTIONS.findIndex((o) => matchesCharKey(e, o.hotkey));
        if (idx >= 0) {
          e.preventDefault();
          e.stopPropagation();
          setActiveIndex(idx);
          activateOption(GATEWAY_OPTIONS[idx].id);
          return;
        }
      }

      if (inInput) return;

      // Plain A / L / W / F / S hotkeys work on Gateway, Modules, and Shortcuts screens
      if (
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        (view === 'gateway' || view === 'modules' || view === 'shortcuts')
      ) {
        const idx = GATEWAY_OPTIONS.findIndex((o) => matchesCharKey(e, o.hotkey));
        if (idx >= 0) {
          e.preventDefault();
          e.stopPropagation();
          setActiveIndex(idx);
          activateOption(GATEWAY_OPTIONS[idx].id);
          return;
        }
      }

      if (view !== 'gateway') return;

      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        setActiveIndex((i) => (i + 1) % GATEWAY_OPTIONS.length);
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        setActiveIndex((i) => (i - 1 + GATEWAY_OPTIONS.length) % GATEWAY_OPTIONS.length);
      } else if (e.key === 'Home') {
        e.preventDefault();
        e.stopPropagation();
        setActiveIndex(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        e.stopPropagation();
        setActiveIndex(GATEWAY_OPTIONS.length - 1);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        const chosen = GATEWAY_OPTIONS[activeIndex];
        if (chosen) activateOption(chosen.id);
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [activeIndex, activateOption, loading, navigateView, view]);

  const activeShowcase = SHOWCASE_TABS.find((t) => t.id === showcaseTab) || SHOWCASE_TABS[0];

  const dialogTitle =
    view === 'gateway'
      ? 'Gateway of Smart Accounting'
      : view === 'activate'
        ? 'Activate New License'
        : view === 'login'
          ? 'License Sign In'
          : view === 'modules'
            ? 'Suite Modules & Capabilities'
            : 'Desktop Shortcut Keys';

  const navItems: { id: GatewayView; label: string }[] = [
    { id: 'gateway', label: 'Gateway' },
    { id: 'login', label: 'License Login' },
    { id: 'activate', label: 'Activate License' },
    { id: 'modules', label: 'Modules' },
    { id: 'shortcuts', label: 'Shortcuts' },
  ];

  return (
    <div className="h-[100dvh] w-screen overflow-hidden flex flex-col bg-[var(--sa-bg)] text-[var(--sa-text)]">
      {/* Classic ERP Top Title & Menu Bar (3-zone layout) */}
      <header className="h-10 px-4 sm:px-6 bg-[#152c4e] dark:bg-[#0f1d33] text-white border-b border-black/30 flex items-center justify-between gap-4 shrink-0 z-30">
        <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
          <BrandMark size={22} />
          <span className="font-display font-bold text-[14.5px] tracking-tight text-white whitespace-nowrap shrink-0">
            Smart Accounting (Classic Edition)
          </span>
        </div>

        <nav className="hidden lg:flex items-center gap-6 text-[12.5px] font-medium text-white/80">
          {navItems.map((item) => {
            const active = view === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateView(item.id)}
                className={`h-10 inline-flex items-center border-b-2 cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'border-[#5eead4] text-white font-semibold'
                    : 'border-transparent hover:text-white'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            data-fullscreen-toggle="true"
            onClick={() => void toggleFullscreen()}
            className="h-7 px-2 rounded-[2px] hover:bg-white/10 inline-flex items-center gap-1.5 text-[11.5px] font-medium text-white/85 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            title={isFullscreen ? 'Exit Full Screen' : 'Full Screen'}
            aria-label={isFullscreen ? 'Exit Full Screen' : 'Full Screen'}
          >
            {isFullscreen ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
            <span className="hidden sm:inline">{isFullscreen ? 'Exit Full' : 'Full Screen'}</span>
          </button>

          <button
            type="button"
            onClick={() => navigateView('login')}
            className="h-7 px-3 rounded-[2px] bg-[#0d7468] hover:bg-[#0a5e54] text-white text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
          >
            <LogIn className="w-3.5 h-3.5" />
            <span>License Login</span>
          </button>
        </div>
      </header>

      {/* Main Edge-to-Edge Classic Desktop Accounting Window */}
      <main className="flex-1 min-h-0 overflow-y-auto lg:overflow-hidden p-0 flex flex-col items-stretch justify-start lg:justify-stretch">
        <div className="w-full h-auto lg:h-full bg-[var(--sa-surface)] overflow-hidden grid grid-cols-1 lg:grid-cols-12 lg:divide-x divide-[var(--sa-border-strong)]">
          {/* Left Pane: Classic Ledger Overview & Specification Sheet */}
          <section className="lg:col-span-6 flex flex-col min-w-0 min-h-0">
            {/* Subtle Ledger Sheet Sub-Header */}
            <div className="h-8 px-5 bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border)] flex items-center justify-between gap-3 shrink-0">
              <span className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#152c4e] dark:text-[#cbd8ea] whitespace-nowrap">
                Global Software
              </span>
              <span className="font-mono text-[11px] text-[var(--sa-muted)] whitespace-nowrap">
                Financial Accounting ERP
              </span>
            </div>

            <div className="flex-1 min-h-0 flex flex-col justify-between px-5 sm:px-7 py-4 gap-3 overflow-y-auto lg:overflow-hidden">
              {/* Authoritative Brand Masthead */}
              <div className="space-y-1.5 pb-3 border-b-2 border-[#152c4e] dark:border-[#36496b] shrink-0">
                <div className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-[var(--sa-accent-text)]">
                  Double-Entry · Inventory · Statutory
                </div>
                <h1 className="font-display text-[22px] sm:text-[26px] leading-[1.15] font-bold tracking-tight text-[#152c4e] dark:text-white">
                  Smart Accounting
                </h1>
                <p className="text-[12.5px] text-[var(--sa-text-secondary)] leading-snug max-w-[58ch]">
                  A classic keyboard-driven ledger built for multi-country GST, VAT, and Sales Tax
                  accounting, slab-based invoicing, godown inventory, and audit-ready financial
                  statements.
                </p>
              </div>

              {/* Classic Ruled Capabilities Ledger Table */}
              <div className="flex-1 min-h-0 flex flex-col justify-center">
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left">
                    <thead>
                      <tr className="border-b border-[var(--sa-border-strong)] text-[10.5px] font-bold uppercase tracking-[0.08em] text-[var(--sa-muted)]">
                        <th className="py-1.5 pr-3 w-10 font-mono font-semibold">No.</th>
                        <th className="py-1.5 pr-3">Module / Capability</th>
                        <th className="py-1.5 text-right whitespace-nowrap">Scope</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--sa-border)]">
                      {CAPABILITY_LEDGER.map((row) => (
                        <tr key={row.index} className="align-top">
                          <td className="py-2.5 lg:py-3 pr-3 font-mono text-[11.5px] font-semibold text-[var(--sa-accent-text)] tabular-nums">
                            {row.index}
                          </td>
                          <td className="py-2.5 lg:py-3 pr-4">
                            <div className="text-[13.5px] font-bold text-[#152c4e] dark:text-[#eef4fb] leading-snug">
                              {row.title}
                            </div>
                            <p className="text-[12px] text-[var(--sa-muted)] leading-snug mt-0.5">
                              {row.detail}
                            </p>
                          </td>
                          <td className="py-2.5 lg:py-3 text-right font-mono text-[11px] font-semibold text-[var(--sa-text-secondary)] whitespace-nowrap tabular-nums">
                            {row.scope}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Classic Double-Rule Accounting Summary Footer */}
                <div className="mt-2 pt-2 pb-1 border-t border-[var(--sa-border-strong)] border-b-[3px] border-b-[#152c4e]/25 dark:border-b-[#5eead4]/35 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[11.5px] font-mono text-[var(--sa-text-secondary)] tabular-nums">
                  <span>14 Voucher Types</span>
                  <span aria-hidden="true" className="text-[var(--sa-border-strong)]">
                    |
                  </span>
                  <span>GST · VAT · Sales Tax</span>
                  <span aria-hidden="true" className="text-[var(--sa-border-strong)]">
                    |
                  </span>
                  <span>Admin · Accountant · Staff</span>
                </div>
              </div>
            </div>

            {/* Left Pane Footer Bar */}
            <div className="px-5 py-2 bg-[var(--sa-surface-alt)] border-t border-[var(--sa-border)] flex flex-wrap items-center justify-between gap-3 shrink-0">
              <span className="text-[11.5px] text-[var(--sa-muted)]">
                Offline preview available · Date locked to today
              </span>
              <button
                type="button"
                onClick={onStartFreeWorkspace}
                disabled={loading}
                className="sa-btn !rounded-[2px] !text-[12px] !min-h-[28px]"
              >
                <Play className="w-3.5 h-3.5 text-[var(--sa-accent-text)]" />
                <span>Start Free Workspace</span>
              </button>
            </div>
          </section>

          {/* Right Pane: Classic Desktop Gateway & Authentication Dialog */}
          <section className="lg:col-span-6 flex flex-col min-w-0 min-h-0 border-t border-[var(--sa-border-strong)] lg:border-t-0">
            {/* Authoritative Financial Navy Dialog Title Bar */}
            <div className="h-8 px-5 bg-[#152c4e] dark:bg-[#132238] text-white border-b border-black/25 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <ShieldCheck className="w-3.5 h-3.5 text-[#5eead4] shrink-0" />
                <span className="text-[11px] font-bold uppercase tracking-[0.08em] truncate">
                  {dialogTitle}
                </span>
              </div>
              {view !== 'gateway' ? (
                <button
                  type="button"
                  onClick={() => navigateView('gateway')}
                  aria-label="Back to gateway options"
                  className="px-2 py-0.5 rounded-[2px] hover:bg-white/15 text-[11px] font-mono inline-flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <span>Esc</span>
                  <X className="w-3.5 h-3.5" />
                </button>
              ) : (
                <span className="font-mono text-[10.5px] text-white/75 whitespace-nowrap shrink-0">
                  L · A · W · F · S
                </span>
              )}
            </div>

            {/* Dialog Main Body */}
            <div className="flex-1 min-h-0 flex flex-col px-5 sm:px-7 py-4 gap-3 overflow-y-auto lg:overflow-hidden">
              {/* Sub-view return header (hidden on gateway to keep it ultra clean) */}
              {view !== 'gateway' && (
                <div className="flex items-center justify-between gap-3 pb-3 border-b border-[var(--sa-border)]">
                  <div>
                    <h2 className="font-display text-[17px] font-bold text-[#152c4e] dark:text-white leading-tight">
                      {dialogTitle}
                    </h2>
                    <p className="text-[12px] text-[var(--sa-muted)] mt-0.5">
                      {view === 'login'
                        ? 'Enter your activated License ID and Password to open your books.'
                        : view === 'activate'
                          ? 'Register your Activation Key once to create your custom Login ID.'
                          : view === 'modules'
                            ? 'Inspect core capabilities across tax, billing, stock & reporting.'
                            : 'Keyboard shortcuts available on the Gateway screen.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigateView('gateway')}
                    className="sa-btn !rounded-[2px] !min-h-[28px] !px-2.5 !text-[11.5px]"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Back</span>
                  </button>
                </div>
              )}

              {/* Error & Notice Banners */}
              {error && (
                <div
                  role="alert"
                  className="rounded-[2px] border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 px-3 py-2 text-[12px] font-medium space-y-1.5"
                >
                  <div>{error}</div>
                  {showAuthProviderHelp && (
                    <div>
                      <a
                        href={getFirebaseProvidersUrl()}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-bold underline text-[#152c4e] dark:text-[#5eead4]"
                      >
                        Open Firebase Authentication Providers → Enable Email/Password
                      </a>
                    </div>
                  )}
                  {showSuperAdminSetupLink && (
                    <div className="pt-0.5 flex flex-wrap items-center gap-4">
                      <button
                        type="button"
                        disabled={loading}
                        onClick={async () => {
                          setLoading(true);
                          setError('');
                          setNotice('');
                          try {
                            await sendSuperAdminPasswordReset(SUPER_ADMIN_EMAIL);
                            setShowSuperAdminSetupLink(false);
                            setNotice(
                              `Password reset link sent to ${SUPER_ADMIN_EMAIL}. Open your Gmail link to set your password, then sign in directly.`
                            );
                          } catch (err) {
                            setError(
                              err instanceof Error ? err.message : 'Unable to send reset email.'
                            );
                          } finally {
                            setLoading(false);
                          }
                        }}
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
                </div>
              )}

              {notice && (
                <div className="rounded-[2px] border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 px-3 py-2 text-[12px] font-medium">
                  {notice}
                </div>
              )}

              {/* GATEWAY MENU VIEW */}
              {view === 'gateway' && (
                <div className="flex-1 min-h-0 flex flex-col justify-between gap-3">
                  <div
                    ref={gatewayMenuRef}
                    tabIndex={-1}
                    className="flex-1 min-h-0 flex flex-col justify-center outline-none"
                  >
                    <div className="pb-1.5 border-b-2 border-[#152c4e] dark:border-[#36496b] flex items-center justify-between text-[11px] font-bold uppercase tracking-[0.08em] text-[#152c4e] dark:text-[#cbd8ea] shrink-0">
                      <span>Select Access Mode</span>
                      <span className="font-mono font-normal text-[var(--sa-muted)] normal-case tracking-normal">
                        ↑ ↓ + Enter
                      </span>
                    </div>

                    <div className="divide-y divide-[var(--sa-border)] border-b border-[var(--sa-border)]">
                      {GATEWAY_OPTIONS.map((opt, idx) => {
                        const isActive = idx === activeIndex;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            disabled={loading}
                            onMouseEnter={() => setActiveIndex(idx)}
                            onFocus={() => setActiveIndex(idx)}
                            onClick={() => {
                              setActiveIndex(idx);
                              activateOption(opt.id);
                            }}
                            className={`w-full px-3.5 py-2.5 lg:py-3.5 text-left flex items-center justify-between gap-3 cursor-pointer transition-colors focus-visible:outline-none ${
                              isActive
                                ? 'bg-[#152c4e] dark:bg-[#0d7468] text-white'
                                : 'bg-transparent hover:bg-[var(--sa-surface-alt)] text-[var(--sa-text)]'
                            }`}
                          >
                            <div className="flex items-center gap-3.5 min-w-0">
                              <span
                                className={`w-7 h-7 rounded-[2px] font-mono text-[12px] font-bold inline-flex items-center justify-center shrink-0 border ${
                                  isActive
                                    ? 'bg-white/15 border-white/35 text-[#5eead4]'
                                    : 'bg-[var(--sa-surface-alt)] border-[var(--sa-border-strong)] text-[#095e54] dark:text-[#5eead4]'
                                }`}
                              >
                                {opt.hotkey}
                              </span>
                              <div className="min-w-0">
                                <div className="text-[14px] font-bold leading-snug truncate">
                                  {opt.label}
                                </div>
                                <div
                                  className={`text-[12px] leading-snug truncate mt-0.5 ${
                                    isActive ? 'text-white/80' : 'text-[var(--sa-muted)]'
                                  }`}
                                >
                                  {opt.sublabel}
                                </div>
                              </div>
                            </div>
                            <ChevronRight
                              className={`w-4 h-4 shrink-0 ${
                                isActive ? 'text-[#5eead4]' : 'text-[var(--sa-muted)]'
                              }`}
                            />
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Clean Hairline Onboarding Sequence (No nested boxes) */}
                  <div className="pt-2.5 border-t border-[var(--sa-border)] grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-0 sm:divide-x divide-[var(--sa-border)] shrink-0">
                    <div className="sm:pr-4">
                      <div className="font-mono text-[10.5px] font-bold text-[var(--sa-accent-text)]">
                        01 · LICENSE KEY
                      </div>
                      <div className="text-[12px] font-semibold text-[var(--sa-text)] mt-0.5">
                        Obtain activation key
                      </div>
                    </div>
                    <div className="sm:px-4">
                      <div className="font-mono text-[10.5px] font-bold text-[var(--sa-accent-text)]">
                        02 · ACTIVATE ONCE
                      </div>
                      <div className="text-[12px] font-semibold text-[var(--sa-text)] mt-0.5">
                        Set your ID &amp; password
                      </div>
                    </div>
                    <div className="sm:pl-4">
                      <div className="font-mono text-[10.5px] font-bold text-[var(--sa-accent-text)]">
                        03 · OPEN LEDGERS
                      </div>
                      <div className="text-[12px] font-semibold text-[var(--sa-text)] mt-0.5">
                        Manage billing &amp; tax
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* LICENSE LOGIN VIEW (Classic Desktop Aligned Form) */}
              {view === 'login' && (
                <div className="flex-1 flex flex-col justify-between gap-5">
                  <form onSubmit={handleLicenseLoginSubmit} className="space-y-4 select-text">
                    <div className="divide-y divide-[var(--sa-border)] border-y border-[var(--sa-border)]">
                      <div className="py-3 grid grid-cols-1 sm:grid-cols-[130px_1fr] items-center gap-2">
                        <label
                          htmlFor="login-user-id"
                          className="text-[12.5px] font-semibold text-[#152c4e] dark:text-[#cbd8ea] flex items-center justify-between sm:pr-2"
                        >
                          <span>User ID</span>
                          <span className="hidden sm:inline font-mono text-[var(--sa-muted)]">
                            :
                          </span>
                        </label>
                        <div className="relative">
                          <UserCheck className="w-4 h-4 text-[var(--sa-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="login-user-id"
                            type="text"
                            autoFocus
                            required
                            value={loginUserId}
                            onChange={(e) => setLoginUserId(e.target.value)}
                            placeholder="Enter your activated Login ID"
                            className="sa-input w-full !pl-9 !min-h-[36px] !rounded-[2px]"
                          />
                        </div>
                      </div>

                      <div className="py-3 grid grid-cols-1 sm:grid-cols-[130px_1fr] items-center gap-2">
                        <label
                          htmlFor="login-password"
                          className="text-[12.5px] font-semibold text-[#152c4e] dark:text-[#cbd8ea] flex items-center justify-between sm:pr-2"
                        >
                          <span>Password</span>
                          <span className="hidden sm:inline font-mono text-[var(--sa-muted)]">
                            :
                          </span>
                        </label>
                        <div className="relative">
                          <KeyRound className="w-4 h-4 text-[var(--sa-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="login-password"
                            type={showLoginPassword ? 'text' : 'password'}
                            required
                            value={loginPassword}
                            onChange={(e) => setLoginPassword(e.target.value)}
                            placeholder="Enter your password"
                            className="sa-input w-full !pl-9 !pr-9 !min-h-[36px] !rounded-[2px]"
                          />
                          <button
                            type="button"
                            onClick={() => setShowLoginPassword((prev) => !prev)}
                            aria-label={showLoginPassword ? 'Hide password' : 'Show password'}
                            className="w-7 h-7 inline-flex items-center justify-center text-[var(--sa-muted)] hover:text-[var(--sa-text)] absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer"
                          >
                            {showLoginPassword ? (
                              <EyeOff className="w-4 h-4" />
                            ) : (
                              <Eye className="w-4 h-4" />
                            )}
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <button
                        type="button"
                        onClick={() => navigateView('activate')}
                        className="text-[12px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer"
                      >
                        New license? Activate here →
                      </button>
                      <button
                        type="submit"
                        disabled={loading}
                        className="sa-btn-primary !min-h-[36px] !px-5 !rounded-[2px]"
                      >
                        <LogIn className="w-4 h-4" />
                        <span>{loading ? 'Signing In...' : 'Sign In to Workspace'}</span>
                      </button>
                    </div>
                  </form>

                  <div className="pt-3 border-t border-[var(--sa-border)] flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--sa-muted)]">
                    <span>Want to explore without a license?</span>
                    <button
                      type="button"
                      onClick={onStartFreeWorkspace}
                      disabled={loading}
                      className="font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer"
                    >
                      Open Free Preview Instead →
                    </button>
                  </div>
                </div>
              )}

              {/* ACTIVATE NEW LICENSE VIEW (Classic Desktop Aligned Form) */}
              {view === 'activate' && (
                <div className="flex-1 flex flex-col justify-between gap-4">
                  <form onSubmit={handleActivateSubmit} className="space-y-4 select-text">
                    <div className="divide-y divide-[var(--sa-border)] border-y border-[var(--sa-border)]">
                      <div className="py-2.5 grid grid-cols-1 sm:grid-cols-[145px_1fr] items-center gap-2">
                        <label
                          htmlFor="act-key"
                          className="text-[12.5px] font-semibold text-[#152c4e] dark:text-[#cbd8ea] flex items-center justify-between sm:pr-2"
                        >
                          <span>Activation Key</span>
                          <span className="hidden sm:inline font-mono text-[var(--sa-muted)]">
                            :
                          </span>
                        </label>
                        <div className="flex items-center gap-2">
                          <div className="relative flex-1 min-w-0">
                            <KeyRound className="w-4 h-4 text-[var(--sa-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              id="act-key"
                              type="text"
                              autoFocus
                              required
                              value={activationKey}
                              onChange={(e) => {
                                const val = e.target.value;
                                const trimmed = val.trimStart();
                                if (importedOfflineToken) setImportedOfflineToken('');
                                if (
                                  trimmed.startsWith('SAO1.') ||
                                  trimmed.startsWith('sao1.')
                                ) {
                                  setActivationKey(val.trim());
                                } else {
                                  setActivationKey(val.toUpperCase());
                                  if (importedPublicKeyPem) setImportedPublicKeyPem('');
                                }
                              }}
                              placeholder="SA-XXXX-XXXX-XXXX"
                              className={`sa-input w-full !pl-9 !min-h-[34px] !rounded-[2px] font-mono ${
                                isOfflineSignedKey(activationKey) ? '' : 'uppercase'
                              }`}
                            />
                          </div>
                          <input
                            ref={licFileInputRef}
                            type="file"
                            accept=".lic,.json,.txt"
                            className="hidden"
                            onChange={(e) => {
                              void handleImportLicenseFile(e.target.files?.[0] || null);
                            }}
                          />
                          <button
                            type="button"
                            onClick={() => licFileInputRef.current?.click()}
                            className="sa-btn !min-h-[34px] !px-2.5 !text-[12px] !rounded-[2px] shrink-0 cursor-pointer"
                            title="Import signed .lic file issued by Super Admin Panel"
                          >
                            <Upload className="w-3.5 h-3.5" />
                            <span>Import .lic</span>
                          </button>
                        </div>
                      </div>

                      <div className="py-2.5 grid grid-cols-1 sm:grid-cols-[145px_1fr] items-center gap-2">
                        <label
                          htmlFor="act-user-id"
                          className="text-[12.5px] font-semibold text-[#152c4e] dark:text-[#cbd8ea] flex items-center justify-between sm:pr-2"
                        >
                          <span>User ID</span>
                          <span className="hidden sm:inline font-mono text-[var(--sa-muted)]">
                            :
                          </span>
                        </label>
                        <div className="relative">
                          <UserCheck className="w-4 h-4 text-[var(--sa-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="act-user-id"
                            type="text"
                            required
                            value={activateUserId}
                            onChange={(e) => setActivateUserId(e.target.value)}
                            placeholder="Choose ID (e.g. ganesh_traders)"
                            className="sa-input w-full !pl-9 !min-h-[34px] !rounded-[2px]"
                          />
                        </div>
                      </div>

                      <div className="py-2.5 grid grid-cols-1 sm:grid-cols-[145px_1fr] items-center gap-2">
                        <label
                          htmlFor="act-pass"
                          className="text-[12.5px] font-semibold text-[#152c4e] dark:text-[#cbd8ea] flex items-center justify-between sm:pr-2"
                        >
                          <span>Password</span>
                          <span className="hidden sm:inline font-mono text-[var(--sa-muted)]">
                            :
                          </span>
                        </label>
                        <div className="relative">
                          <KeyRound className="w-4 h-4 text-[var(--sa-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="act-pass"
                            type={showActivatePassword ? 'text' : 'password'}
                            required
                            value={activatePassword}
                            onChange={(e) => setActivatePassword(e.target.value)}
                            placeholder="Min 6 characters"
                            className="sa-input w-full !pl-9 !pr-9 !min-h-[34px] !rounded-[2px]"
                          />
                          <button
                            type="button"
                            onClick={() => setShowActivatePassword((prev) => !prev)}
                            aria-label={showActivatePassword ? 'Hide password' : 'Show password'}
                            className="w-7 h-7 inline-flex items-center justify-center text-[var(--sa-muted)] hover:text-[var(--sa-text)] absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer"
                          >
                            {showActivatePassword ? (
                              <EyeOff className="w-4 h-4" />
                            ) : (
                              <Eye className="w-4 h-4" />
                            )}
                          </button>
                        </div>
                      </div>

                      <div className="py-2.5 grid grid-cols-1 sm:grid-cols-[145px_1fr] items-center gap-2">
                        <label
                          htmlFor="act-retype"
                          className="text-[12.5px] font-semibold text-[#152c4e] dark:text-[#cbd8ea] flex items-center justify-between sm:pr-2"
                        >
                          <span>Retype Password</span>
                          <span className="hidden sm:inline font-mono text-[var(--sa-muted)]">
                            :
                          </span>
                        </label>
                        <div className="relative">
                          <KeyRound className="w-4 h-4 text-[var(--sa-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="act-retype"
                            type={showActivatePassword ? 'text' : 'password'}
                            required
                            value={activateRetypePassword}
                            onChange={(e) => setActivateRetypePassword(e.target.value)}
                            placeholder="Re-enter password"
                            className="sa-input w-full !pl-9 !min-h-[34px] !rounded-[2px]"
                          />
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <button
                        type="button"
                        onClick={() => navigateView('login')}
                        className="text-[12px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer"
                      >
                        Already activated? Login →
                      </button>
                      <button
                        type="submit"
                        disabled={loading}
                        className="sa-btn-primary !min-h-[36px] !px-5 !rounded-[2px]"
                      >
                        {loading ? 'Activating...' : 'Activate License'}
                      </button>
                    </div>
                  </form>
                </div>
              )}

              {/* SUITE MODULES VIEW */}
              {view === 'modules' && (
                <div className="flex-1 flex flex-col justify-between gap-4">
                  <div className="space-y-4">
                    {/* Crisp underline tabs */}
                    <div className="flex flex-wrap border-b border-[var(--sa-border-strong)] gap-4">
                      {SHOWCASE_TABS.map((tab) => {
                        const active = tab.id === showcaseTab;
                        return (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() => setShowcaseTab(tab.id)}
                            className={`pb-2 text-[12px] font-semibold border-b-2 -mb-px cursor-pointer whitespace-nowrap transition-colors ${
                              active
                                ? 'border-[#152c4e] dark:border-[#5eead4] text-[#152c4e] dark:text-[#5eead4]'
                                : 'border-transparent text-[var(--sa-muted)] hover:text-[var(--sa-text)]'
                            }`}
                          >
                            {tab.label}
                          </button>
                        );
                      })}
                    </div>

                    <div className="space-y-3">
                      <h3 className="font-display text-[15px] font-bold text-[#152c4e] dark:text-white leading-snug">
                        {activeShowcase.headline}
                      </h3>

                      <div className="divide-y divide-[var(--sa-border)] border-y border-[var(--sa-border)] text-[12px]">
                        <div className="py-2 grid grid-cols-[88px_1fr] gap-3">
                          <span className="font-mono font-semibold text-[var(--sa-muted)]">
                            Workflow
                          </span>
                          <span className="text-[var(--sa-text-secondary)]">
                            {activeShowcase.mechanism}
                          </span>
                        </div>
                        <div className="py-2 grid grid-cols-[88px_1fr] gap-3">
                          <span className="font-mono font-semibold text-[var(--sa-muted)]">
                            Result
                          </span>
                          <span className="text-[var(--sa-text)] font-medium">
                            {activeShowcase.outcome}
                          </span>
                        </div>
                      </div>

                      <ul className="space-y-1.5 text-[12.5px] text-[var(--sa-text-secondary)]">
                        {activeShowcase.points.map((pt, i) => (
                          <li key={pt} className="flex items-baseline gap-2.5">
                            <span className="font-mono text-[11px] font-bold text-[var(--sa-accent-text)] shrink-0 tabular-nums">
                              0{i + 1}
                            </span>
                            <span>{pt}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => activateOption('activate')}
                      className="sa-btn-primary !rounded-[2px]"
                    >
                      <span>Activate New License</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}

              {/* DESKTOP SHORTCUTS VIEW */}
              {view === 'shortcuts' && (
                <div className="flex-1 flex flex-col justify-between gap-4">
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-left">
                      <thead>
                        <tr className="border-b border-[var(--sa-border-strong)] text-[10.5px] font-bold uppercase tracking-[0.08em] text-[var(--sa-muted)]">
                          <th className="py-2 pr-4 w-24">Key</th>
                          <th className="py-2">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--sa-border)] text-[12.5px]">
                        {DESKTOP_SHORTCUTS.map((sc) => (
                          <tr key={sc.key}>
                            <td className="py-2.5 pr-4 font-mono font-bold text-[#152c4e] dark:text-[#5eead4] whitespace-nowrap tabular-nums">
                              {sc.key}
                            </td>
                            <td className="py-2.5 text-[var(--sa-text-secondary)]">{sc.desc}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => activateOption('login')}
                      className="sa-btn-primary !rounded-[2px]"
                    >
                      <span>Go to License Login</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Right Pane Footer Bar */}
            <div className="px-5 py-2 bg-[var(--sa-surface-alt)] border-t border-[var(--sa-border)] flex flex-wrap items-center justify-between gap-2 text-[11.5px] shrink-0">
              <span className="text-[var(--sa-muted)]">
                For license key:{' '}
                <a
                  href={LICENSE_PORTAL_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold text-[var(--sa-accent-text)] hover:underline break-all"
                >
                  global-software-solutions-website.ai.studio
                </a>
              </span>
              <span className="font-mono text-[11px] text-[var(--sa-text-secondary)] whitespace-nowrap">
                Isolated Cloud Books
              </span>
            </div>
          </section>
        </div>
      </main>

      {/* Bottom Classic ERP Status & Copyright Bar */}
      <footer className="min-h-7 px-4 sm:px-6 py-0.5 bg-[var(--sa-surface)] border-t border-[var(--sa-border-strong)] flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[11px] text-[var(--sa-muted)] shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          {view !== 'gateway' ? (
            <button
              type="button"
              onClick={() => navigateView('gateway')}
              className="font-semibold text-[var(--sa-text)] hover:underline cursor-pointer whitespace-nowrap"
            >
              <span className="font-mono text-[var(--sa-accent-text)]">Esc:</span> Back to Gateway
            </button>
          ) : (
            <span className="whitespace-nowrap">
              <span className="font-mono font-semibold text-[#152c4e] dark:text-[#5eead4]">
                ↑ ↓ / Enter:
              </span>{' '}
              Select gateway option
            </span>
          )}
          <span className="hidden md:inline text-[var(--sa-border-strong)]" aria-hidden="true">
            |
          </span>
          <span className="hidden md:inline truncate">Smart Accounting (Classic Edition)</span>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
          <span className="font-medium text-[var(--sa-text)]">
            Copyright &copy; 2026 Global Software
          </span>
          <span className="text-[var(--sa-border-strong)]" aria-hidden="true">
            |
          </span>
          <span>
            Support:{' '}
            <a
              href="mailto:patelmunaf90@gmail.com"
              className="font-semibold text-[var(--sa-accent-text)] hover:underline"
            >
              patelmunaf90@gmail.com
            </a>
          </span>
        </div>
      </footer>
    </div>
  );
}
