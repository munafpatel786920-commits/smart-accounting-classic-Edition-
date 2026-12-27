import { useEffect, useState } from 'react';
import { Sun, Moon, Keyboard, RotateCcw, Sliders, Check } from 'lucide-react';
import type { Company, ScreenId } from '../types/accounting';
import type { NavOptions } from '../types/workspace';
import {
  DEFAULT_SHORTCUTS,
  SHORTCUT_META,
  eventToShortcutString,
  type ShortcutId,
  type ShortcutMap,
} from '../utils/shortcuts';

const CATEGORIES: ('Workspace' | 'Transactions' | 'Masters & Company' | 'Navigation')[] = [
  'Workspace',
  'Transactions',
  'Masters & Company',
  'Navigation',
];

export function SettingsWorkspace({
  company,
  theme,
  onSetTheme,
  shortcuts,
  onUpdateShortcuts,
  onResetShortcuts,
  onSaveCompanyConfig,
  onNavigate,
  onBack,
}: {
  company: Company | null;
  theme: 'light' | 'dark';
  onSetTheme: (t: 'light' | 'dark') => void;
  shortcuts: ShortcutMap;
  onUpdateShortcuts: (next: ShortcutMap) => void;
  onResetShortcuts: () => void;
  onSaveCompanyConfig: (updates: Partial<Company>) => Promise<void>;
  onNavigate: (screen: ScreenId, opts?: NavOptions) => void;
  onBack?: () => void;
}) {
  const [dateFormat, setDateFormat] = useState(company?.dateFormat || 'DD-MM-YYYY');
  const [voucherNumbering, setVoucherNumbering] = useState<'automatic' | 'manual'>(
    company?.voucherNumbering || 'automatic'
  );
  const [currencySymbol, setCurrencySymbol] = useState(company?.currencySymbol || '₹');
  const [decimalPlaces, setDecimalPlaces] = useState(company?.decimalPlaces ?? 2);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [capturingId, setCapturingId] = useState<ShortcutId | null>(null);

  useEffect(() => {
    if (!company) return;
    setDateFormat(company.dateFormat || 'DD-MM-YYYY');
    setVoucherNumbering(company.voucherNumbering || 'automatic');
    setCurrencySymbol(company.currencySymbol || '₹');
    setDecimalPlaces(company.decimalPlaces ?? 2);
  }, [company]);

  useEffect(() => {
    if (!capturingId) return;
    const h = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        setCapturingId(null);
        return;
      }
      const combo = eventToShortcutString(e);
      if (!combo) return;
      onUpdateShortcuts({ ...shortcuts, [capturingId]: combo });
      setCapturingId(null);
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [capturingId, onUpdateShortcuts, shortcuts]);

  useEffect(() => {
    if (capturingId || !onBack) return;
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.metaKey) {
        if (document.querySelector('[role="dialog"], [aria-modal="true"], [data-sa-top-dropdown="true"]')) return;
        e.preventDefault();
        e.stopPropagation();
        onBack();
      }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [capturingId, onBack]);

  const handleSavePrefs = async () => {
    if (!company) return;
    setSaving(true);
    setSaveError('');
    try {
      await onSaveCompanyConfig({
        dateFormat,
        voucherNumbering,
        currencySymbol,
        decimalPlaces,
      });
      setSavedNotice(true);
      window.setTimeout(() => setSavedNotice(false), 2200);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Failed to save workspace preferences.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto bg-[var(--sa-bg)] p-4 sm:p-5">
      <div className="w-full space-y-4">
        <div className="bg-[var(--sa-surface)] border border-[var(--sa-border)] rounded-[3px] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-[19px] font-bold text-[var(--sa-text)]">
              Workspace Settings &amp; Keyboard Bindings
            </h1>
            <p className="text-[13.5px] text-[var(--sa-muted)] mt-0.5">
              Configure theme contrast, accounting display defaults, and desktop keyboard shortcuts
            </p>
          </div>
          {company && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onNavigate('company_features')}
                className="sa-btn"
              >
                Accounting Features
              </button>
              <button
                type="button"
                onClick={() => onNavigate('company_users')}
                className="sa-btn"
              >
                User Permissions
              </button>
            </div>
          )}
        </div>

        {/* Appearance & Theme */}
        <section className="sa-card overflow-hidden">
          <div className="sa-section-head">
            <span>Workspace Appearance</span>
          </div>
          <div className="p-4 flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="font-semibold text-[14.5px] text-[var(--sa-text)]">
                Color Theme
              </div>
              <p className="text-[13.5px] text-[var(--sa-muted)] mt-0.5">
                Switch between Classic Ivory Daylight and Classic Slate Dark workspace contrast
              </p>
            </div>
            <div className="inline-flex items-center border border-[var(--sa-border-strong)] rounded-[3px] bg-[var(--sa-surface-alt)] p-0.5">
              <button
                type="button"
                onClick={() => onSetTheme('light')}
                className={`px-3.5 py-1.5 rounded-[2px] text-[13.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                  theme === 'light'
                    ? 'bg-[var(--sa-navy)] text-white'
                    : 'text-[var(--sa-muted)] hover:text-[var(--sa-text)]'
                }`}
              >
                <Sun className="w-4 h-4" />
                <span>Light Classic</span>
              </button>
              <button
                type="button"
                onClick={() => onSetTheme('dark')}
                className={`px-3.5 py-1.5 rounded-[2px] text-[13.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                  theme === 'dark'
                    ? 'bg-[var(--sa-navy)] text-white'
                    : 'text-[var(--sa-muted)] hover:text-[var(--sa-text)]'
                }`}
              >
                <Moon className="w-4 h-4" />
                <span>Dark Classic</span>
              </button>
            </div>
          </div>
        </section>

        {/* Company Preferences */}
        {company && (
          <section className="sa-card overflow-hidden">
            <div className="sa-section-head">
              <span className="flex items-center gap-2">
                <Sliders className="w-4 h-4 text-[var(--sa-accent-text)]" />
                <span>Format &amp; Voucher Defaults — {company.name}</span>
              </span>
              <button
                type="button"
                disabled={saving}
                onClick={handleSavePrefs}
                className="sa-btn-primary"
              >
                {savedNotice ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    <span>Saved</span>
                  </>
                ) : saving ? (
                  'Saving...'
                ) : (
                  'Save Preferences'
                )}
              </button>
            </div>
            {saveError && (
              <div className="mx-4 mt-3 rounded-[2px] border border-[var(--sa-danger)] bg-red-50 dark:bg-red-950/40 px-3 py-1.5 text-[13px] font-medium text-red-700 dark:text-red-300">
                {saveError}
              </div>
            )}

            <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-[14px]">
              <label className="block font-medium text-[var(--sa-text-secondary)]">
                Date Display Format
                <select
                  className="sa-input w-full mt-1 font-mono"
                  value={dateFormat}
                  onChange={(e) => setDateFormat(e.target.value)}
                >
                  <option value="DD-MM-YYYY">DD-MM-YYYY</option>
                  <option value="YYYY-MM-DD">YYYY-MM-DD</option>
                  <option value="MM-DD-YYYY">MM-DD-YYYY</option>
                </select>
              </label>
              <label className="block font-medium text-[var(--sa-text-secondary)]">
                Voucher Numbering
                <select
                  className="sa-input w-full mt-1"
                  value={voucherNumbering}
                  onChange={(e) => setVoucherNumbering(e.target.value as 'automatic' | 'manual')}
                >
                  <option value="automatic">Automatic</option>
                  <option value="manual">Manual</option>
                </select>
              </label>
              <label className="block font-medium text-[var(--sa-text-secondary)]">
                Currency Symbol
                <input
                  className="sa-input w-full mt-1 font-mono"
                  value={currencySymbol}
                  onChange={(e) => setCurrencySymbol(e.target.value)}
                  maxLength={4}
                />
              </label>
              <label className="block font-medium text-[var(--sa-text-secondary)]">
                Decimal Places
                <select
                  className="sa-input w-full mt-1 font-mono"
                  value={decimalPlaces}
                  onChange={(e) => setDecimalPlaces(Number(e.target.value))}
                >
                  <option value={0}>0</option>
                  <option value={2}>2</option>
                  <option value={3}>3</option>
                </select>
              </label>
            </div>
          </section>
        )}

        {/* Categorized Keyboard Shortcuts */}
        <section className="sa-card overflow-hidden">
          <div className="sa-section-head px-4 py-2.5">
            <div className="flex items-center gap-2">
              <Keyboard className="w-4 h-4 text-[var(--sa-accent-text)]" />
              <span>Customizable Keyboard Bindings</span>
            </div>
            <button type="button" onClick={onResetShortcuts} className="sa-btn">
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Defaults</span>
            </button>
          </div>
          <div className="px-4 py-2 border-b border-[var(--sa-border)] bg-[var(--sa-surface-alt)] text-[13px] text-[var(--sa-muted)]">
            Click any shortcut button and press your preferred key combination (e.g. Ctrl+K, Alt+3). Press Esc to cancel capture.
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-[var(--sa-border)]">
            {CATEGORIES.map((cat) => {
              const items = SHORTCUT_META.filter((m) => m.category === cat);
              return (
                <div key={cat} className="border-b border-[var(--sa-border)] last:border-b-0">
                  <div className="px-4 py-2 bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border)] text-[12.5px] font-bold uppercase tracking-wide text-[var(--sa-text-secondary)]">
                    {cat}
                  </div>
                  <div className="divide-y divide-[var(--sa-border)]">
                    {items.map((item) => {
                      const isCapturing = capturingId === item.id;
                      const currentKey = shortcuts[item.id] || DEFAULT_SHORTCUTS[item.id];
                      return (
                        <div
                          key={item.id}
                          className="px-4 py-2 flex items-center justify-between gap-3 text-[13.5px] hover:bg-[var(--sa-surface-hover)]"
                        >
                          <span className="font-medium text-[var(--sa-text)] truncate">
                            {item.label}
                          </span>
                          <button
                            type="button"
                            onClick={() => setCapturingId(isCapturing ? null : item.id)}
                            className={`px-2.5 py-1 rounded-[2px] font-mono text-[12.5px] border cursor-pointer shrink-0 ${
                              isCapturing
                                ? 'border-[var(--sa-select-border)] bg-[var(--sa-select-bg)] text-[var(--sa-select-text)] font-bold'
                                : 'border-[var(--sa-border-strong)] bg-[var(--sa-surface)] text-[var(--sa-text)] hover:border-[var(--sa-navy)]'
                            }`}
                          >
                            {isCapturing ? 'Press keys…' : currentKey}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}
