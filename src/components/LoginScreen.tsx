import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
} from 'firebase/auth';
import {
  ArrowLeft,
  ArrowRight,
  KeyRound,
  Layers,
  LogIn,
  Mail,
  X,
} from 'lucide-react';
import { auth, googleProvider } from '../firebase';
import { BrandMark } from './BrandMark';

type GatewayView = 'gateway' | 'email' | 'modules' | 'shortcuts';
type ShowcaseTabId = 'billing' | 'inventory' | 'reports' | 'keyboard';

interface GatewayOption {
  id: 'google' | 'email' | 'modules' | 'shortcuts';
  hotkey: string;
  label: string;
  sublabel: string;
}

const GATEWAY_OPTIONS: GatewayOption[] = [
  {
    id: 'google',
    hotkey: 'G',
    label: 'Google Sign In',
    sublabel: 'Open cloud books',
  },
  {
    id: 'email',
    hotkey: 'E',
    label: 'Email Access',
    sublabel: 'Sign in or register',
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
    title: 'GST Billing & Slab Price Lists',
    detail:
      'Pick a Price Level on Sales bills and auto-fill quantity-slab Rates and Discount % with Local or Interstate GST.',
  },
  {
    index: '02.',
    title: 'Multi-Godown & BOM Inventory',
    detail:
      'Bill directly from any Godown, view warehouse-wise closing stock, and convert raw materials via Bill of Materials.',
  },
  {
    index: '03.',
    title: 'Instant Statutory Statements',
    detail:
      'Live Trial Balance, Profit & Loss, Balance Sheet, GSTR-1 / GSTR-3B summaries, TDS tracking, and Bank Reconciliation.',
  },
  {
    index: '04.',
    title: 'Desktop Speed with Cloud Sync',
    detail:
      'Enter-key field entry, Alt+C instant ledger/item/godown creation, multi-tab registers, and isolated company books.',
  },
];

const SUITE_HIGHLIGHTS = [
  {
    metric: '14 Types',
    label: 'Accounting & Inventory Vouchers',
    note: 'Sales, Purchase, Receipt, Payment, Contra, Journal, Orders & Challans',
  },
  {
    metric: 'Qty Slabs',
    label: 'Automated Price Levels',
    note: 'Wholesale, Dealer, and Retail slabs auto-applied by item quantity',
  },
  {
    metric: 'Godowns + BOM',
    label: 'Warehouse & Production Control',
    note: 'Direct warehouse billing, Stock Journal transfers, and BOM recipes',
  },
  {
    metric: 'Multi-User',
    label: 'Role-Based Access & Audit Trail',
    note: 'Admin, Accountant, and Staff roles with immutable activity logs',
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
    id: 'billing',
    label: 'Billing & Price Lists',
    headline: 'Faster Sales & Purchase Invoicing with Auto Slab Pricing',
    mechanism: 'Select a party, choose a Godown and Price Level, and enter item quantity',
    outcome: 'Rate, quantity-tier discount, GST breakup, and round-off calculate automatically',
    points: [
      'Quantity-based Price List slabs (e.g. 0–10 vs 10+ units) with effective dates',
      'Local, Interstate, Exempt, Nil-Rated, VAT, and Service Tax invoice support',
      'Print-ready classic and professional GST invoice formats',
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
    label: 'GST & Financial Reports',
    headline: 'Always-Up-to-Date Books Ready for Audit & Tax Filing',
    mechanism: 'Every saved voucher updates ledgers, stock registers, and tax summaries live',
    outcome: 'Open Balance Sheet, P&L, GSTR-1/3B, or Party Outstanding without manual posting',
    points: [
      'Drill-down from Trial Balance & P&L straight to individual vouchers',
      'Bank Reconciliation Statement (BRS) with bank-date clearance tracking',
      'Payroll attendance & salary voucher integration plus TDS section summaries',
    ],
  },
  {
    id: 'keyboard',
    label: 'Keyboard Workflow',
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
  { key: 'G', desc: 'Sign In directly with Google account' },
  { key: 'E', desc: 'Open Email & Password access form' },
  { key: 'F / S', desc: 'Browse suite modules or shortcut guide' },
  { key: '← / →', desc: 'Move focus across gateway options' },
  { key: 'Enter', desc: 'Activate the highlighted gateway option' },
  { key: 'Esc', desc: 'Return to gateway options' },
];

export function LoginScreen({ onStartFreeWorkspace }: { onStartFreeWorkspace: () => void }) {
  const [view, setView] = useState<GatewayView>('gateway');
  const [activeIndex, setActiveIndex] = useState<number>(0);
  const [showcaseTab, setShowcaseTab] = useState<ShowcaseTabId>('billing');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [emailMode, setEmailMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const formatAuthError = (err: unknown): string => {
    const raw = err instanceof Error ? err.message : 'Authentication failed.';
    if (raw.includes('popup-closed')) return 'Sign-in window was closed before completing.';
    if (raw.includes('invalid-credential') || raw.includes('wrong-password')) {
      return 'Invalid email or password. Please check your credentials.';
    }
    if (raw.includes('user-not-found')) return 'No account found with this email address.';
    if (raw.includes('email-already-in-use')) return 'An account with this email already exists. Try signing in.';
    if (raw.includes('weak-password')) return 'Password must be at least 6 characters.';
    if (raw.includes('operation-not-allowed')) {
      return 'Email/Password sign-in is not enabled on this project yet. Please use Google Sign In.';
    }
    return raw;
  };

  const handleGoogleLogin = useCallback(async () => {
    setError('');
    setNotice('');
    setLoading(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  const handleEmailSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setError('Please enter both email address and password.');
      return;
    }
    setLoading(true);
    try {
      if (emailMode === 'signin') {
        await signInWithEmailAndPassword(auth, trimmedEmail, password);
      } else {
        await createUserWithEmailAndPassword(auth, trimmedEmail, password);
      }
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async () => {
    setError('');
    setNotice('');
    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setError('Enter your email address above to receive a password reset link.');
      return;
    }
    setLoading(true);
    try {
      await sendPasswordResetEmail(auth, trimmedEmail);
      setNotice(`Password reset link sent to ${trimmedEmail}.`);
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  const activateOption = useCallback(
    (optId: GatewayOption['id']) => {
      setError('');
      setNotice('');
      if (optId === 'google') {
        void handleGoogleLogin();
      } else if (optId === 'email') {
        setView('email');
      } else if (optId === 'modules') {
        setView('modules');
      } else {
        setView('shortcuts');
      }
    },
    [handleGoogleLogin]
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
    <div className="min-h-screen w-screen flex flex-col bg-[#D5DCE4] dark:bg-[#0B1220] text-[var(--sa-text)]">
      {/* Top Classic Workspace Title Bar (3-Zone Contract) */}
      <header className="h-11 px-4 sm:px-6 bg-[var(--sa-navy)] text-white border-b border-black/30 flex items-center justify-between gap-8 shrink-0 sticky top-0 z-30">
        <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
          <BrandMark size={26} />
          <span className="font-display font-bold text-[15px] tracking-wide text-white whitespace-nowrap shrink-0">
            Smart Accounting (Classic Edition)
          </span>
        </div>

        <nav className="hidden md:flex items-center gap-6 text-[13px] font-medium text-white/85">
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
              setView('email');
            }}
            className={`hover:text-white cursor-pointer whitespace-nowrap shrink-0 ${
              view === 'email' ? 'text-white underline underline-offset-4' : ''
            }`}
          >
            Email Access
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

        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={() => void handleGoogleLogin()}
            disabled={loading}
            className="h-7 px-3 rounded-[2px] bg-[var(--sa-accent)] hover:bg-[var(--sa-accent-hover)] text-white text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            <LogIn className="w-3.5 h-3.5" />
            <span>{loading ? 'Connecting...' : 'Sign In'}</span>
          </button>
        </div>
      </header>

      {/* Main Split Showcase & Desktop Gateway Workspace */}
      <main className="flex-1 overflow-y-auto px-4 sm:px-6 py-6 sm:py-8">
        <div className="max-w-[1220px] mx-auto space-y-6">
          {/* Primary Row: Left App Advertising Brief + Right Workspace Gateway Login Dialog */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            {/* Left Advertising & Product Value Panel (6 cols) */}
            <section className="lg:col-span-6 bg-[var(--sa-surface)] border border-[var(--sa-border-strong)] rounded-[2px] p-6 sm:p-7 flex flex-col justify-between gap-6">
              <div className="space-y-4">
                <div className="text-[12.5px] font-semibold text-[var(--sa-accent-text)] flex flex-wrap items-center gap-2">
                  <span>Global Software</span>
                  <span aria-hidden="true">·</span>
                  <span>Desktop-Speed Cloud Accounting ERP</span>
                </div>

                <h1 className="font-display text-[28px] sm:text-[34px] leading-[1.16] font-bold tracking-tight text-[var(--sa-text)] [text-wrap:balance]">
                  Built for Fast GST Billing, Inventory &amp; Real-Time Books
                </h1>

                <p className="text-[14.5px] text-[var(--sa-text-secondary)] leading-relaxed">
                  Smart Accounting (Classic Edition) brings familiar keyboard-first accounting speed to the cloud — handle Sales &amp; Purchase invoicing with Price List slabs, multi-godown stock, BOM production, and statutory reports in one place.
                </p>

                <div className="pt-3 border-t border-[var(--sa-border)] grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-4">
                  {AD_CAPABILITIES.map((cap) => (
                    <div key={cap.index} className="space-y-1">
                      <div className="text-[13.5px] font-bold text-[var(--sa-text)]">
                        <span className="font-mono text-[var(--sa-accent-text)] mr-1.5">
                          {cap.index}
                        </span>
                        <span>{cap.title}</span>
                      </div>
                      <p className="text-[12.5px] text-[var(--sa-muted)] leading-relaxed">
                        {cap.detail}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="pt-4 border-t border-[var(--sa-border)] flex flex-wrap items-center justify-between gap-3 text-[12.5px] text-[var(--sa-muted)]">
                <div className="flex flex-wrap items-center gap-2">
                  <span>GST &amp; TDS Ready</span>
                  <span aria-hidden="true">·</span>
                  <span>Multi-Company Cloud Backup</span>
                  <span aria-hidden="true">·</span>
                  <span>Excel &amp; Print Ready</span>
                </div>
                <button
                  type="button"
                  onClick={onStartFreeWorkspace}
                  disabled={loading}
                  className="sa-btn-primary px-4 py-1.5 text-[13px] whitespace-nowrap"
                >
                  <span>Start Free Workspace</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="text-[11.5px] text-[var(--sa-muted)]">
                Instant access without sign-in · Voucher date locked to today (sign in for custom dates)
              </div>
            </section>

            {/* Right Classic Desktop Gateway Dialog (6 cols) */}
            <section className="lg:col-span-6 bg-[var(--sa-surface)] border border-[var(--sa-border-strong)] rounded-[2px] shadow-md overflow-hidden flex flex-col">
              {/* Classic Window Title Strip */}
              <div className="h-8 px-3 bg-[#7EB6EA] dark:bg-[#1E3A5F] text-[#0F172A] dark:text-white border-b border-[var(--sa-border-strong)] flex items-center justify-between shrink-0">
                <span className="text-[12.5px] font-bold tracking-wide">
                  {view === 'gateway'
                    ? 'Workspace Access'
                    : view === 'email'
                      ? 'Workspace Access — Email Sign In'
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
              <div className="p-6 flex-1 flex flex-col justify-between">
                <div>
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[var(--sa-border)]">
                    <div className="flex items-center gap-3">
                      <BrandMark size={40} />
                      <div>
                        <h2 className="font-display text-[16.5px] font-bold text-[var(--sa-text)] [text-wrap:balance]">
                          Smart Accounting (Classic Edition)
                        </h2>
                        <p className="text-[12.5px] text-[var(--sa-muted)]">
                          Global Software · Sign in to open your company books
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
                        className="sa-btn self-start sm:self-auto"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" />
                        <span>Back (Esc)</span>
                      </button>
                    )}
                  </div>

                  {error && (
                    <div
                      role="alert"
                      className="mt-4 rounded-[2px] border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 px-3 py-2 text-[13px] font-medium"
                    >
                      {error}
                    </div>
                  )}

                  {notice && (
                    <div className="mt-4 rounded-[2px] border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 px-3 py-2 text-[13px] font-medium">
                      {notice}
                    </div>
                  )}

                  {view === 'gateway' && (
                    <div className="pt-5 text-center space-y-5">
                      <div className="space-y-1">
                        <p className="text-[14px] font-medium text-[var(--sa-text)]">
                          Select an access option to enter your accounting workspace.
                        </p>
                        <p className="text-[12.5px] text-[var(--sa-muted)]">
                          Click a button, use Left/Right arrows + Enter, or press a shortcut key:
                        </p>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-left">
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
                              className={`px-3 py-2.5 rounded-[2px] border transition-colors cursor-pointer flex flex-col justify-between min-h-[74px] focus-visible:outline-none ${
                                isActive
                                  ? 'border-[#D97706] ring-1 ring-[#D97706] bg-[#FFFBEB] dark:bg-[#1E293B] text-[var(--sa-text)]'
                                  : 'border-[var(--sa-border-strong)] bg-[var(--sa-surface-alt)]/50 hover:bg-[var(--sa-surface-hover)] text-[var(--sa-text)]'
                              }`}
                            >
                              <div className="flex items-start gap-1.5 text-[13px] font-semibold leading-snug">
                                <span className="font-mono font-bold text-[#0369A1] dark:text-[#38BDF8] shrink-0">
                                  {opt.hotkey}:
                                </span>
                                <span>{opt.label}</span>
                              </div>
                              <div className="text-[11.5px] text-[var(--sa-muted)] mt-1">
                                {opt.sublabel}
                              </div>
                            </button>
                          );
                        })}
                      </div>

                      <div className="pt-2 flex flex-wrap items-center justify-center gap-2.5">
                        <button
                          type="button"
                          disabled={loading}
                          onClick={() => void handleGoogleLogin()}
                          className="sa-btn-primary px-5 py-2 text-[13.5px]"
                        >
                          <span>{loading ? 'Connecting to Workspace...' : 'Continue with Google Sign In'}</span>
                          {!loading && <ArrowRight className="w-4 h-4" />}
                        </button>
                        <button
                          type="button"
                          disabled={loading}
                          onClick={onStartFreeWorkspace}
                          className="sa-btn px-4 py-2 text-[13px] font-semibold"
                          title="Open workspace directly without sign-in (date locked to today)"
                        >
                          Start Free Workspace
                        </button>
                      </div>
                    </div>
                  )}

                  {view === 'email' && (
                    <div className="pt-5 space-y-4">
                      <div className="flex items-center justify-between gap-3">
                        <div className="inline-flex rounded-[2px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface-alt)] p-0.5">
                          <button
                            type="button"
                            onClick={() => {
                              setEmailMode('signin');
                              setError('');
                              setNotice('');
                            }}
                            className={`px-3 py-1 text-[12.5px] font-semibold rounded-[1px] cursor-pointer whitespace-nowrap ${
                              emailMode === 'signin'
                                ? 'bg-[var(--sa-navy)] text-white'
                                : 'text-[var(--sa-text-secondary)] hover:text-[var(--sa-text)]'
                            }`}
                          >
                            Sign In
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEmailMode('signup');
                              setError('');
                              setNotice('');
                            }}
                            className={`px-3 py-1 text-[12.5px] font-semibold rounded-[1px] cursor-pointer whitespace-nowrap ${
                              emailMode === 'signup'
                                ? 'bg-[var(--sa-navy)] text-white'
                                : 'text-[var(--sa-text-secondary)] hover:text-[var(--sa-text)]'
                            }`}
                          >
                            Create Account
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => void handleGoogleLogin()}
                          disabled={loading}
                          className="text-[12.5px] font-semibold text-[var(--sa-accent-text)] hover:underline cursor-pointer whitespace-nowrap"
                        >
                          Use Google Instead
                        </button>
                      </div>

                      <form onSubmit={handleEmailSubmit} className="space-y-3 select-text">
                        <div>
                          <label
                            className="block text-[12.5px] font-semibold text-[var(--sa-text-secondary)] mb-1"
                            htmlFor="login-email"
                          >
                            Email Address
                          </label>
                          <div className="relative">
                            <Mail className="w-4 h-4 text-[var(--sa-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              id="login-email"
                              type="email"
                              autoFocus
                              required
                              value={email}
                              onChange={(e) => setEmail(e.target.value)}
                              placeholder="you@company.com"
                              className="sa-input w-full !pl-8"
                            />
                          </div>
                        </div>

                        <div>
                          <label
                            className="block text-[12.5px] font-semibold text-[var(--sa-text-secondary)] mb-1"
                            htmlFor="login-password"
                          >
                            Password
                          </label>
                          <div className="relative">
                            <KeyRound className="w-4 h-4 text-[var(--sa-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              id="login-password"
                              type="password"
                              required
                              value={password}
                              onChange={(e) => setPassword(e.target.value)}
                              placeholder="Enter password"
                              className="sa-input w-full !pl-8"
                            />
                          </div>
                        </div>

                        <div className="pt-1 flex flex-wrap items-center justify-between gap-3">
                          {emailMode === 'signin' ? (
                            <button
                              type="button"
                              onClick={() => void handleResetPassword()}
                              disabled={loading}
                              className="text-[12.5px] font-medium text-[var(--sa-muted)] hover:text-[var(--sa-text)] hover:underline cursor-pointer"
                            >
                              Forgot password?
                            </button>
                          ) : (
                            <span className="text-[12px] text-[var(--sa-muted)]">
                              Minimum 6 characters required
                            </span>
                          )}

                          <button
                            type="submit"
                            disabled={loading}
                            className="sa-btn-primary px-5"
                          >
                            {loading
                              ? 'Please wait...'
                              : emailMode === 'signin'
                                ? 'Sign In to Workspace'
                                : 'Create Account'}
                          </button>
                        </div>
                      </form>
                    </div>
                  )}

                  {view === 'modules' && (
                    <div className="pt-5 space-y-4">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {AD_CAPABILITIES.map((mod) => (
                          <div
                            key={mod.index}
                            className="p-3 border border-[var(--sa-border)] rounded-[2px] bg-[var(--sa-surface-alt)]/50 space-y-1"
                          >
                            <div className="flex items-center gap-2 text-[13px] font-bold text-[var(--sa-text)]">
                              <Layers className="w-3.5 h-3.5 text-[var(--sa-accent-text)] shrink-0" />
                              <span>{mod.title}</span>
                            </div>
                            <p className="text-[12px] text-[var(--sa-muted)] leading-relaxed">
                              {mod.detail}
                            </p>
                          </div>
                        ))}
                      </div>
                      <div className="flex justify-end">
                        <button
                          type="button"
                          disabled={loading}
                          onClick={() => void handleGoogleLogin()}
                          className="sa-btn-primary"
                        >
                          <span>Sign In with Google</span>
                          <ArrowRight className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  )}

                  {view === 'shortcuts' && (
                    <div className="pt-5 space-y-4">
                      <div className="border border-[var(--sa-border)] rounded-[2px] divide-y divide-[var(--sa-border)]">
                        {DESKTOP_SHORTCUTS.map((sc) => (
                          <div
                            key={sc.key}
                            className="px-3 py-2 flex items-center justify-between gap-4 text-[13px]"
                          >
                            <span className="text-[var(--sa-text-secondary)]">{sc.desc}</span>
                            <span className="font-mono font-bold text-[var(--sa-navy)] dark:text-[#5eead4] shrink-0 tabular-nums">
                              {sc.key}
                            </span>
                          </div>
                        ))}
                      </div>
                      <div className="flex justify-end">
                        <button
                          type="button"
                          disabled={loading}
                          onClick={() => void handleGoogleLogin()}
                          className="sa-btn-primary"
                        >
                          <span>Sign In with Google</span>
                          <ArrowRight className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <div className="mt-5 pt-3 border-t border-[var(--sa-border)] text-[12px] text-[var(--sa-muted)] flex flex-wrap items-center justify-between gap-2">
                  <span>Isolated per-company cloud storage</span>
                  <span>Admin · Accountant · Staff roles</span>
                </div>
              </div>
            </section>
          </div>

          {/* Row 2: Full-Width Product Highlights Strip */}
          <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border border-[var(--sa-border-strong)] rounded-[2px] bg-[var(--sa-surface)] divide-y sm:divide-y-0 sm:divide-x divide-[var(--sa-border)]">
            {SUITE_HIGHLIGHTS.map((item) => (
              <div key={item.label} className="p-4 space-y-1">
                <div className="font-mono text-[18px] font-bold text-[var(--sa-navy)] dark:text-[#5eead4] tabular-nums">
                  {item.metric}
                </div>
                <div className="text-[13.5px] font-bold text-[var(--sa-text)]">
                  {item.label}
                </div>
                <p className="text-[12.5px] text-[var(--sa-muted)] leading-relaxed">
                  {item.note}
                </p>
              </div>
            ))}
          </section>

          {/* Row 3: Interactive Workflow Showcase Banner (Product Advertising) */}
          <section className="border border-[var(--sa-border-strong)] rounded-[2px] bg-[var(--sa-surface)] overflow-hidden">
            <div className="px-5 py-3 border-b border-[var(--sa-border)] bg-[var(--sa-surface-alt)] flex flex-wrap items-center justify-between gap-3">
              <div className="text-[13.5px] font-bold text-[var(--sa-text)]">
                Explore What You Get Inside Smart Accounting (Classic Edition)
              </div>
              <div className="flex flex-wrap items-center gap-1 bg-[var(--sa-surface)] border border-[var(--sa-border)] rounded-[2px] p-0.5">
                {SHOWCASE_TABS.map((tab) => {
                  const active = tab.id === showcaseTab;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setShowcaseTab(tab.id)}
                      className={`px-3 py-1 text-[12.5px] font-semibold rounded-[1px] cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                        active
                          ? 'bg-[var(--sa-navy)] text-white'
                          : 'text-[var(--sa-text-secondary)] hover:text-[var(--sa-text)]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="p-5 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
              <div className="lg:col-span-7 space-y-3">
                <h3 className="font-display text-[19px] font-bold text-[var(--sa-text)] [text-wrap:balance]">
                  {activeShowcase.headline}
                </h3>
                <p className="text-[13.5px] text-[var(--sa-text-secondary)] leading-relaxed">
                  <span className="font-semibold text-[var(--sa-text)]">How it works:</span>{' '}
                  {activeShowcase.mechanism} — {activeShowcase.outcome}.
                </p>
                <div className="pt-1 space-y-1.5">
                  {activeShowcase.points.map((pt, i) => (
                    <div key={pt} className="text-[13px] text-[var(--sa-text-secondary)] flex items-baseline gap-2">
                      <span className="font-mono text-[12px] font-bold text-[var(--sa-accent-text)] shrink-0">
                        0{i + 1}.
                      </span>
                      <span>{pt}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="lg:col-span-5 p-5 border border-[var(--sa-border)] rounded-[2px] bg-[var(--sa-surface-alt)]/60 flex flex-col justify-between gap-4">
                <div className="space-y-1.5">
                  <div className="text-[12.5px] font-bold text-[var(--sa-accent-text)]">
                    Ready for Your Business Books
                  </div>
                  <div className="text-[15px] font-bold text-[var(--sa-text)]">
                    Create your company in under a minute
                  </div>
                  <p className="text-[12.5px] text-[var(--sa-muted)] leading-relaxed">
                    Sign in with Google or email, add your company profile, and start recording GST invoices, godown stock, and reports right away.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={loading}
                  onClick={onStartFreeWorkspace}
                  className="sa-btn-primary w-full py-2 text-[13.5px]"
                >
                  <span>Start Free Workspace</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          </section>
        </div>
      </main>

      {/* Bottom Desktop Strip */}
      <footer className="h-8 px-4 sm:px-6 bg-[var(--sa-surface)] border-t border-[var(--sa-border-strong)] flex items-center justify-between gap-4 text-[12px] text-[var(--sa-muted)] shrink-0">
        <div className="flex items-center gap-4 min-w-0 truncate">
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
          <span className="hidden sm:inline" aria-hidden="true">·</span>
          <span className="hidden sm:inline truncate">
            Cloud accounting, GST billing, godown inventory &amp; financial reporting
          </span>
        </div>
        <div className="font-medium whitespace-nowrap shrink-0">
          Global Software · Smart Accounting (Classic Edition)
        </div>
      </footer>
    </div>
  );
}
