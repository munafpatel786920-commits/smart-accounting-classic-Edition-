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

const SUITE_CAPABILITIES = [
  {
    title: 'Double-Entry Vouchers',
    detail: 'Sales, Purchase, Receipt, Payment, Contra, Journal, Credit/Debit Notes, Orders & Challans.',
  },
  {
    title: 'Godown & Batch Inventory',
    detail: 'Multi-godown stock tracking, BOM manufacturing, Price Lists with quantity slabs, and Stock Summary.',
  },
  {
    title: 'GST, TDS & Statutory',
    detail: 'GSTR-1, GSTR-3B summaries, HSN/SAC tax calculations, TDS tracking, and Bank Reconciliation.',
  },
  {
    title: 'Financial Statements',
    detail: 'Real-time Trial Balance, Profit & Loss, Balance Sheet, Day Book, Cash Flow, and Party Ledgers.',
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

export function LoginScreen() {
  const [view, setView] = useState<GatewayView>('gateway');
  const [activeIndex, setActiveIndex] = useState<number>(0);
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

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-[#D5DCE4] dark:bg-[#0B1220] text-[var(--sa-text)] select-none">
      {/* Top Classic Workspace Title Bar (3-Zone Contract) */}
      <header className="h-11 px-4 bg-[var(--sa-navy)] text-white border-b border-black/30 flex items-center justify-between gap-8 shrink-0">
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
            Email Login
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

      {/* Main Classic Desktop Gateway Canvas */}
      <main className="flex-1 flex items-center justify-center p-4 sm:p-6 overflow-auto">
        <div className="w-full max-w-[660px] bg-[var(--sa-surface)] border border-[var(--sa-border-strong)] rounded-[2px] shadow-md overflow-hidden">
          {/* Dialog Window Title Strip */}
          <div className="h-8 px-3 bg-[#7EB6EA] dark:bg-[#1E3A5F] text-[#0F172A] dark:text-white border-b border-[var(--sa-border-strong)] flex items-center justify-between">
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
          <div className="p-6 sm:p-7">
            {/* Brand Header Row inside Dialog */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[var(--sa-border)]">
              <div className="flex items-center gap-3">
                <BrandMark size={40} />
                <div>
                  <h1 className="font-display text-[17px] font-bold text-[var(--sa-text)] [text-wrap:balance]">
                    Smart Accounting (Classic Edition)
                  </h1>
                  <p className="text-[12.5px] text-[var(--sa-muted)]">
                    Global Software · Cloud Accounting &amp; Inventory Suite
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
                    Sign in to access your isolated company books and financial records.
                  </p>
                  <p className="text-[12.5px] text-[var(--sa-muted)]">
                    Select one of the options below using click, arrow keys, or shortcut letters:
                  </p>
                </div>

                {/* Classic Horizontal Keyboard-Selectable Gateway Tiles */}
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-left">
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
                        className={`px-3 py-2.5 rounded-[2px] border transition-colors cursor-pointer flex flex-col justify-between min-h-[72px] focus-visible:outline-none ${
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

                <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-3">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => void handleGoogleLogin()}
                    className="sa-btn-primary px-5 py-2 text-[13.5px]"
                  >
                    <span>{loading ? 'Connecting to Workspace...' : 'Continue with Google Sign In'}</span>
                    {!loading && <ArrowRight className="w-4 h-4" />}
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
                    <label className="block text-[12.5px] font-semibold text-[var(--sa-text-secondary)] mb-1" htmlFor="login-email">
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
                    <label className="block text-[12.5px] font-semibold text-[var(--sa-text-secondary)] mb-1" htmlFor="login-password">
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
                  {SUITE_CAPABILITIES.map((mod) => (
                    <div
                      key={mod.title}
                      className="p-3 border border-[var(--sa-border)] rounded-[2px] bg-[var(--sa-surface-alt)]/50 space-y-1"
                    >
                      <div className="flex items-center gap-2 text-[13.5px] font-bold text-[var(--sa-text)]">
                        <Layers className="w-3.5 h-3.5 text-[var(--sa-accent-text)] shrink-0" />
                        <span>{mod.title}</span>
                      </div>
                      <p className="text-[12.5px] text-[var(--sa-muted)] leading-relaxed">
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
        </div>
      </main>

      {/* Bottom Desktop Strip */}
      <footer className="h-8 px-4 bg-[var(--sa-surface)] border-t border-[var(--sa-border-strong)] flex items-center justify-between gap-4 text-[12px] text-[var(--sa-muted)] shrink-0">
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
              <span className="font-mono font-semibold text-[var(--sa-text)]">← → / Enter:</span> Select option
            </span>
          )}
          <span className="hidden sm:inline" aria-hidden="true">·</span>
          <span className="hidden sm:inline truncate">
            Isolated per-user cloud accounting with role-based access
          </span>
        </div>
        <div className="font-medium whitespace-nowrap shrink-0">
          Global Software · Smart Accounting (Classic Edition)
        </div>
      </footer>
    </div>
  );
}
