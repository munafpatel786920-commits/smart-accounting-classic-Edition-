import { useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import { auth, googleProvider } from '../firebase';
import { ShieldCheck, Layers, Command, BarChart3, ArrowRight } from 'lucide-react';
import { BrandMark } from './BrandMark';

export function LoginScreen() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleGoogleLogin = async () => {
    setError('');
    setLoading(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign-in failed.';
      setError(msg.includes('popup-closed') ? 'Sign-in window was closed.' : msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen w-screen flex flex-col bg-[var(--sa-bg)] text-[var(--sa-text)]">
      {/* Classic Top Strip */}
      <header className="h-12 px-5 border-b border-[var(--sa-border-strong)] bg-[var(--sa-surface)] flex items-center justify-between gap-6 shrink-0">
        <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
          <BrandMark size={30} />
          <span className="font-display font-bold text-base tracking-tight text-[var(--sa-text)]">
            Smart Accounting (Classic Edition)
          </span>
        </div>
        <div className="hidden sm:flex items-center gap-2.5 text-sm text-[var(--sa-muted)]">
          <span>Global Software</span>
        </div>
        <button
          type="button"
          onClick={handleGoogleLogin}
          disabled={loading}
          className="sa-btn-primary"
        >
          {loading ? 'Signing in...' : 'Sign In'}
        </button>
      </header>

      {/* Main Desktop Sign-In Frame */}
      <main className="flex-1 flex items-center justify-center p-6 overflow-auto">
        <div className="w-full max-w-4xl border border-[var(--sa-border-strong)] rounded-[3px] bg-[var(--sa-surface)] grid grid-cols-1 md:grid-cols-12 overflow-hidden shadow-sm">
          {/* Left Product Brief */}
          <div className="md:col-span-7 p-7 bg-[var(--sa-surface-alt)] border-b md:border-b-0 md:border-r border-[var(--sa-border)] flex flex-col justify-between gap-6">
            <div>
              <div className="text-[13px] font-bold uppercase tracking-wide text-[var(--sa-accent-text)]">
                Smart Accounting (Classic Edition)
              </div>
              <h1 className="font-display text-2xl font-bold text-[var(--sa-text)] tracking-tight mt-2 [text-wrap:balance]">
                Classic Desktop Accounting &amp; Financial ERP Workspace
              </h1>
              <p className="text-[14.5px] text-[var(--sa-text-secondary)] mt-2.5 leading-relaxed">
                Designed for fast keyboard and mouse accounting workflows across double-entry vouchers, GST invoicing, inventory ledgers, banking reconciliation, payroll, and statutory financial statements.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-6">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-sm font-bold text-[var(--sa-text)]">
                    <Layers className="w-4 h-4 text-[var(--sa-navy)] dark:text-[var(--sa-accent-text)] shrink-0" />
                    <span>Multi-Tab Documents</span>
                  </div>
                  <p className="text-[13.5px] text-[var(--sa-muted)]">
                    Switch seamlessly across vouchers, ledgers, and reports with Ctrl+PageUp / PageDown.
                  </p>
                </div>
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-sm font-bold text-[var(--sa-text)]">
                    <Command className="w-4 h-4 text-[var(--sa-navy)] dark:text-[var(--sa-accent-text)] shrink-0" />
                    <span>Full Keyboard + Mouse</span>
                  </div>
                  <p className="text-[13.5px] text-[var(--sa-muted)]">
                    Enter-key field entry, searchable dropdowns, context menus, and customizable shortcuts.
                  </p>
                </div>
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-sm font-bold text-[var(--sa-text)]">
                    <BarChart3 className="w-4 h-4 text-[var(--sa-navy)] dark:text-[var(--sa-accent-text)] shrink-0" />
                    <span>Statutory Statements</span>
                  </div>
                  <p className="text-[13.5px] text-[var(--sa-muted)]">
                    Live Trial Balance, Balance Sheet, P&amp;L, GST GSTR-3B/1, BRS, and variance analysis.
                  </p>
                </div>
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-sm font-bold text-[var(--sa-text)]">
                    <ShieldCheck className="w-4 h-4 text-[var(--sa-navy)] dark:text-[var(--sa-accent-text)] shrink-0" />
                    <span>Company Isolation &amp; Audit</span>
                  </div>
                  <p className="text-[13.5px] text-[var(--sa-muted)]">
                    Role-based access controls, atomic double-entry posting, and transaction audit logs.
                  </p>
                </div>
              </div>
            </div>

            <div className="pt-3.5 border-t border-[var(--sa-border)] text-[13px] text-[var(--sa-muted)] flex flex-wrap items-center gap-2">
              <span>General Ledger</span>
              <span aria-hidden="true">·</span>
              <span>Invoicing &amp; GST</span>
              <span aria-hidden="true">·</span>
              <span>Inventory</span>
              <span aria-hidden="true">·</span>
              <span>Banking &amp; BRS</span>
              <span aria-hidden="true">·</span>
              <span>Payroll &amp; TDS</span>
            </div>
          </div>

          {/* Right Sign-In Column */}
          <div className="md:col-span-5 p-7 flex flex-col justify-center bg-[var(--sa-surface)]">
            <h2 className="font-display text-lg font-bold text-[var(--sa-text)]">
              Open Your Accounting Workspace
            </h2>
            <p className="text-sm text-[var(--sa-muted)] mt-1.5 mb-5 leading-relaxed">
              Sign in with your Google account to access your isolated company books and saved financial records.
            </p>

            {error && (
              <div className="mb-4 rounded-[3px] border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 px-3 py-2 text-sm font-medium">
                {error}
              </div>
            )}

            <button
              type="button"
              onClick={handleGoogleLogin}
              disabled={loading}
              autoFocus
              className="sa-btn-primary w-full !py-2.5 !min-h-[42px] text-[15px]"
            >
              <span>{loading ? 'Connecting...' : 'Sign In with Google'}</span>
              {!loading && <ArrowRight className="w-4 h-4" />}
            </button>

            <div className="mt-5 pt-4 border-t border-[var(--sa-border)] space-y-1.5 text-[13px] text-[var(--sa-muted)]">
              <div className="font-semibold text-[var(--sa-text-secondary)]">Data Protection</div>
              <p className="leading-relaxed">
                Scoped permissions across Admin, Accountant, and Staff roles with immutable voucher history.
              </p>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
