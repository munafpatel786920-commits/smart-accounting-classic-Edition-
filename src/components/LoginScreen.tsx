import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  KeyRound,
  Layers,
  LogIn,
  Maximize2,
  Minimize2,
  UserCheck,
  X,
} from 'lucide-react';
import { BrandMark } from './BrandMark';
import {
  activateLicense,
  loginWithLicense,
  type LicensedUserProfile,
} from '../services/licenseService';

type GatewayView = 'gateway' | 'activate' | 'login' | 'modules' | 'shortcuts';
type ShowcaseTabId = 'countries' | 'billing' | 'inventory' | 'reports' | 'keyboard';

interface GatewayOption {
  id: 'activate' | 'login' | 'modules' | 'shortcuts';
  hotkey: string;
  label: string;
  sublabel: string;
}

const GATEWAY_OPTIONS: GatewayOption[] = [
  {
    id: 'activate',
    hotkey: 'A',
    label: 'Activate New License',
    sublabel: 'Key, ID & password',
  },
  {
    id: 'login',
    hotkey: 'L',
    label: 'License Login',
    sublabel: 'Sign in to books',
  },
  {
    id: 'modules',
    hotkey: 'F',
    label: 'Suite Modules',
    sublabel: 'Vouchers & reports',
  },
  {
    id: 'shortcuts',
    hotkey: 'S',
    label: 'Shortcut Keys',
    sublabel: 'Desktop controls',
  },
];

const AD_CAPABILITIES = [
  {
    index: '01.',
    title: 'Multi-Country Tax & Currencies',
    detail:
      '22+ country presets (India, UAE, Saudi, UK, US, EU, Singapore) with auto Currency, GST/VAT/Sales Tax & FY rules.',
  },
  {
    index: '02.',
    title: 'Billing & Slab Price Lists',
    detail:
      'Pick a Price Level on Sales bills and auto-fill quantity-slab Rates and Discount % with GST, VAT, or Sales Tax.',
  },
  {
    index: '03.',
    title: 'Multi-Godown & BOM Inventory',
    detail:
      'Bill directly from any Godown, view warehouse-wise closing stock, and convert raw materials via Bill of Materials.',
  },
  {
    index: '04.',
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
  { key: 'A', desc: 'Open Activate New License form' },
  { key: 'L', desc: 'Open License Login (ID & Password)' },
  { key: 'F / S', desc: 'Browse suite modules or shortcut guide' },
  { key: '← / →', desc: 'Move focus across gateway options' },
  { key: 'Enter', desc: 'Activate the highlighted gateway option' },
  { key: 'Esc', desc: 'Return to gateway options' },
];

interface LoginScreenProps {
  onStartFreeWorkspace: () => void;
  onLicenseLogin: (session: { token: string; user: LicensedUserProfile }) => void;
  onOpenSuperAdmin: (opts?: { token?: string; notice?: string }) => void;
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

  // Activate New License state
  const [activationKey, setActivationKey] = useState('');
  const [activateUserId, setActivateUserId] = useState('');
  const [activatePassword, setActivatePassword] = useState('');
  const [activateRetypePassword, setActivateRetypePassword] = useState('');

  // License Login state
  const [loginUserId, setLoginUserId] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  const [isFullscreen, setIsFullscreen] = useState<boolean>(() => Boolean(document.fullscreenElement));
  const autoFsAttemptedRef = useRef(false);

  useEffect(() => {
    const syncFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', syncFs);
    return () => document.removeEventListener('fullscreenchange', syncFs);
  }, []);

  useEffect(() => {
    if (autoFsAttemptedRef.current) return;
    if (document.fullscreenElement || !document.documentElement.requestFullscreen) return;

    const cleanup = () => {
      window.removeEventListener('pointerdown', tryEnterFullscreen, true);
      window.removeEventListener('keydown', tryEnterFullscreen, true);
    };

    const tryEnterFullscreen = (e: Event) => {
      if (autoFsAttemptedRef.current) {
        cleanup();
        return;
      }
      if (e instanceof KeyboardEvent && e.key === 'Escape') return;
      const target = e.target as HTMLElement | null;
      if (target?.closest?.('[data-fullscreen-toggle="true"]')) {
        autoFsAttemptedRef.current = true;
        cleanup();
        return;
      }
      autoFsAttemptedRef.current = true;
      cleanup();
      if (!document.fullscreenElement) {
        void document.documentElement.requestFullscreen().catch(() => {
          // Preview iframes or browser settings may restrict auto fullscreen.
        });
      }
    };

    window.addEventListener('pointerdown', tryEnterFullscreen, true);
    window.addEventListener('keydown', tryEnterFullscreen, true);
    return cleanup;
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        if (document.documentElement.requestFullscreen) {
          await document.documentElement.requestFullscreen();
        }
      } else if (document.exitFullscreen) {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore browser/iframe restrictions cleanly
    }
  };

  const handleActivateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');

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
      setError(err instanceof Error ? err.message : 'License activation failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleLicenseLoginSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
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
        onOpenSuperAdmin({ token: res.token });
        return;
      }
      if (res.role === 'super_admin_claim') {
        onOpenSuperAdmin({
          notice: 'Complete first-time password setup below to unlock your admin console.',
        });
        return;
      }
      onLicenseLogin({ token: res.token, user: res.user });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed.');
    } finally {
      setLoading(false);
    }
  };

  const activateOption = useCallback((optId: GatewayOption['id']) => {
    setError('');
    setNotice('');
    setView(optId);
  }, []);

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
        setError('');
        setNotice('');
        setView('gateway');
        return;
      }

      if (inInput || view !== 'gateway' || loading) return;

      if (e.key === 'ArrowRight') {
        e.preventDefault();
        setActiveIndex((i) => (i + 1) % GATEWAY_OPTIONS.length);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setActiveIndex((i) => (i - 1 + GATEWAY_OPTIONS.length) % GATEWAY_OPTIONS.length);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const chosen = GATEWAY_OPTIONS[activeIndex];
        if (chosen) activateOption(chosen.id);
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        const k = e.key.toUpperCase();
        const idx = GATEWAY_OPTIONS.findIndex((o) => o.hotkey === k);
        if (idx >= 0) {
          e.preventDefault();
          setActiveIndex(idx);
          activateOption(GATEWAY_OPTIONS[idx].id);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeIndex, activateOption, loading, view]);

  const activeShowcase = SHOWCASE_TABS.find((t) => t.id === showcaseTab) || SHOWCASE_TABS[0];

  return (
    <div className="h-[100dvh] w-screen overflow-hidden flex flex-col bg-[#D5DCE4] dark:bg-[#0B1220] text-[var(--sa-text)]">
      {/* Top Classic Workspace Title Bar */}
      <header className="h-10 px-4 sm:px-5 bg-[var(--sa-navy)] text-white border-b border-black/30 flex items-center justify-between gap-4 shrink-0 z-30">
        <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
          <BrandMark size={24} />
          <span className="font-display font-bold text-[14.5px] tracking-wide text-white whitespace-nowrap shrink-0">
            Smart Accounting (Classic Edition)
          </span>
        </div>

        <nav className="hidden lg:flex items-center gap-5 text-[12.5px] font-medium text-white/85">
          <button
            type="button"
            onClick={() => {
              setError('');
              setNotice('');
              setView('gateway');
            }}
            className={`hover:text-white cursor-pointer whitespace-nowrap shrink-0 ${
              view === 'gateway' ? 'text-white underline underline-offset-4' : ''
            }`}
          >
            Gateway
          </button>
          <button
            type="button"
            onClick={() => {
              setError('');
              setNotice('');
              setView('activate');
            }}
            className={`hover:text-white cursor-pointer whitespace-nowrap shrink-0 ${
              view === 'activate' ? 'text-white underline underline-offset-4' : ''
            }`}
          >
            Activate New License
          </button>
          <button
            type="button"
            onClick={() => {
              setError('');
              setNotice('');
              setView('login');
            }}
            className={`hover:text-white cursor-pointer whitespace-nowrap shrink-0 ${
              view === 'login' ? 'text-white underline underline-offset-4' : ''
            }`}
          >
            License Login
          </button>
          <button
            type="button"
            onClick={() => {
              setError('');
              setNotice('');
              setView('modules');
            }}
            className={`hover:text-white cursor-pointer whitespace-nowrap shrink-0 ${
              view === 'modules' ? 'text-white underline underline-offset-4' : ''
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
            className={`hover:text-white cursor-pointer whitespace-nowrap shrink-0 ${
              view === 'shortcuts' ? 'text-white underline underline-offset-4' : ''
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
            className="h-7 px-2.5 rounded-[2px] hover:bg-white/15 inline-flex items-center gap-1.5 text-[12px] text-white/95 cursor-pointer whitespace-nowrap shrink-0"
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
              setView('login');
            }}
            className="h-7 px-3 rounded-[2px] bg-[var(--sa-accent)] hover:bg-[var(--sa-accent-hover)] text-white text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            <LogIn className="w-3.5 h-3.5" />
            <span>Login</span>
          </button>
        </div>
      </header>

      {/* Main Full-Screen Split Showcase & Desktop Gateway Workspace */}
      <main className="flex-1 min-h-0 overflow-y-auto lg:overflow-hidden px-3 sm:px-4 py-2.5 flex flex-col gap-2.5">
        <div className="w-full flex-1 min-h-0 flex flex-col gap-2.5">
          {/* Primary Row: Left App Advertising + Interactive Showcase | Right Workspace Access */}
          <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch">
            {/* Left Advertising & Product Showcase Panel (6 cols) */}
            <section className="lg:col-span-6 min-h-0 bg-[var(--sa-surface)] border border-[var(--sa-border-strong)] rounded-[2px] p-4 xl:p-5 flex flex-col justify-between gap-2.5">
              <div className="flex-1 min-h-0 flex flex-col justify-between gap-2.5">
                <div className="space-y-1.5">
                  <div className="text-[11.5px] font-semibold text-[var(--sa-accent-text)] flex flex-wrap items-center gap-2">
                    <span>Global Software</span>
                    <span aria-hidden="true">·</span>
                    <span>Multi-Country Cloud Accounting ERP</span>
                  </div>

                  <h1 className="font-display text-[22px] xl:text-[26px] leading-[1.15] font-bold tracking-tight text-[var(--sa-text)] [text-wrap:balance]">
                    Multi-Country GST, VAT &amp; Inventory Built for Speed
                  </h1>

                  <p className="text-[13px] text-[var(--sa-text-secondary)] leading-snug">
                    Smart Accounting (Classic Edition) supports 22+ country presets with auto local Currency, GST/VAT/Sales Tax, Price List slabs, multi-godown stock, and BOM production in one place.
                  </p>
                </div>

                {/* 4 Core Capabilities */}
                <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {AD_CAPABILITIES.map((cap) => (
                    <div
                      key={cap.index}
                      className="p-2.5 rounded-[2px] border border-[var(--sa-border)] bg-[var(--sa-surface-alt)]/45 flex flex-col justify-center space-y-0.5"
                    >
                      <div className="text-[12.5px] font-bold text-[var(--sa-text)]">
                        <span className="font-mono text-[var(--sa-accent-text)] mr-1">
                          {cap.index}
                        </span>
                        <span>{cap.title}</span>
                      </div>
                      <p className="text-[11.5px] text-[var(--sa-muted)] leading-snug">
                        {cap.detail}
                      </p>
                    </div>
                  ))}
                </div>

                {/* Compact Interactive Product Showcase Tabs */}
                <div className="border border-[var(--sa-border)] rounded-[2px] bg-[var(--sa-surface-alt)]/55 overflow-hidden shrink-0">
                  <div className="px-2.5 py-1.5 border-b border-[var(--sa-border)] bg-[var(--sa-surface-alt)] flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11.5px] font-bold text-[var(--sa-text)]">
                      Inside Suite
                    </span>
                    <div className="flex flex-wrap items-center gap-1">
                      {SHOWCASE_TABS.map((tab) => {
                        const active = tab.id === showcaseTab;
                        return (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() => setShowcaseTab(tab.id)}
                            className={`px-2 py-0.5 text-[11px] font-semibold rounded-[2px] cursor-pointer whitespace-nowrap transition-colors ${
                              active
                                ? 'bg-[var(--sa-navy)] text-white'
                                : 'text-[var(--sa-text-secondary)] hover:bg-[var(--sa-surface)] hover:text-[var(--sa-text)]'
                            }`}
                          >
                            {tab.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="px-3 py-2 space-y-1">
                    <div className="text-[12.5px] font-bold text-[var(--sa-text)] truncate">
                      {activeShowcase.headline}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-0.5">
                      {activeShowcase.points.slice(0, 2).map((pt, i) => (
                        <div
                          key={pt}
                          className="text-[11.5px] text-[var(--sa-text-secondary)] flex items-baseline gap-1.5 truncate"
                          title={pt}
                        >
                          <span className="font-mono text-[11px] font-bold text-[var(--sa-accent-text)] shrink-0">
                            0{i + 1}.
                          </span>
                          <span className="truncate">{pt}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              <div className="pt-2 border-t border-[var(--sa-border)] space-y-1 shrink-0">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--sa-muted)]">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span>Multi-Country (GST · VAT · Tax)</span>
                    <span aria-hidden="true">·</span>
                    <span>Multi-Currency</span>
                    <span aria-hidden="true">·</span>
                    <span>Excel &amp; Print</span>
                  </div>
                  <button
                    type="button"
                    onClick={onStartFreeWorkspace}
                    disabled={loading}
                    className="sa-btn-primary px-3.5 py-1.5 text-[12.5px] whitespace-nowrap"
                  >
                    <span>Start Free Workspace</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="text-[11px] text-[var(--sa-muted)]">
                  Free preview without activation · Voucher date locked to today (activate license for custom dates)
                </div>
              </div>
            </section>

            {/* Right Classic Desktop Gateway Dialog (6 cols) */}
            <section className="lg:col-span-6 min-h-0 bg-[var(--sa-surface)] border border-[var(--sa-border-strong)] rounded-[2px] shadow-md overflow-hidden flex flex-col">
            {/* Classic Window Title Strip */}
            <div className="h-7 px-3 bg-[#7EB6EA] dark:bg-[#1E3A5F] text-[#0F172A] dark:text-white border-b border-[var(--sa-border-strong)] flex items-center justify-between shrink-0">
              <span className="text-[12px] font-bold tracking-wide">
                {view === 'gateway'
                  ? 'Workspace Access'
                  : view === 'activate'
                    ? 'Workspace Access — Activate New License'
                    : view === 'login'
                      ? 'Workspace Access — License Login'
                      : view === 'modules'
                        ? 'Workspace Access — Suite Modules'
                        : 'Workspace Access — Keyboard Shortcuts'}
              </span>
              {view !== 'gateway' && (
                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setNotice('');
                    setView('gateway');
                  }}
                  aria-label="Back to gateway options"
                  className="p-0.5 rounded-[2px] hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Dialog Body */}
            <div className="p-4 xl:p-5 flex-1 min-h-0 flex flex-col justify-between gap-2.5 overflow-y-auto">
              <div className="flex-1 flex flex-col">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-[var(--sa-border)] shrink-0">
                  <div className="flex items-center gap-2.5">
                    <BrandMark size={34} />
                    <div>
                      <h2 className="font-display text-[15.5px] font-bold text-[var(--sa-text)] [text-wrap:balance]">
                        Smart Accounting (Classic Edition)
                      </h2>
                      <p className="text-[12px] text-[var(--sa-muted)]">
                        Global Software · Activate your license key or sign in
                      </p>
                    </div>
                  </div>
                  {view !== 'gateway' && (
                    <button
                      type="button"
                      onClick={() => {
                        setError('');
                        setNotice('');
                        setView('gateway');
                      }}
                      className="sa-btn self-start sm:self-auto py-1 px-2.5 text-[12px]"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      <span>Back (Esc)</span>
                    </button>
                  )}
                </div>

                {error && (
                  <div
                    role="alert"
                    className="mt-2.5 rounded-[2px] border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 px-3 py-1.5 text-[12.5px] font-medium shrink-0"
                  >
                    {error}
                  </div>
                )}

                {notice && (
                  <div className="mt-2.5 rounded-[2px] border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 px-3 py-1.5 text-[12.5px] font-medium shrink-0">
                    {notice}
                  </div>
                )}

                <div className="flex-1 flex flex-col justify-center">

                {view === 'gateway' && (
                  <div className="pt-3.5 text-center space-y-3.5">
                    <div className="space-y-0.5">
                      <p className="text-[13.5px] font-medium text-[var(--sa-text)]">
                        Select an access option to activate your license or open your company books.
                      </p>
                      <p className="text-[12px] text-[var(--sa-muted)]">
                        Click a button, use Left/Right arrows + Enter, or press a shortcut key:
                      </p>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-left">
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
                            className={`px-2.5 py-2 rounded-[2px] border transition-colors cursor-pointer flex flex-col justify-between min-h-[62px] focus-visible:outline-none ${
                              isActive
                                ? 'border-[#D97706] ring-1 ring-[#D97706] bg-[#FFFBEB] dark:bg-[#1E293B] text-[var(--sa-text)]'
                                : 'border-[var(--sa-border-strong)] bg-[var(--sa-surface-alt)]/50 hover:bg-[var(--sa-surface-hover)] text-[var(--sa-text)]'
                            }`}
                          >
                            <div className="flex items-start gap-1 text-[12.5px] font-semibold leading-snug">
                              <span className="font-mono font-bold text-[#0369A1] dark:text-[#38BDF8] shrink-0">
                                {opt.hotkey}:
                              </span>
                              <span>{opt.label}</span>
                            </div>
                            <div className="text-[11px] text-[var(--sa-muted)] mt-0.5">
                              {opt.sublabel}
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    <div className="pt-1 flex flex-wrap items-center justify-center gap-2">
                      <button
                        type="button"
                        disabled={loading}
                        onClick={() => activateOption('activate')}
                        className="sa-btn-primary px-4 py-1.5 text-[13px]"
                      >
                        <KeyRound className="w-4 h-4" />
                        <span>Activate New License</span>
                      </button>
                      <button
                        type="button"
                        disabled={loading}
                        onClick={() => activateOption('login')}
                        className="sa-btn px-3.5 py-1.5 text-[12.5px] font-semibold"
                      >
                        <LogIn className="w-4 h-4" />
                        <span>License Login</span>
                      </button>
                      <button
                        type="button"
                        disabled={loading}
                        onClick={onStartFreeWorkspace}
                        className="sa-btn px-3.5 py-1.5 text-[12.5px] font-semibold"
                        title="Open free preview without sign-in (voucher date locked to today)"
                      >
                        Start Free Workspace
                      </button>
                    </div>

                    <div className="pt-2 border-t border-[var(--sa-border)] text-[12px] text-[var(--sa-text-secondary)]">
                      <span className="font-medium">For license key visit : </span>
                      <a
                        href="https://global-software-solutions-website.ai.studio"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-semibold text-[var(--sa-accent-text)] hover:underline break-all"
                      >
                        https://global-software-solutions-website.ai.studio
                      </a>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1 text-left">
                      <div className="px-2.5 py-2 rounded-[2px] border border-[var(--sa-border)] bg-[var(--sa-surface-alt)]/55">
                        <div className="font-mono text-[11px] font-bold text-[var(--sa-accent-text)]">
                          STEP 01
                        </div>
                        <div className="text-[12px] font-bold text-[var(--sa-text)]">
                          Get Activation Key
                        </div>
                        <div className="text-[11px] text-[var(--sa-muted)]">
                          Issued key via WhatsApp or portal
                        </div>
                      </div>
                      <div className="px-2.5 py-2 rounded-[2px] border border-[var(--sa-border)] bg-[var(--sa-surface-alt)]/55">
                        <div className="font-mono text-[11px] font-bold text-[var(--sa-accent-text)]">
                          STEP 02
                        </div>
                        <div className="text-[12px] font-bold text-[var(--sa-text)]">
                          Set ID &amp; Password
                        </div>
                        <div className="text-[11px] text-[var(--sa-muted)]">
                          Activate once with your custom ID
                        </div>
                      </div>
                      <div className="px-2.5 py-2 rounded-[2px] border border-[var(--sa-border)] bg-[var(--sa-surface-alt)]/55">
                        <div className="font-mono text-[11px] font-bold text-[var(--sa-accent-text)]">
                          STEP 03
                        </div>
                        <div className="text-[12px] font-bold text-[var(--sa-text)]">
                          Manage Books
                        </div>
                        <div className="text-[11px] text-[var(--sa-muted)]">
                          Billing, inventory &amp; GST reports
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {view === 'activate' && (
                  <div className="pt-3 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] font-semibold text-[var(--sa-text-secondary)]">
                        Enter your Activation Key to set up your Login ID &amp; Password
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setError('');
                          setNotice('');
                          setView('login');
                        }}
                        className="text-[12px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer whitespace-nowrap shrink-0"
                      >
                        Already Activated? Login
                      </button>
                    </div>

                    <form onSubmit={handleActivateSubmit} className="space-y-2 select-text">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label
                            className="block text-[12px] font-semibold text-[var(--sa-text-secondary)] mb-0.5"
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
                            className="block text-[12px] font-semibold text-[var(--sa-text-secondary)] mb-0.5"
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

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label
                            className="block text-[12px] font-semibold text-[var(--sa-text-secondary)] mb-0.5"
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
                            className="block text-[12px] font-semibold text-[var(--sa-text-secondary)] mb-0.5"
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

                      <div className="pt-1 flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11.5px] text-[var(--sa-muted)]">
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

                    <div className="pt-2 border-t border-[var(--sa-border)] text-[12px] text-[var(--sa-text-secondary)]">
                      <span className="font-medium">For license key visit : </span>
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
                  <div className="pt-3.5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] font-semibold text-[var(--sa-text-secondary)]">
                        Sign in with your activated License ID and Password
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setError('');
                          setNotice('');
                          setView('activate');
                        }}
                        className="text-[12px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer whitespace-nowrap shrink-0"
                      >
                        Activate New License
                      </button>
                    </div>

                    <form onSubmit={handleLicenseLoginSubmit} className="space-y-2.5 select-text">
                      <div>
                        <label
                          className="block text-[12px] font-semibold text-[var(--sa-text-secondary)] mb-0.5"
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
                          className="block text-[12px] font-semibold text-[var(--sa-text-secondary)] mb-0.5"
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

                      <div className="pt-1 flex justify-end">
                        <button
                          type="submit"
                          disabled={loading}
                          className="sa-btn-primary px-5"
                        >
                          {loading ? 'Signing In...' : 'Sign In to Workspace'}
                        </button>
                      </div>
                    </form>

                    <div className="pt-2.5 border-t border-[var(--sa-border)] flex flex-col gap-1 text-[12px] text-[var(--sa-text-secondary)]">
                      <div>
                        <span className="font-medium">For license key visit : </span>
                        <a
                          href="https://global-software-solutions-website.ai.studio"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-semibold text-[var(--sa-accent-text)] hover:underline break-all"
                        >
                          https://global-software-solutions-website.ai.studio
                        </a>
                      </div>
                      <div className="text-[11.5px] text-[var(--sa-muted)]">
                        New license? Click <span className="font-semibold text-[var(--sa-text)]">Activate New License</span> above or preview with <span className="font-semibold text-[var(--sa-text)]">Start Free Workspace</span>.
                      </div>
                    </div>
                  </div>
                )}

                {view === 'modules' && (
                  <div className="pt-3 space-y-2.5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {AD_CAPABILITIES.map((mod) => (
                        <div
                          key={mod.index}
                          className="p-2.5 border border-[var(--sa-border)] rounded-[2px] bg-[var(--sa-surface-alt)]/50 space-y-0.5"
                        >
                          <div className="flex items-center gap-1.5 text-[12.5px] font-bold text-[var(--sa-text)]">
                            <Layers className="w-3.5 h-3.5 text-[var(--sa-accent-text)] shrink-0" />
                            <span>{mod.title}</span>
                          </div>
                          <p className="text-[11.5px] text-[var(--sa-muted)] leading-snug">
                            {mod.detail}
                          </p>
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
                  <div className="pt-3 space-y-2.5">
                    <div className="border border-[var(--sa-border)] rounded-[2px] divide-y divide-[var(--sa-border)]">
                      {DESKTOP_SHORTCUTS.map((sc) => (
                        <div
                          key={sc.key}
                          className="px-3 py-1.5 flex items-center justify-between gap-4 text-[12.5px]"
                        >
                          <span className="text-[var(--sa-text-secondary)]">{sc.desc}</span>
                          <span className="font-mono font-bold text-[var(--sa-navy)] dark:text-[#5eead4] shrink-0 tabular-nums">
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

              <div className="mt-2 pt-2 border-t border-[var(--sa-border)] text-[11.5px] text-[var(--sa-muted)] flex flex-wrap items-center justify-between gap-2 shrink-0">
                <span>Isolated per-license cloud books</span>
                <span>Admin · Accountant · Staff roles</span>
              </div>
              </div>
            </section>
          </div>

          {/* Bottom Compact Product Highlights Strip (Fits inside single viewport) */}
          <section className="shrink-0 grid grid-cols-2 lg:grid-cols-4 border border-[var(--sa-border-strong)] rounded-[2px] bg-[var(--sa-surface)] divide-y sm:divide-y-0 sm:divide-x divide-[var(--sa-border)]">
            {SUITE_HIGHLIGHTS.map((item) => (
              <div key={item.label} className="px-3.5 py-2 flex items-center gap-3">
                <div className="font-mono text-[14.5px] font-bold text-[var(--sa-navy)] dark:text-[#5eead4] tabular-nums shrink-0">
                  {item.metric}
                </div>
                <div className="min-w-0">
                  <div className="text-[12.5px] font-bold text-[var(--sa-text)] truncate">
                    {item.label}
                  </div>
                  <p className="text-[11px] text-[var(--sa-muted)] truncate" title={item.note}>
                    {item.note}
                  </p>
                </div>
              </div>
            ))}
          </section>
        </div>
      </main>

      {/* Bottom Desktop Strip */}
      <footer className="min-h-8 px-4 sm:px-6 py-1 bg-[var(--sa-surface)] border-t border-[var(--sa-border-strong)] flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[11.5px] text-[var(--sa-muted)] shrink-0">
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
              <span className="font-mono text-[#0369A1] dark:text-[#38BDF8]">Esc:</span> Back to Gateway
            </button>
          ) : (
            <span className="whitespace-nowrap">
              <span className="font-mono font-semibold text-[var(--sa-text)]">← → / Enter:</span> Select gateway option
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
            Contact for support :{' '}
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
