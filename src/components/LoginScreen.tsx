import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  KeyRound,
  Layers,
  LogIn,
  Maximize2,
  Minimize2,
  Play,
  ShieldCheck,
  UserCheck,
  X,
} from 'lucide-react';
import { BrandMark } from './BrandMark';
import {
  enterAppFullscreen,
  exitAppFullscreen,
  isAppFullscreen,
  matchesCharKey,
  subscribeAppFullscreen,
} from '../utils/keyboard';
import {
  activateLicense,
  getFirebaseProvidersUrl,
  isEmailPasswordDisabledError,
  isSuperAdminEmail,
  loginWithLicense,
  type LicensedUserProfile,
} from '../services/licenseService';

type GatewayView = 'gateway' | 'activate' | 'login' | 'modules' | 'shortcuts';
type ShowcaseTabId = 'countries' | 'billing' | 'inventory' | 'reports' | 'keyboard';

interface GatewayOption {
  id: 'activate' | 'login' | 'free' | 'modules' | 'shortcuts';
  hotkey: string;
  label: string;
  sublabel: string;
  badge?: string;
}

const GATEWAY_OPTIONS: GatewayOption[] = [
  {
    id: 'login',
    hotkey: 'L',
    label: 'License Login',
    sublabel: 'Sign in with your Login ID & Password · Cloud Firebase Sync',
    badge: 'Cloud Sync',
  },
  {
    id: 'activate',
    hotkey: 'A',
    label: 'Activate New License',
    sublabel: 'First-time setup using Activation Key, custom ID & password',
  },
  {
    id: 'free',
    hotkey: 'W',
    label: 'Start Free Workspace',
    sublabel: 'Offline trial preview without sign-in (date locked to today)',
  },
  {
    id: 'modules',
    hotkey: 'F',
    label: 'Suite Modules & Capabilities',
    sublabel: 'Review vouchers, multi-godown inventory, GST/VAT & payroll tools',
  },
  {
    id: 'shortcuts',
    hotkey: 'S',
    label: 'Desktop Shortcut Keys',
    sublabel: 'Keyboard navigation controls for rapid voucher entry',
  },
];

const AD_CAPABILITIES = [
  {
    index: '01',
    title: 'Multi-Country Tax & Currencies',
    detail:
      '22+ country presets (India, UAE, Saudi, UK, US, EU, Singapore) with auto Currency, GST/VAT/Sales Tax & FY rules.',
  },
  {
    index: '02',
    title: 'Billing & Slab Price Lists',
    detail:
      'Pick a Price Level on Sales bills and auto-fill quantity-slab Rates and Discount % with GST, VAT, or Sales Tax.',
  },
  {
    index: '03',
    title: 'Multi-Godown & BOM Inventory',
    detail:
      'Bill directly from any Godown, view warehouse-wise closing stock, and convert raw materials via Bill of Materials.',
  },
  {
    index: '04',
    title: 'Instant Statutory & Cloud Books',
    detail:
      'Live Trial Balance, P&L, Balance Sheet, GSTR/VAT summaries, TDS, BRS & desktop keyboard speed per license.',
  },
];

const SUITE_HIGHLIGHTS = [
  {
    metric: '22+ Nations',
    label: 'Multi-Country & Currencies',
    note: 'India, UAE, Saudi, UK, USA, EU, Singapore · GST, VAT & Sales Tax',
  },
  {
    metric: '14 Types',
    label: 'Accounting & Inventory Vouchers',
    note: 'Sales, Purchase, Receipt, Payment, Contra, Journal, Orders & Challans',
  },
  {
    metric: 'Godowns + BOM',
    label: 'Warehouse & Production Control',
    note: 'Direct warehouse billing, Stock Journal transfers, and BOM recipes',
  },
  {
    metric: 'Licensed',
    label: 'Controlled Customer Access',
    note: 'Issued license keys with custom ID/password activation & audit trail',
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
  { key: 'L / A', desc: 'Open License Login or Activate New License' },
  { key: 'W', desc: 'Launch Free Workspace preview' },
  { key: 'F / S', desc: 'Browse suite modules or shortcut guide' },
  { key: '↑ / ↓', desc: 'Move selection across gateway options' },
  { key: 'Enter / Esc', desc: 'Open highlighted item or return to Gateway' },
];

interface LoginScreenProps {
  onStartFreeWorkspace: () => void;
  onLicenseLogin: (session: { user: LicensedUserProfile }) => void;
  onOpenSuperAdmin: (opts?: { notice?: string }) => void;
}

export function LoginScreen({
  onStartFreeWorkspace,
  onLicenseLogin,
  onOpenSuperAdmin,
}: LoginScreenProps) {
  const [view, setView] = useState<GatewayView>('gateway');
  const [activeIndex, setActiveIndex] = useState<number>(0);
  const [showcaseTab, setShowcaseTab] = useState<ShowcaseTabId>('countries');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [showAuthProviderHelp, setShowAuthProviderHelp] = useState(false);
  const [showSuperAdminSetupLink, setShowSuperAdminSetupLink] = useState(false);

  // Activate New License state
  const [activationKey, setActivationKey] = useState('');
  const [activateUserId, setActivateUserId] = useState('');
  const [activatePassword, setActivatePassword] = useState('');
  const [activateRetypePassword, setActivateRetypePassword] = useState('');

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

  const handleActivateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setShowAuthProviderHelp(false);
    setShowSuperAdminSetupLink(false);

    const cleanKey = activationKey.trim().toUpperCase();
    const cleanId = activateUserId.trim();

    if (!cleanKey) {
      setError('Please enter your Activation Key.');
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
      const res = await activateLicense({
        activationKey: cleanKey,
        userId: cleanId,
        password: activatePassword,
        retypePassword: activateRetypePassword,
      });
      setActivationKey('');
      setActivateUserId('');
      setActivatePassword('');
      setActivateRetypePassword('');
      setLoginUserId(res.userId);
      setLoginPassword('');
      setView('login');
      setNotice(
        `License activated for ${res.customerName} (${res.planName})! Sign in below using your Login ID and Password.`
      );
    } catch (err) {
      setShowAuthProviderHelp(isEmailPasswordDisabledError(err));
      setError(err instanceof Error ? err.message : 'License activation failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleLicenseLoginSubmit = async (e: FormEvent) => {
    e.preventDefault();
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
        setError('');
        setNotice('');
        setView('gateway');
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
      if (!e.ctrlKey && !e.metaKey && !e.altKey && (view === 'gateway' || view === 'modules' || view === 'shortcuts')) {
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
  }, [activeIndex, activateOption, loading, view]);

  const activeShowcase = SHOWCASE_TABS.find((t) => t.id === showcaseTab) || SHOWCASE_TABS[0];

  return (
    <div className="h-[100dvh] w-screen overflow-hidden flex flex-col bg-[#e6ecf4] dark:bg-[#09101d] text-[var(--sa-text)]">
      {/* Top Classic ERP Title Bar */}
      <header className="h-10 px-4 sm:px-5 bg-[#152c4e] dark:bg-[#0f1d33] text-white border-b border-black/30 flex items-center justify-between gap-4 shrink-0 z-30">
        <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
          <BrandMark size={24} />
          <span className="font-display font-bold text-[14.5px] tracking-wide text-white whitespace-nowrap shrink-0">
            Smart Accounting (Classic Edition)
          </span>
        </div>

        <nav className="hidden lg:flex items-center gap-5 text-[12px] font-semibold text-white/80">
          <button
            type="button"
            onClick={() => {
              setError('');
              setNotice('');
              setView('gateway');
            }}
            className={`hover:text-white cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
              view === 'gateway' ? 'text-white underline underline-offset-4 decoration-[#5eead4]' : ''
            }`}
          >
            Gateway
          </button>
          <button
            type="button"
            onClick={() => {
              setError('');
              setNotice('');
              setView('login');
            }}
            className={`hover:text-white cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
              view === 'login' ? 'text-white underline underline-offset-4 decoration-[#5eead4]' : ''
            }`}
          >
            License Login
          </button>
          <button
            type="button"
            onClick={() => {
              setError('');
              setNotice('');
              setView('activate');
            }}
            className={`hover:text-white cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
              view === 'activate' ? 'text-white underline underline-offset-4 decoration-[#5eead4]' : ''
            }`}
          >
            Activate License
          </button>
          <button
            type="button"
            onClick={() => {
              setError('');
              setNotice('');
              setView('modules');
            }}
            className={`hover:text-white cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
              view === 'modules' ? 'text-white underline underline-offset-4 decoration-[#5eead4]' : ''
            }`}
          >
            Suite Modules
          </button>
          <button
            type="button"
            onClick={() => {
              setError('');
              setNotice('');
              setView('shortcuts');
            }}
            className={`hover:text-white cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
              view === 'shortcuts' ? 'text-white underline underline-offset-4 decoration-[#5eead4]' : ''
            }`}
          >
            Shortcuts
          </button>
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            data-fullscreen-toggle="true"
            onClick={() => void toggleFullscreen()}
            className="h-7 px-2.5 rounded-[3px] hover:bg-white/10 inline-flex items-center gap-1.5 text-[11.5px] font-medium text-white/90 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            title={isFullscreen ? 'Exit Full Screen' : 'Full Screen'}
            aria-label={isFullscreen ? 'Exit Full Screen' : 'Full Screen'}
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">{isFullscreen ? 'Exit Full' : 'Full Screen'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setError('');
              setNotice('');
              setShowAuthProviderHelp(false);
              setShowSuperAdminSetupLink(false);
              setView('login');
            }}
            className="h-7 px-3 rounded-[3px] bg-[#0d7468] hover:bg-[#0a5e54] text-white text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
          >
            <LogIn className="w-3.5 h-3.5" />
            <span>License Login</span>
          </button>
        </div>
      </header>

      {/* Main Classic Split Workspace */}
      <main className="flex-1 min-h-0 overflow-y-auto lg:overflow-hidden px-3 sm:px-4 py-2 flex flex-col gap-2">
        <div className="w-full flex-1 min-h-0 flex flex-col gap-2">
          {/* Primary Row: Left Accounting Ledger Specification Sheet | Right Desktop Gateway Window */}
          <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-2 items-stretch">
            {/* Left Sheet: Classic Product & Capability Specification (6 cols) */}
            <section className="lg:col-span-6 min-h-0 bg-[var(--sa-surface)] border border-[#b9c7da] dark:border-[#2c3d59] rounded-[3px] overflow-hidden flex flex-col shadow-2xs">
              <div className="bg-[#eef3fa] dark:bg-[#18253b] border-b border-[#b9c7da] dark:border-[#324666] px-3.5 py-1 flex items-center justify-between gap-2 shrink-0">
                <span className="text-[11px] font-bold uppercase tracking-wide text-[#152c4e] dark:text-[#e2eaf6]">
                  Global Software · Accounting ERP Overview
                </span>
                <span className="font-mono text-[10.5px] font-semibold text-[var(--sa-accent-text)] whitespace-nowrap shrink-0">
                  Multi-Country Edition
                </span>
              </div>

              <div className="p-3 xl:p-4 flex-1 min-h-0 flex flex-col justify-between gap-2 overflow-y-auto lg:overflow-hidden">
                <div className="space-y-1 shrink-0">
                  <h1 className="font-display text-[19px] xl:text-[22px] leading-[1.16] font-bold tracking-tight text-[#152c4e] dark:text-white [text-wrap:balance]">
                    Multi-Country GST, VAT &amp; Inventory Built for Speed
                  </h1>
                  <p className="text-[12px] text-[var(--sa-text-secondary)] leading-snug">
                    Smart Accounting (Classic Edition) unifies 22+ country tax &amp; currency presets, quantity-slab Price Lists, multi-godown billing, BOM production, and statutory reports inside one keyboard-first desktop ledger.
                  </p>
                </div>

                {/* Hairline 2x2 Capability Grid (No card-in-card nesting) */}
                <div className="grid grid-cols-1 sm:grid-cols-2 border border-[#cfdbe9] dark:border-[#2c3d59] divide-y sm:divide-y-0 sm:divide-x divide-[#cfdbe9] dark:divide-[#2c3d59]">
                  {AD_CAPABILITIES.map((cap, idx) => (
                    <div
                      key={cap.index}
                      className={`px-2.5 py-2 flex flex-col justify-center gap-0.5 ${
                        idx >= 2 ? 'sm:border-t sm:border-[#cfdbe9] dark:sm:border-[#2c3d59]' : ''
                      } ${idx % 2 === 1 ? 'bg-[#fafcff] dark:bg-[#121c2e]' : ''}`}
                    >
                      <div className="text-[11.5px] font-bold text-[#152c4e] dark:text-[#e2eaf6] flex items-baseline gap-1.5">
                        <span className="font-mono text-[10.5px] font-bold text-[var(--sa-accent-text)]">
                          {cap.index}.
                        </span>
                        <span>{cap.title}</span>
                      </div>
                      <p className="text-[11px] text-[var(--sa-muted)] leading-snug">
                        {cap.detail}
                      </p>
                    </div>
                  ))}
                </div>

                {/* Inside Suite Segmented Inspector (Clean hairline strip) */}
                <div className="border border-[#cfdbe9] dark:border-[#2c3d59] shrink-0">
                  <div className="px-2.5 py-1 border-b border-[#cfdbe9] dark:border-[#2c3d59] bg-[#f4f7fb] dark:bg-[#162238] flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[10.5px] font-bold uppercase tracking-wider text-[#152c4e] dark:text-[#cbd8ea]">
                      Suite Architecture
                    </span>
                    <div className="inline-flex border border-[#b9c7da] dark:border-[#36496b] rounded-[3px] overflow-hidden bg-[var(--sa-surface)]">
                      {SHOWCASE_TABS.map((tab, i) => {
                        const active = tab.id === showcaseTab;
                        return (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() => setShowcaseTab(tab.id)}
                            className={`px-2 py-0.5 text-[10px] font-bold cursor-pointer whitespace-nowrap transition-colors ${
                              i > 0 ? 'border-l border-[#d3deec] dark:border-[#2c3d59]' : ''
                            } ${
                              active
                                ? 'bg-[#152c4e] dark:bg-[#0d7468] text-white'
                                : 'text-[var(--sa-text-secondary)] hover:bg-[var(--sa-surface-hover)]'
                            }`}
                          >
                            {tab.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="px-2.5 py-1.5 space-y-1 bg-[var(--sa-surface)]">
                    <div className="text-[11.5px] font-bold text-[#152c4e] dark:text-[#e2eaf6] truncate">
                      {activeShowcase.headline}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-0.5">
                      {activeShowcase.points.slice(0, 2).map((pt, i) => (
                        <div
                          key={pt}
                          className="text-[11px] text-[var(--sa-text-secondary)] flex items-baseline gap-1.5 truncate"
                          title={pt}
                        >
                          <span className="font-mono text-[10.5px] font-bold text-[var(--sa-accent-text)] shrink-0">
                            0{i + 1}.
                          </span>
                          <span className="truncate">{pt}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* Left Sheet Footer Action Bar */}
              <div className="px-3.5 py-1.5 border-t-2 border-[#b9c7da] dark:border-[#324666] bg-[#eef3fa] dark:bg-[#18253b] flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="text-[11px] text-[var(--sa-muted)]">
                  Free preview without activation · Date locked to today
                </div>
                <button
                  type="button"
                  onClick={onStartFreeWorkspace}
                  disabled={loading}
                  className="h-6.5 px-3 rounded-[3px] bg-[#0d7468] hover:bg-[#0a5e54] text-white text-[11.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                >
                  <Play className="w-3 h-3" />
                  <span>Start Free Workspace</span>
                </button>
              </div>
            </section>

            {/* Right Classic Desktop Gateway Dialog (6 cols) */}
            <section className="lg:col-span-6 min-h-0 bg-[var(--sa-surface)] border border-[#b9c7da] dark:border-[#2c3d59] rounded-[3px] shadow-2xs overflow-hidden flex flex-col">
              {/* Authoritative Financial Navy Window Title Bar */}
              <div className="bg-[#152c4e] dark:bg-[#132238] text-white border-b border-black/25 px-3.5 py-1 flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-3.5 h-3.5 text-[#5eead4] shrink-0" />
                  <span className="text-[11px] font-bold uppercase tracking-wider">
                    {view === 'gateway'
                      ? 'Gateway of Smart Accounting'
                      : view === 'activate'
                        ? 'Gateway — Activate New License'
                        : view === 'login'
                          ? 'Gateway — License Sign In'
                          : view === 'modules'
                            ? 'Gateway — Suite Modules'
                            : 'Gateway — Keyboard Shortcuts'}
                  </span>
                </div>
                {view !== 'gateway' ? (
                  <button
                    type="button"
                    onClick={() => {
                      setError('');
                      setNotice('');
                      setView('gateway');
                    }}
                    aria-label="Back to gateway options"
                    className="px-1.5 py-0.5 rounded-[2px] hover:bg-white/15 text-[10.5px] font-mono inline-flex items-center gap-1 cursor-pointer"
                  >
                    <span>Esc</span>
                    <X className="w-3.5 h-3.5" />
                  </button>
                ) : (
                  <span className="font-mono text-[10.5px] text-white/75">
                    Press L / A / W / F / S
                  </span>
                )}
              </div>

              {/* Dialog Body */}
              <div className="p-2.5 xl:p-4 flex-1 min-h-0 flex flex-col justify-between gap-2 overflow-y-auto lg:overflow-hidden">
                <div className="flex-1 min-h-0 flex flex-col">
                  {/* Classic Company/Software Identity Strip */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-1.5 border-b border-[#cfdbe9] dark:border-[#2c3d59] shrink-0">
                    <div className="flex items-center gap-2.5">
                      <BrandMark size={28} />
                      <div>
                        <h2 className="font-display text-[14px] font-bold text-[#152c4e] dark:text-white leading-tight">
                          Smart Accounting (Classic Edition)
                        </h2>
                        <p className="text-[11px] text-[var(--sa-muted)]">
                          Licensed Workspace Access · Google Firebase Cloud
                        </p>
                      </div>
                    </div>
                    {view !== 'gateway' && (
                      <button
                        type="button"
                        onClick={() => {
                          setError('');
                          setNotice('');
                          setShowAuthProviderHelp(false);
                          setShowSuperAdminSetupLink(false);
                          setView('gateway');
                        }}
                        className="sa-btn self-start sm:self-auto !min-h-[26px] !py-0.5 !px-2.5 text-[11px]"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" />
                        <span>Back (Esc)</span>
                      </button>
                    )}
                  </div>

                  {error && (
                    <div
                      role="alert"
                      className="mt-1.5 rounded-[3px] border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 px-2.5 py-1.5 text-[11.5px] font-medium shrink-0 space-y-1"
                    >
                      <div>{error}</div>
                      {showAuthProviderHelp && (
                        <div className="text-[11px] pt-0.5">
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
                        <div className="pt-0.5">
                          <button
                            type="button"
                            onClick={() =>
                              onOpenSuperAdmin({
                                notice:
                                  'If this is your first login on Cloud Firebase, use First-Time Setup tab to create your Super Admin password.',
                              })
                            }
                            className="font-bold underline text-[#152c4e] dark:text-[#5eead4] cursor-pointer"
                          >
                            Open Super Admin First-Time Setup / Password Reset →
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {notice && (
                    <div className="mt-1.5 rounded-[3px] border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 px-2.5 py-1 text-[11.5px] font-medium shrink-0">
                      {notice}
                    </div>
                  )}

                  <div className="flex-1 min-h-0 flex flex-col justify-center">
                    {view === 'gateway' && (
                      <div className="pt-1.5 space-y-1.5">
                        {/* Classic Vertical Software Menu List */}
                        <div
                          ref={gatewayMenuRef}
                          tabIndex={-1}
                          className="border border-[#b9c7da] dark:border-[#2c3d59] rounded-[3px] overflow-hidden outline-none"
                        >
                          <div className="bg-[#f4f7fb] dark:bg-[#162238] border-b border-[#cfdbe9] dark:border-[#2c3d59] px-3 py-1 flex items-center justify-between text-[10.5px] font-bold uppercase tracking-wider text-[#152c4e] dark:text-[#cbd8ea]">
                            <span>Select Access Mode</span>
                            <span className="font-mono font-normal text-[var(--sa-muted)] normal-case">
                              ↑ ↓ + Enter or Hotkey
                            </span>
                          </div>
                          <div className="divide-y divide-[#e3eaf3] dark:divide-[#24324b]">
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
                                  className={`w-full px-3 py-1 text-left flex items-center justify-between gap-2.5 cursor-pointer transition-colors focus-visible:outline-none ${
                                    isActive
                                      ? 'bg-[#152c4e] dark:bg-[#0f766e] text-white'
                                      : 'bg-[var(--sa-surface)] hover:bg-[#eaf1fa] dark:hover:bg-[#182740] text-[var(--sa-text)]'
                                  }`}
                                >
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    <span
                                      className={`w-5 h-5 rounded-[2px] font-mono text-[11px] font-bold inline-flex items-center justify-center shrink-0 border ${
                                        isActive
                                          ? 'bg-white/15 border-white/30 text-[#5eead4]'
                                          : 'bg-[#eef3fa] dark:bg-[#162238] border-[#c5d1e0] dark:border-[#324666] text-[#0b6e63] dark:text-[#2dd4bf]'
                                      }`}
                                    >
                                      {opt.hotkey}
                                    </span>
                                    <div className="min-w-0">
                                      <div className="text-[12px] font-bold leading-tight truncate flex items-center gap-1.5">
                                        <span>{opt.label}</span>
                                        {opt.badge && (
                                          <span
                                            className={`px-1.5 py-0 text-[9.5px] font-bold uppercase tracking-wide rounded-[2px] ${
                                              isActive
                                                ? 'bg-white/15 text-[#5eead4]'
                                                : 'bg-[#e2f5f2] dark:bg-[#0d7468]/30 text-[#0b6e63] dark:text-[#5eead4]'
                                            }`}
                                          >
                                            {opt.badge}
                                          </span>
                                        )}
                                      </div>
                                      <div
                                        className={`text-[10.5px] leading-tight truncate ${
                                          isActive ? 'text-white/80' : 'text-[var(--sa-muted)]'
                                        }`}
                                      >
                                        {opt.sublabel}
                                      </div>
                                    </div>
                                  </div>
                                  <ArrowRight
                                    className={`w-3.5 h-3.5 shrink-0 ${
                                      isActive ? 'text-[#5eead4]' : 'text-[var(--sa-muted)]'
                                    }`}
                                  />
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Hairline Onboarding Steps Ledger Bar */}
                        <div className="border border-[#cfdbe9] dark:border-[#2c3d59] grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[#cfdbe9] dark:divide-[#2c3d59] bg-[#fafcff] dark:bg-[#121c2e]">
                          <div className="px-2.5 py-1.5">
                            <div className="font-mono text-[10px] font-bold text-[var(--sa-accent-text)]">
                              01. LICENSE KEY
                            </div>
                            <div className="text-[11px] font-semibold text-[var(--sa-text)]">
                              Obtain activation key
                            </div>
                          </div>
                          <div className="px-2.5 py-1.5">
                            <div className="font-mono text-[10px] font-bold text-[var(--sa-accent-text)]">
                              02. ACTIVATE ONCE
                            </div>
                            <div className="text-[11px] font-semibold text-[var(--sa-text)]">
                              Set your ID &amp; password
                            </div>
                          </div>
                          <div className="px-2.5 py-1.5">
                            <div className="font-mono text-[10px] font-bold text-[var(--sa-accent-text)]">
                              03. OPEN LEDGERS
                            </div>
                            <div className="text-[11px] font-semibold text-[var(--sa-text)]">
                              Manage billing &amp; GST
                            </div>
                          </div>
                        </div>

                        <div className="text-[11px] text-[var(--sa-text-secondary)] flex flex-wrap items-center justify-between gap-2">
                          <span>
                            <span className="font-medium text-[var(--sa-muted)]">For license key visit: </span>
                            <a
                              href="https://global-software-solutions-website.ai.studio"
                              target="_blank"
                              rel="noopener noreferrer"
                              className="font-semibold text-[var(--sa-accent-text)] hover:underline break-all"
                            >
                              https://global-software-solutions-website.ai.studio
                            </a>
                          </span>
                        </div>
                      </div>
                    )}

                    {view === 'activate' && (
                      <div className="pt-2 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11.5px] font-semibold text-[var(--sa-text-secondary)]">
                            Enter your Activation Key to set up your Login ID &amp; Password
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setError('');
                              setNotice('');
                              setView('login');
                            }}
                            className="text-[11.5px] font-bold text-[var(--sa-accent-text)] hover:underline cursor-pointer whitespace-nowrap shrink-0"
                          >
                            Already Activated? Login ›
                          </button>
                        </div>

                        <form onSubmit={handleActivateSubmit} className="space-y-2 select-text">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <div>
                              <label
                                className="block text-[11px] font-bold text-[#152c4e] dark:text-[#cbd8ea] mb-0.5"
                                htmlFor="act-key"
                              >
                                Activation Key
                              </label>
                              <div className="relative">
                                <KeyRound className="w-3.5 h-3.5 text-[var(--sa-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                                <input
                                  id="act-key"
                                  type="text"
                                  autoFocus
                                  required
                                  value={activationKey}
                                  onChange={(e) => setActivationKey(e.target.value.toUpperCase())}
                                  placeholder="SA-XXXX-XXXX-XXXX"
                                  className="sa-input w-full !pl-8 font-mono uppercase"
                                />
                              </div>
                            </div>

                            <div>
                              <label
                                className="block text-[11px] font-bold text-[#152c4e] dark:text-[#cbd8ea] mb-0.5"
                                htmlFor="act-user-id"
                              >
                                User ID (Login ID)
                              </label>
                              <div className="relative">
                                <UserCheck className="w-3.5 h-3.5 text-[var(--sa-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                                <input
                                  id="act-user-id"
                                  type="text"
                                  required
                                  value={activateUserId}
                                  onChange={(e) => setActivateUserId(e.target.value)}
                                  placeholder="Choose ID (e.g. ganesh_traders)"
                                  className="sa-input w-full !pl-8"
                                />
                              </div>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <div>
                              <label
                                className="block text-[11px] font-bold text-[#152c4e] dark:text-[#cbd8ea] mb-0.5"
                                htmlFor="act-pass"
                              >
                                Password
                              </label>
                              <div className="relative">
                                <KeyRound className="w-3.5 h-3.5 text-[var(--sa-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                                <input
                                  id="act-pass"
                                  type="password"
                                  required
                                  value={activatePassword}
                                  onChange={(e) => setActivatePassword(e.target.value)}
                                  placeholder="Min 6 characters"
                                  className="sa-input w-full !pl-8"
                                />
                              </div>
                            </div>

                            <div>
                              <label
                                className="block text-[11px] font-bold text-[#152c4e] dark:text-[#cbd8ea] mb-0.5"
                                htmlFor="act-retype"
                              >
                                Retype Password
                              </label>
                              <div className="relative">
                                <KeyRound className="w-3.5 h-3.5 text-[var(--sa-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                                <input
                                  id="act-retype"
                                  type="password"
                                  required
                                  value={activateRetypePassword}
                                  onChange={(e) => setActivateRetypePassword(e.target.value)}
                                  placeholder="Re-enter password"
                                  className="sa-input w-full !pl-8"
                                />
                              </div>
                            </div>
                          </div>

                          <div className="pt-0.5 flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[11px] text-[var(--sa-muted)]">
                              After activation, sign in using your ID &amp; password
                            </span>
                            <button
                              type="submit"
                              disabled={loading}
                              className="sa-btn-primary px-4"
                            >
                              {loading ? 'Activating...' : 'Activate License'}
                            </button>
                          </div>
                        </form>

                        <div className="pt-1.5 border-t border-[#cfdbe9] dark:border-[#2c3d59] text-[11px] text-[var(--sa-text-secondary)]">
                          <span className="font-medium text-[var(--sa-muted)]">For license key visit: </span>
                          <a
                            href="https://global-software-solutions-website.ai.studio"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-semibold text-[var(--sa-accent-text)] hover:underline break-all"
                          >
                            https://global-software-solutions-website.ai.studio
                          </a>
                        </div>
                      </div>
                    )}

                    {view === 'login' && (
                      <div className="pt-2 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11.5px] font-semibold text-[var(--sa-text-secondary)]">
                            Sign in with your activated License ID and Password
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setError('');
                              setNotice('');
                              setView('activate');
                            }}
                            className="text-[11.5px] font-bold text-[var(--sa-accent-text)] hover:underline cursor-pointer whitespace-nowrap shrink-0"
                          >
                            Activate New License ›
                          </button>
                        </div>

                        <form onSubmit={handleLicenseLoginSubmit} className="space-y-2 select-text">
                          <div>
                            <label
                              className="block text-[11px] font-bold text-[#152c4e] dark:text-[#cbd8ea] mb-0.5"
                              htmlFor="login-user-id"
                            >
                              User ID (Login ID)
                            </label>
                            <div className="relative">
                              <UserCheck className="w-3.5 h-3.5 text-[var(--sa-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                              <input
                                id="login-user-id"
                                type="text"
                                autoFocus
                                required
                                value={loginUserId}
                                onChange={(e) => setLoginUserId(e.target.value)}
                                placeholder="Enter your activated Login ID"
                                className="sa-input w-full !pl-8"
                              />
                            </div>
                          </div>

                          <div>
                            <label
                              className="block text-[11px] font-bold text-[#152c4e] dark:text-[#cbd8ea] mb-0.5"
                              htmlFor="login-password"
                            >
                              Password
                            </label>
                            <div className="relative">
                              <KeyRound className="w-3.5 h-3.5 text-[var(--sa-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                              <input
                                id="login-password"
                                type="password"
                                required
                                value={loginPassword}
                                onChange={(e) => setLoginPassword(e.target.value)}
                                placeholder="Enter your password"
                                className="sa-input w-full !pl-8"
                              />
                            </div>
                          </div>

                          <div className="pt-0.5 flex flex-wrap items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={onStartFreeWorkspace}
                              disabled={loading}
                              className="text-[11px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer"
                            >
                              Open Free Preview Instead ›
                            </button>
                            <button
                              type="submit"
                              disabled={loading}
                              className="sa-btn-primary px-5"
                            >
                              {loading ? 'Signing In...' : 'Sign In to Workspace'}
                            </button>
                          </div>
                        </form>

                        <div className="pt-1.5 border-t border-[#cfdbe9] dark:border-[#2c3d59] flex flex-col gap-1 text-[11px] text-[var(--sa-text-secondary)]">
                          <div>
                            <span className="font-medium text-[var(--sa-muted)]">For license key visit: </span>
                            <a
                              href="https://global-software-solutions-website.ai.studio"
                              target="_blank"
                              rel="noopener noreferrer"
                              className="font-semibold text-[var(--sa-accent-text)] hover:underline break-all"
                            >
                              https://global-software-solutions-website.ai.studio
                            </a>
                          </div>
                        </div>
                      </div>
                    )}

                    {view === 'modules' && (
                      <div className="pt-2 space-y-2">
                        <div className="border border-[#cfdbe9] dark:border-[#2c3d59] divide-y divide-[#e3eaf3] dark:divide-[#24324b]">
                          {AD_CAPABILITIES.map((mod, idx) => (
                            <div
                              key={mod.index}
                              className={`px-2.5 py-1.5 flex items-start gap-2 ${idx % 2 === 1 ? 'bg-[#fafcff] dark:bg-[#121c2e]' : ''}`}
                            >
                              <Layers className="w-3.5 h-3.5 text-[var(--sa-accent-text)] mt-0.5 shrink-0" />
                              <div>
                                <div className="text-[12px] font-bold text-[#152c4e] dark:text-white">
                                  {mod.title}
                                </div>
                                <p className="text-[11px] text-[var(--sa-muted)] leading-snug">
                                  {mod.detail}
                                </p>
                              </div>
                            </div>
                          ))}
                        </div>
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => activateOption('activate')}
                            className="sa-btn-primary"
                          >
                            <span>Activate New License</span>
                            <ArrowRight className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    )}

                    {view === 'shortcuts' && (
                      <div className="pt-2 space-y-2">
                        <div className="border border-[#cfdbe9] dark:border-[#2c3d59] divide-y divide-[#e3eaf3] dark:divide-[#24324b]">
                          {DESKTOP_SHORTCUTS.map((sc, idx) => (
                            <div
                              key={sc.key}
                              className={`px-2.5 py-1 flex items-center justify-between gap-4 text-[11.5px] ${idx % 2 === 1 ? 'bg-[#fafcff] dark:bg-[#121c2e]' : ''}`}
                            >
                              <span className="text-[var(--sa-text-secondary)] font-medium">{sc.desc}</span>
                              <span className="font-mono font-bold text-[#152c4e] dark:text-[#5eead4] shrink-0 tabular-nums">
                                {sc.key}
                              </span>
                            </div>
                          ))}
                        </div>
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => activateOption('login')}
                            className="sa-btn-primary"
                          >
                            <span>Go to License Login</span>
                            <ArrowRight className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Right Dialog Status Footer */}
              <div className="px-3.5 py-1.5 border-t-2 border-[#b9c7da] dark:border-[#324666] bg-[#eef3fa] dark:bg-[#18253b] text-[11px] text-[var(--sa-muted)] flex flex-wrap items-center justify-between gap-2 shrink-0">
                <span>Isolated per-license cloud books</span>
                <span className="font-semibold text-[#152c4e] dark:text-[#cbd8ea]">Admin · Accountant · Staff roles</span>
              </div>
            </section>
          </div>

          {/* Bottom Classic Financial Suite Summary Strip */}
          <section className="shrink-0 grid grid-cols-2 lg:grid-cols-4 border border-[#b9c7da] dark:border-[#2c3d59] rounded-[3px] bg-[var(--sa-surface)] divide-y sm:divide-y-0 sm:divide-x divide-[#cfdbe9] dark:divide-[#2c3d59] shadow-2xs">
            {SUITE_HIGHLIGHTS.map((item) => (
              <div key={item.label} className="px-3 py-1.5 flex items-center gap-2.5">
                <div className="font-mono text-[13px] font-bold text-[#152c4e] dark:text-[#5eead4] tabular-nums shrink-0">
                  {item.metric}
                </div>
                <div className="min-w-0">
                  <div className="text-[11.5px] font-bold text-[var(--sa-text)] truncate">
                    {item.label}
                  </div>
                  <p className="text-[10.5px] text-[var(--sa-muted)] truncate" title={item.note}>
                    {item.note}
                  </p>
                </div>
              </div>
            ))}
          </section>
        </div>
      </main>

      {/* Bottom Classic ERP Status & Copyright Bar */}
      <footer className="min-h-7 px-4 sm:px-6 py-0.5 bg-[var(--sa-surface)] border-t border-[#b9c7da] dark:border-[#2c3d59] flex flex-wrap items-center justify-between gap-x-4 gap-y-0.5 text-[11px] text-[var(--sa-muted)] shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          {view !== 'gateway' ? (
            <button
              type="button"
              onClick={() => {
                setError('');
                setNotice('');
                setView('gateway');
              }}
              className="font-semibold text-[var(--sa-text)] hover:underline cursor-pointer whitespace-nowrap"
            >
              <span className="font-mono text-[#0b6e63] dark:text-[#5eead4]">Esc:</span> Back to Gateway
            </button>
          ) : (
            <span className="whitespace-nowrap">
              <span className="font-mono font-semibold text-[#152c4e] dark:text-[#5eead4]">↑ ↓ / Enter:</span> Select gateway option
            </span>
          )}
          <span className="hidden md:inline" aria-hidden="true">·</span>
          <span className="hidden md:inline truncate">
            Smart Accounting (Classic Edition)
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-medium">
          <span className="text-[var(--sa-text)]">Copyright &copy; 2026 Global Software</span>
          <span aria-hidden="true">·</span>
          <span>
            Contact for support:{' '}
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
