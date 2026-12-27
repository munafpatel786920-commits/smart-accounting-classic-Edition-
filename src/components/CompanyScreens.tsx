import { useEffect, useMemo, useRef, useState } from 'react';
import { Building2, Eye, EyeOff, ImagePlus, Lock, Plus, Search, Pencil, Trash2, Check, Shield, X } from 'lucide-react';
import type { Company, CompanyMember, UserRole } from '../types/accounting';
import { DEFAULT_GST_RATES } from '../utils/constants';
import {
  compressLogoFile,
  hashCompanyPassword,
  isCompanyLocked,
  isSafeLogoDataUrl,
  verifyCompanyCredentials,
} from '../utils/companySecurity';
import {
  COUNTRY_PRESETS,
  detectUserCountryPreset,
  financialYearForMonth,
  getCountryPresetByName,
  type CountryPreset,
} from '../utils/countryPresets';
import { matchesCharKey, moveFocusNextOnEnter } from '../utils/keyboard';
import { formatDateDisplay, validateGSTIN, validatePAN } from '../utils/money';
import { SmartConfirmDialog } from './SmartDialogs';
import { DesktopContextMenu, SortableTh, type ContextMenuItem } from './DesktopControls';

function CompanyUnlockModal({
  company,
  purpose,
  onUnlocked,
  onCancel,
}: {
  company: Company;
  purpose: 'open' | 'alter' | 'delete';
  onUnlocked: () => void;
  onCancel: () => void;
}) {
  const [secId, setSecId] = useState('');
  const [secPass, setSecPass] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [err, setErr] = useState('');
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [onCancel]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    if (!secId.trim() || !secPass) {
      setErr('Please enter both Security ID and Password.');
      return;
    }
    setChecking(true);
    try {
      const ok = await verifyCompanyCredentials(company, secId, secPass);
      if (ok) {
        onUnlocked();
      } else {
        setErr('Invalid Security ID or Password.');
      }
    } catch {
      setErr('Verification failed. Please try again.');
    } finally {
      setChecking(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[150] bg-slate-950/55 flex items-center justify-center p-4 no-print"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Company Security Login"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm bg-[var(--sa-surface)] border border-[var(--sa-navy)] rounded-[2px] shadow-xl overflow-hidden"
      >
        <div className="bg-[var(--sa-navy)] text-white px-4 py-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Lock className="w-4 h-4 text-[#5eead4] shrink-0" />
            <span className="font-display text-[14px] font-bold truncate">
              {purpose === 'alter'
                ? 'Unlock to Edit Company'
                : purpose === 'delete'
                ? 'Unlock to Delete Company'
                : 'Company Security'}
            </span>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close"
            className="p-0.5 rounded-[2px] hover:bg-white/15 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 space-y-3">
          <div className="flex items-center gap-2.5 pb-2 border-b border-[var(--sa-border)]">
            {isSafeLogoDataUrl(company.logoDataUrl) ? (
              <img
                src={company.logoDataUrl}
                alt={company.name}
                className="w-9 h-9 object-contain border border-[var(--sa-border)] rounded-[2px] bg-white shrink-0"
              />
            ) : (
              <div className="w-9 h-9 rounded-[2px] bg-[var(--sa-accent-soft)] flex items-center justify-center shrink-0">
                <Building2 className="w-4 h-4 text-[var(--sa-accent-text)]" />
              </div>
            )}
            <div className="min-w-0">
              <div className="font-bold text-[13.5px] text-[var(--sa-text)] truncate">{company.name}</div>
              <div className="text-[11.5px] text-[var(--sa-muted)]">Enter Security ID &amp; Password to continue</div>
            </div>
          </div>

          {err && (
            <div className="rounded-[2px] border border-[var(--sa-danger)] bg-red-50 dark:bg-red-950/40 px-2.5 py-1.5 text-[12px] font-medium text-red-700 dark:text-red-300">
              {err}
            </div>
          )}

          <div>
            <label className="block text-[12px] font-semibold text-[var(--sa-text-secondary)] mb-1">
              Security ID
            </label>
            <input
              autoFocus
              type="text"
              autoComplete="off"
              className="sa-input w-full"
              value={secId}
              onChange={(e) => setSecId(e.target.value)}
              placeholder="Enter Security ID"
            />
          </div>

          <div>
            <label className="block text-[12px] font-semibold text-[var(--sa-text-secondary)] mb-1">
              Password
            </label>
            <div className="relative">
              <input
                type={showPass ? 'text' : 'password'}
                autoComplete="current-password"
                className="sa-input w-full pr-9"
                value={secPass}
                onChange={(e) => setSecPass(e.target.value)}
                placeholder="Enter Password"
              />
              <button
                type="button"
                tabIndex={-1}
                onClick={() => setShowPass((v) => !v)}
                aria-label={showPass ? 'Hide password' : 'Show password'}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--sa-muted)] hover:text-[var(--sa-text)] cursor-pointer"
              >
                {showPass ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>
        </div>
        <div className="px-4 py-2.5 bg-[var(--sa-surface-alt)] border-t border-[var(--sa-border)] flex items-center justify-end gap-2">
          <button type="button" onClick={onCancel} className="sa-btn">Cancel</button>
          <button type="submit" disabled={checking} className="sa-btn-primary">
            {checking ? 'Verifying…' : 'Unlock'}
          </button>
        </div>
      </form>
    </div>
  );
}

export function CompanyListScreen({
  companies,
  activeCompany,
  isActive = true,
  onSelect,
  onCreate,
  onAlter,
  onDelete,
  onBack,
}: {
  companies: Company[];
  activeCompany: Company | null;
  isActive?: boolean;
  onSelect: (c: Company) => void;
  onCreate: () => void;
  onAlter: (c: Company) => void;
  onDelete: (c: Company) => Promise<void>;
  onBack: () => void;
}) {
  const [search, setSearch] = useState('');
  const [selIdx, setSelIdx] = useState(0);
  const [sortKey, setSortKey] = useState<string>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [pendingDelete, setPendingDelete] = useState<Company | null>(null);
  const [unlockTarget, setUnlockTarget] = useState<{ company: Company; purpose: 'open' | 'alter' | 'delete' } | null>(null);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; item: Company } | null>(null);

  const requestOpen = (c: Company) => {
    if (isCompanyLocked(c) && c.id !== activeCompany?.id) {
      setUnlockTarget({ company: c, purpose: 'open' });
    } else {
      onSelect(c);
    }
  };

  const requestAlter = (c: Company) => {
    if (isCompanyLocked(c)) {
      setUnlockTarget({ company: c, purpose: 'alter' });
    } else {
      onAlter(c);
    }
  };

  const requestDelete = (c: Company) => {
    if (isCompanyLocked(c)) {
      setUnlockTarget({ company: c, purpose: 'delete' });
    } else {
      setPendingDelete(c);
    }
  };

  const handleSort = (key: string) => {
    if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(key);
      setSortDir('asc');
    }
  };

  const filtered = useMemo(() => {
    const base = companies.filter((c) =>
      `${c.name} ${c.city || ''} ${c.gstin || ''} ${c.state || ''}`
        .toLowerCase()
        .includes(search.toLowerCase())
    );
    return [...base].sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'state') cmp = (a.state || '').localeCompare(b.state || '');
      else if (sortKey === 'gstin') cmp = (a.gstin || '').localeCompare(b.gstin || '');
      else if (sortKey === 'fyStart') cmp = (a.fyStart || '').localeCompare(b.fyStart || '');
      else cmp = a.name.localeCompare(b.name);
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [companies, search, sortDir, sortKey]);

  useEffect(() => {
    if (!isActive) return;
    const onEditActive = () => {
      if (filtered[selIdx]) requestAlter(filtered[selIdx]);
    };
    window.addEventListener('sa-edit-active', onEditActive);
    return () => window.removeEventListener('sa-edit-active', onEditActive);
  }, [filtered, isActive, onAlter, selIdx]);

  useEffect(() => {
    if (!isActive) return;
    const h = (e: KeyboardEvent) => {
      if (pendingDelete || ctxMenu || unlockTarget) return;
      if (e.key === 'Escape') {
        if (search) {
          e.preventDefault();
          e.stopPropagation();
          setSearch('');
        } else {
          e.preventDefault();
          e.stopPropagation();
          onBack();
        }
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        setSelIdx((i) => Math.min(Math.max(0, filtered.length - 1), i + 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        setSelIdx((i) => Math.max(0, i - 1));
      } else if (e.ctrlKey && e.key === 'Enter' && filtered[selIdx]) {
        e.preventDefault();
        e.stopPropagation();
        requestAlter(filtered[selIdx]);
      } else if (e.key === 'Enter' && filtered[selIdx]) {
        const tag = (document.activeElement as HTMLElement | null)?.tagName;
        if (tag !== 'BUTTON' && tag !== 'A') {
          e.preventDefault();
          e.stopPropagation();
          requestOpen(filtered[selIdx]);
        }
      } else if (e.key === 'Delete' && filtered[selIdx]) {
        const tag = (document.activeElement as HTMLElement | null)?.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA') {
          e.preventDefault();
          requestDelete(filtered[selIdx]);
        }
      }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [ctxMenu, filtered, isActive, onAlter, onBack, onCreate, onSelect, pendingDelete, search, selIdx, unlockTarget]);

  const menuItems: ContextMenuItem[] = ctxMenu
    ? [
        { id: 'open', label: 'Open Company Workspace', shortcut: 'Enter', onSelect: () => requestOpen(ctxMenu.item) },
        { id: 'edit', label: 'Edit Company Details', shortcut: 'Ctrl+E', onSelect: () => requestAlter(ctxMenu.item) },
        { id: 'new', label: 'Create New Company', shortcut: 'Ctrl+N', dividerBefore: true, onSelect: onCreate },
        { id: 'del', label: 'Delete Company', danger: true, dividerBefore: true, onSelect: () => requestDelete(ctxMenu.item) },
      ]
    : [];

  return (
    <div className="h-full overflow-y-auto bg-[var(--sa-bg)] p-4">
      <div className="w-full space-y-3.5">
        <div className="sa-card px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h1 className="font-display text-lg font-bold text-[var(--sa-text)]">
              Companies &amp; Organizations
            </h1>
            <p className="text-[13px] text-[var(--sa-muted)]">
              Select a company to activate, double-click to open, or right-click for actions
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onCreate} className="sa-btn-primary">
              <Plus className="w-4 h-4" />
              <span>Create Company</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative w-full sm:w-96">
            <Search className="w-4 h-4 text-[var(--sa-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              data-sa-search="true"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setSelIdx(0);
              }}
              placeholder="Search companies by name, city, state, or GSTIN..."
              className="sa-input w-full pl-8"
              autoFocus
            />
          </div>
          <span className="text-[13px] text-[var(--sa-muted)] font-mono tabular-nums">
            {filtered.length} organization{filtered.length === 1 ? '' : 's'}
          </span>
        </div>

        <div className="sa-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-[14px] border-collapse">
              <thead>
                <tr className="border-b-2 border-[var(--sa-border-strong)] bg-[var(--sa-surface-alt)] text-[var(--sa-text-secondary)]">
                  <SortableTh label="Company Name" sortKey="name" activeSortKey={sortKey} sortDir={sortDir} onSort={handleSort} />
                  <SortableTh label="State" sortKey="state" activeSortKey={sortKey} sortDir={sortDir} onSort={handleSort} />
                  <SortableTh label="GSTIN" sortKey="gstin" activeSortKey={sortKey} sortDir={sortDir} onSort={handleSort} />
                  <SortableTh label="Financial Year" sortKey="fyStart" activeSortKey={sortKey} sortDir={sortDir} onSort={handleSort} />
                  <th className="px-3 py-2 font-bold text-left">Books Begin</th>
                  <th className="px-3 py-2 font-bold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--sa-border)]">
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-6 py-10 text-center text-[var(--sa-muted)]">
                      No companies found. Click &ldquo;Create Company&rdquo; to initialize your workspace.
                    </td>
                  </tr>
                ) : (
                  filtered.map((c, idx) => {
                    const isCurrent = c.id === activeCompany?.id;
                    const isSel = idx === selIdx;
                    return (
                      <tr
                        key={c.id}
                        onClick={() => setSelIdx(idx)}
                        onDoubleClick={() => requestOpen(c)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          setSelIdx(idx);
                          setCtxMenu({ x: e.clientX, y: e.clientY, item: c });
                        }}
                        className={`cursor-pointer ${
                          isSel
                            ? 'sa-row-selected'
                            : isCurrent
                            ? 'bg-[var(--sa-accent-soft)]'
                            : 'hover:bg-[var(--sa-surface-hover)]'
                        }`}
                      >
                        <td className="px-3 py-2.5">
                          <div className="flex items-center gap-2.5">
                            {isSafeLogoDataUrl(c.logoDataUrl) ? (
                              <img
                                src={c.logoDataUrl}
                                alt={c.name}
                                className="w-7 h-7 object-contain rounded-[2px] border border-[var(--sa-border)] bg-white shrink-0"
                              />
                            ) : (
                              <Building2 className="w-4 h-4 text-[var(--sa-accent-text)] shrink-0" />
                            )}
                            <div>
                              <div className="font-bold text-[var(--sa-text)] flex items-center gap-2">
                                <span>{c.name}</span>
                                {isCompanyLocked(c) && (
                                  <span title="Password protected">
                                    <Lock className="w-3.5 h-3.5 text-[var(--sa-warning)]" />
                                  </span>
                                )}
                                {isCurrent && (
                                  <span className="text-[12px] font-semibold text-[var(--sa-accent-text)] inline-flex items-center gap-0.5">
                                    <Check className="w-3.5 h-3.5" /> Active
                                  </span>
                                )}
                              </div>
                              {c.city && <div className="text-[12.5px] text-[var(--sa-muted)]">{c.city}</div>}
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-[var(--sa-text-secondary)]">{c.state || '—'}</td>
                        <td className="px-3 py-2.5 font-mono text-[var(--sa-text-secondary)]">{c.gstin || '—'}</td>
                        <td className="px-3 py-2.5 font-mono tabular-nums text-[var(--sa-text-secondary)]">
                          {formatDateDisplay(c.fyStart)} to {formatDateDisplay(c.fyEnd)}
                        </td>
                        <td className="px-3 py-2.5 font-mono tabular-nums text-[var(--sa-text-secondary)]">
                          {formatDateDisplay(c.booksBegin)}
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                requestOpen(c);
                              }}
                              className="sa-btn"
                            >
                              Open
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                requestAlter(c);
                              }}
                              className="sa-btn"
                              title="Edit Company (Ctrl+E)"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                requestDelete(c);
                              }}
                              className="sa-btn text-[var(--sa-danger)]"
                              title="Delete Company"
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
        </div>
      </div>

      {ctxMenu && (
        <DesktopContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          items={menuItems}
          onClose={() => setCtxMenu(null)}
        />
      )}

      {pendingDelete && (
        <SmartConfirmDialog
          title="Delete Company Workspace"
          message={`Permanently delete "${pendingDelete.name}" and all associated ledgers, vouchers, and stock records?\nThis action cannot be undone.`}
          danger
          confirmLabel="Delete Company"
          onConfirm={async () => {
            const target = pendingDelete;
            setPendingDelete(null);
            await onDelete(target);
          }}
          onCancel={() => setPendingDelete(null)}
        />
      )}

      {unlockTarget && (
        <CompanyUnlockModal
          company={unlockTarget.company}
          purpose={unlockTarget.purpose}
          onCancel={() => setUnlockTarget(null)}
          onUnlocked={() => {
            const { company: target, purpose } = unlockTarget;
            setUnlockTarget(null);
            if (purpose === 'alter') onAlter(target);
            else if (purpose === 'delete') setPendingDelete(target);
            else onSelect(target);
          }}
        />
      )}
    </div>
  );
}

export function CompanyFormScreen({
  initial,
  isActive = true,
  onSave,
  onCancel,
}: {
  initial?: Company | null;
  isActive?: boolean;
  onSave: (data: Omit<Company, 'id' | 'ownerId' | 'memberUids' | 'createdAt' | 'updatedAt' | 'seeded'>) => Promise<void>;
  onCancel: () => void;
}) {
  const detectedRef = useRef<{ preset: CountryPreset; source: 'timezone' | 'locale' | 'default' } | null>(null);
  if (!detectedRef.current) {
    detectedRef.current = detectUserCountryPreset();
  }
  const initialPreset = initial
    ? getCountryPresetByName(initial.country || 'India')
    : detectedRef.current.preset;
  const initialFy = financialYearForMonth(initialPreset.fyStartMonth);

  const [name, setName] = useState(initial?.name || '');
  const [mailingName, setMailingName] = useState(initial?.mailingName || '');
  const [logoDataUrl, setLogoDataUrl] = useState(
    isSafeLogoDataUrl(initial?.logoDataUrl) ? initial?.logoDataUrl || '' : ''
  );
  const [logoError, setLogoError] = useState('');
  const logoInputRef = useRef<HTMLInputElement>(null);
  const [securityEnabled, setSecurityEnabled] = useState(Boolean(initial?.securityEnabled));
  const [securityId, setSecurityId] = useState(initial?.securityId || '');
  const [securityPassword, setSecurityPassword] = useState('');
  const [retypePassword, setRetypePassword] = useState('');
  const [showSecPass, setShowSecPass] = useState(false);
  const [showSecRetype, setShowSecRetype] = useState(false);
  const hasExistingSecurity = Boolean(initial?.securityEnabled && initial?.securityPasswordHash && initial?.securitySalt);

  const [address, setAddress] = useState(initial?.address || '');
  const [city, setCity] = useState(initial?.city || '');
  const [countryCode, setCountryCode] = useState(initialPreset.code);
  const [customCountry, setCustomCountry] = useState(
    initial && initialPreset.code === 'OTHER' ? initial.country || '' : ''
  );
  const [state, setState] = useState(
    initial?.state || (initialPreset.states.includes('Maharashtra') ? 'Maharashtra' : initialPreset.states[0] || '')
  );
  const [pinCode, setPinCode] = useState(initial?.pinCode || '');
  const [phone, setPhone] = useState(initial?.phone || '');
  const [email, setEmail] = useState(initial?.email || '');
  const [gstin, setGstin] = useState(initial?.gstin || '');
  const [pan, setPan] = useState(initial?.pan || '');
  const [fyStart, setFyStart] = useState(initial?.fyStart || initialFy.fyStart);
  const [fyEnd, setFyEnd] = useState(initial?.fyEnd || initialFy.fyEnd);
  const [booksBegin, setBooksBegin] = useState(initial?.booksBegin || initialFy.fyStart);
  const [currencySymbol, setCurrencySymbol] = useState(initial?.currencySymbol || initialPreset.currencySymbol);
  const [decimalPlaces, setDecimalPlaces] = useState(initial?.decimalPlaces ?? initialPreset.decimalPlaces);
  const [dateFormat, setDateFormat] = useState(initial?.dateFormat || initialPreset.dateFormat);
  const [gstEnabled, setGstEnabled] = useState(initial?.gstEnabled ?? initialPreset.gstEnabled);
  const [vatEnabled, setVatEnabled] = useState(initial?.vatEnabled ?? initialPreset.vatEnabled);
  const [tdsEnabled, setTdsEnabled] = useState(initial?.tdsEnabled ?? initialPreset.tdsEnabled);
  const [taxRatesText, setTaxRatesText] = useState(
    (initial?.gstRates?.length ? initial.gstRates : initialPreset.defaultTaxRates).join(', ')
  );
  const [autoBadge, setAutoBadge] = useState<string>(
    initial
      ? ''
      : detectedRef.current.source === 'default'
        ? 'Default: India'
        : `Auto-detected: ${initialPreset.name}`
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const savingRef = useRef(false);
  const formWrapRef = useRef<HTMLDivElement>(null);

  const handleLogoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setLogoError('');
    try {
      const compressed = await compressLogoFile(file);
      setLogoDataUrl(compressed);
    } catch (err) {
      setLogoError(err instanceof Error ? err.message : 'Failed to attach logo.');
    }
  };

  const activePreset = useMemo(
    () => COUNTRY_PRESETS.find((c) => c.code === countryCode) || COUNTRY_PRESETS[0],
    [countryCode]
  );

  const handleCountryChange = (nextCode: string) => {
    const preset = COUNTRY_PRESETS.find((c) => c.code === nextCode) || COUNTRY_PRESETS[0];
    setCountryCode(preset.code);
    setCurrencySymbol(preset.currencySymbol);
    setDecimalPlaces(preset.decimalPlaces);
    setDateFormat(preset.dateFormat);
    setGstEnabled(preset.gstEnabled);
    setVatEnabled(preset.vatEnabled);
    setTdsEnabled(preset.tdsEnabled);
    setTaxRatesText(preset.defaultTaxRates.join(', '));
    setState(preset.states[0] || '');
    if (preset.code !== 'OTHER') {
      setCustomCountry('');
    }
    if (!initial) {
      const nextFy = financialYearForMonth(preset.fyStartMonth);
      setFyStart(nextFy.fyStart);
      setFyEnd(nextFy.fyEnd);
      setBooksBegin(nextFy.fyStart);
    }
    setAutoBadge(`Auto-set for ${preset.name}: ${preset.currencyCode} (${preset.currencySymbol}) · ${preset.taxLabel}`);
    setError('');
  };

  const resolvedCountryName =
    activePreset.code === 'OTHER' ? customCountry.trim() || 'Other Country' : activePreset.name;

  const submit = async () => {
    if (savingRef.current) return;
    setError('');
    if (!name.trim()) {
      setError('Company Name is required.');
      return;
    }
    if (activePreset.code === 'IN') {
      if (gstin && !validateGSTIN(gstin)) {
        setError('Invalid GSTIN format. Expected 15-character GSTIN (e.g. 27AABCU9603R1ZM).');
        return;
      }
      if (pan && !validatePAN(pan)) {
        setError('Invalid PAN format. Expected 10-character PAN (e.g. AABCU9603R).');
        return;
      }
    }
    if (securityEnabled) {
      if (securityId.trim().length < 3) {
        setError('Security ID must be at least 3 characters.');
        return;
      }
      const changingPass = securityPassword.length > 0 || retypePassword.length > 0;
      if (!hasExistingSecurity || changingPass) {
        if (securityPassword.length < 6) {
          setError('Company Password must be at least 6 characters.');
          return;
        }
        if (securityPassword !== retypePassword) {
          setError('Password and Retype Password do not match.');
          return;
        }
      }
    }
    const parsedRates = taxRatesText
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n) && n >= 0 && n <= 100);
    savingRef.current = true;
    setSaving(true);
    try {
      let nextPasswordHash = '';
      let nextSalt = '';
      if (securityEnabled) {
        if (securityPassword.length > 0) {
          const hashed = await hashCompanyPassword(securityPassword);
          nextPasswordHash = hashed.hash;
          nextSalt = hashed.salt;
        } else if (hasExistingSecurity) {
          nextPasswordHash = initial?.securityPasswordHash || '';
          nextSalt = initial?.securitySalt || '';
        }
      }
      const autoInitials = (initial?.logoText || name.trim().slice(0, 2) || 'SA').toUpperCase().slice(0, 12);
      await onSave({
        name: name.trim(),
        mailingName: (mailingName || name).trim(),
        logoText: autoInitials,
        logoDataUrl: logoDataUrl || '',
        securityEnabled,
        securityId: securityEnabled ? securityId.trim() : '',
        securityPasswordHash: securityEnabled ? nextPasswordHash : '',
        securitySalt: securityEnabled ? nextSalt : '',
        address: address.trim(),
        city: city.trim(),
        state: state.trim(),
        country: resolvedCountryName,
        pinCode: pinCode.trim(),
        phone: phone.trim(),
        email: email.trim(),
        gstin: gstin.trim().toUpperCase(),
        pan: pan.trim().toUpperCase(),
        fyStart,
        fyEnd,
        booksBegin,
        currencySymbol: currencySymbol || activePreset.currencySymbol || '₹',
        decimalPlaces,
        dateFormat: dateFormat || activePreset.dateFormat || 'DD-MM-YYYY',
        voucherNumbering: initial?.voucherNumbering || 'automatic',
        gstEnabled,
        vatEnabled,
        tdsEnabled,
        inventoryEnabled: initial?.inventoryEnabled ?? true,
        payrollEnabled: initial?.payrollEnabled ?? true,
        billWiseEnabled: initial?.billWiseEnabled ?? true,
        costCenterEnabled: initial?.costCenterEnabled ?? true,
        theme: initial?.theme || 'classic-cream',
        gstRates: parsedRates.length ? parsedRates.slice(0, 15) : activePreset.defaultTaxRates,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save company.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  useEffect(() => {
    if (!isActive) return;
    const onSaveEvent = () => void submit();
    window.addEventListener('sa-save-active', onSaveEvent);
    return () => window.removeEventListener('sa-save-active', onSaveEvent);
  });

  useEffect(() => {
    if (!isActive) return;
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      } else if ((e.ctrlKey || e.metaKey) && matchesCharKey(e, 's')) {
        e.preventDefault();
        e.stopPropagation();
        void submit();
      } else {
        moveFocusNextOnEnter(e, formWrapRef.current);
      }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  });

  return (
    <div ref={formWrapRef} className="h-full overflow-y-auto bg-[var(--sa-bg)] p-4 sm:p-6">
      <div className="sa-classic-sheet">
        <div className="sa-classic-titlebar">
          <div>
            <h1 className="sa-classic-title">
              {initial ? `Company Alteration — ${initial.name}` : 'Company Creation'}
            </h1>
            <p className="sa-classic-subtitle">
              Organization details, statutory tax registrations, and fiscal calendar
            </p>
          </div>
          <span className="text-[11px] font-mono opacity-80 hidden sm:inline">
            Enter: Next Field · Ctrl+S: Accept
          </span>
        </div>

        {error && (
          <div className="mx-5 mt-4 rounded-[2px] border border-[var(--sa-danger)] bg-red-50 dark:bg-red-950/40 px-3.5 py-2 text-[12.5px] font-medium text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 lg:divide-x divide-[var(--sa-border)]">
          {/* Left Column: Organization Identity & Contact */}
          <div className="p-5 space-y-5">
            <section>
              <div className="sa-classic-group-title">Organization Identity</div>
              <div className="sa-form-row">
                <label className="sa-form-label">Company Name *</label>
                <input autoFocus className="sa-input w-full font-semibold" value={name} onChange={(e) => setName(e.target.value)} />
              </div>
              <div className="sa-form-row">
                <label className="sa-form-label">Mailing Name</label>
                <input className="sa-input w-full" value={mailingName} onChange={(e) => setMailingName(e.target.value)} />
              </div>
              <div className="sa-form-row sa-form-row-top">
                <label className="sa-form-label">Address</label>
                <textarea rows={3} className="sa-input w-full resize-y" value={address} onChange={(e) => setAddress(e.target.value)} />
              </div>
            </section>

            <section>
              <div className="sa-classic-group-title flex items-center justify-between gap-2">
                <span>Location &amp; Contact</span>
                {autoBadge && (
                  <span className="text-[10.5px] font-semibold normal-case tracking-normal text-[var(--sa-accent-text)]">
                    {autoBadge}
                  </span>
                )}
              </div>
              <div className="sa-form-row">
                <label className="sa-form-label">Country</label>
                <select
                  aria-label="Country"
                  className="sa-input w-full font-semibold cursor-pointer"
                  value={countryCode}
                  onChange={(e) => handleCountryChange(e.target.value)}
                >
                  {COUNTRY_PRESETS.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.name} ({c.currencyCode} {c.currencySymbol})
                    </option>
                  ))}
                </select>
              </div>
              {activePreset.code === 'OTHER' && (
                <div className="sa-form-row">
                  <label className="sa-form-label">Country Name</label>
                  <input
                    className="sa-input w-full"
                    placeholder="Enter country name"
                    value={customCountry}
                    onChange={(e) => setCustomCountry(e.target.value)}
                  />
                </div>
              )}
              <div className="sa-form-row">
                <label className="sa-form-label">{activePreset.stateLabel}</label>
                {activePreset.states.length > 0 ? (
                  <select className="sa-input w-full" value={state} onChange={(e) => setState(e.target.value)}>
                    {activePreset.states.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    className="sa-input w-full"
                    placeholder={`Enter ${activePreset.stateLabel.toLowerCase()}`}
                    value={state}
                    onChange={(e) => setState(e.target.value)}
                  />
                )}
              </div>
              <div className="sa-form-row">
                <label className="sa-form-label">City</label>
                <input className="sa-input w-full" value={city} onChange={(e) => setCity(e.target.value)} />
              </div>
              <div className="sa-form-row">
                <label className="sa-form-label">{activePreset.postalLabel}</label>
                <input className="sa-input w-40 font-mono" value={pinCode} onChange={(e) => setPinCode(e.target.value)} />
              </div>
              <div className="sa-form-row">
                <label className="sa-form-label">Phone</label>
                <input className="sa-input w-full font-mono" value={phone} onChange={(e) => setPhone(e.target.value)} />
              </div>
              <div className="sa-form-row">
                <label className="sa-form-label">E-Mail</label>
                <input type="email" className="sa-input w-full" value={email} onChange={(e) => setEmail(e.target.value)} />
              </div>
            </section>
          </div>

          {/* Right Column: Financial Year, Statutory & Currency */}
          <div className="p-5 space-y-5 border-t lg:border-t-0 border-[var(--sa-border)]">
            <section>
              <div className="sa-classic-group-title">Books &amp; Financial Year</div>
              <div className="sa-form-row">
                <label className="sa-form-label">FY Begins From</label>
                <input type="date" className="sa-input w-44 font-mono" value={fyStart} onChange={(e) => setFyStart(e.target.value)} />
              </div>
              <div className="sa-form-row">
                <label className="sa-form-label">FY Ends On</label>
                <input type="date" className="sa-input w-44 font-mono" value={fyEnd} onChange={(e) => setFyEnd(e.target.value)} />
              </div>
              <div className="sa-form-row">
                <label className="sa-form-label">Books Begin From</label>
                <input type="date" className="sa-input w-44 font-mono" value={booksBegin} onChange={(e) => setBooksBegin(e.target.value)} />
              </div>
            </section>

            <section>
              <div className="sa-classic-group-title">Statutory Registration</div>
              <div className="sa-form-row">
                <label className="sa-form-label">{activePreset.taxIdLabel}</label>
                <input
                  className="sa-input w-full font-mono uppercase"
                  placeholder={activePreset.taxIdPlaceholder}
                  value={gstin}
                  onChange={(e) => setGstin(e.target.value.toUpperCase())}
                />
              </div>
              <div className="sa-form-row">
                <label className="sa-form-label">{activePreset.secondaryIdLabel}</label>
                <input
                  className="sa-input w-48 font-mono uppercase"
                  placeholder={activePreset.secondaryIdPlaceholder}
                  value={pan}
                  onChange={(e) => setPan(e.target.value.toUpperCase())}
                />
              </div>
              <div className="sa-form-row sa-form-row-top pt-1">
                <label className="sa-form-label">Company Logo</label>
                <div className="space-y-1.5">
                  <div className="flex items-center gap-3">
                    <div className="w-12 h-12 rounded-[2px] border border-[var(--sa-border-strong)] bg-white flex items-center justify-center overflow-hidden shrink-0">
                      {logoDataUrl ? (
                        <img
                          src={logoDataUrl}
                          alt="Company Logo Preview"
                          className="w-full h-full object-contain"
                        />
                      ) : (
                        <Building2 className="w-5 h-5 text-slate-400" />
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        ref={logoInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={handleLogoFileChange}
                        className="hidden"
                        tabIndex={-1}
                      />
                      <button
                        type="button"
                        onClick={() => logoInputRef.current?.click()}
                        className="sa-btn !min-h-[28px]"
                      >
                        <ImagePlus className="w-3.5 h-3.5 text-[var(--sa-accent-text)]" />
                        <span>{logoDataUrl ? 'Change Logo' : 'Attach Logo'}</span>
                      </button>
                      {logoDataUrl && (
                        <button
                          type="button"
                          onClick={() => {
                            setLogoDataUrl('');
                            setLogoError('');
                          }}
                          className="sa-btn !min-h-[28px] text-[var(--sa-danger)]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Remove</span>
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="text-[11px] text-[var(--sa-muted)]">
                    PNG, JPG or WebP · Automatically resized for invoices &amp; headers
                  </div>
                  {logoError && (
                    <div className="text-[11.5px] font-medium text-[var(--sa-danger)]">{logoError}</div>
                  )}
                </div>
              </div>
            </section>

            <section>
              <div className="sa-classic-group-title flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-[var(--sa-accent-text)]" />
                  Company Security
                </span>
                <label className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold normal-case tracking-normal text-[var(--sa-text-secondary)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={securityEnabled}
                    onChange={(e) => {
                      setSecurityEnabled(e.target.checked);
                      if (!e.target.checked) {
                        setSecurityPassword('');
                        setRetypePassword('');
                      }
                    }}
                    className="w-3.5 h-3.5 accent-[#0d6e66]"
                  />
                  <span>Enable Password Lock</span>
                </label>
              </div>
              {securityEnabled ? (
                <div className="space-y-2">
                  <div className="sa-form-row">
                    <label className="sa-form-label">Security ID *</label>
                    <input
                      className="sa-input w-full max-w-[240px]"
                      autoComplete="off"
                      placeholder="e.g. admin"
                      maxLength={64}
                      value={securityId}
                      onChange={(e) => setSecurityId(e.target.value)}
                    />
                  </div>
                  <div className="sa-form-row">
                    <label className="sa-form-label">Password {hasExistingSecurity ? '' : '*'}</label>
                    <div className="relative max-w-[240px] w-full">
                      <input
                        type={showSecPass ? 'text' : 'password'}
                        autoComplete="new-password"
                        className="sa-input w-full pr-8"
                        placeholder={hasExistingSecurity ? 'Leave blank to keep current' : 'Min. 6 characters'}
                        value={securityPassword}
                        onChange={(e) => setSecurityPassword(e.target.value)}
                      />
                      <button
                        type="button"
                        tabIndex={-1}
                        onClick={() => setShowSecPass((v) => !v)}
                        aria-label={showSecPass ? 'Hide password' : 'Show password'}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--sa-muted)] hover:text-[var(--sa-text)] cursor-pointer"
                      >
                        {showSecPass ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>
                  <div className="sa-form-row">
                    <label className="sa-form-label">Retype Password {hasExistingSecurity ? '' : '*'}</label>
                    <div className="space-y-1 max-w-[240px] w-full">
                      <div className="relative">
                        <input
                          type={showSecRetype ? 'text' : 'password'}
                          autoComplete="new-password"
                          className="sa-input w-full pr-8"
                          placeholder="Re-enter password"
                          value={retypePassword}
                          onChange={(e) => setRetypePassword(e.target.value)}
                        />
                        <button
                          type="button"
                          tabIndex={-1}
                          onClick={() => setShowSecRetype((v) => !v)}
                          aria-label={showSecRetype ? 'Hide password' : 'Show password'}
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--sa-muted)] hover:text-[var(--sa-text)] cursor-pointer"
                        >
                          {showSecRetype ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                      {(securityPassword || retypePassword) && (
                        <div
                          className={`text-[11px] font-semibold ${
                            securityPassword && securityPassword === retypePassword
                              ? 'text-[var(--sa-success)]'
                              : 'text-[var(--sa-danger)]'
                          }`}
                        >
                          {securityPassword === retypePassword
                            ? 'Passwords match'
                            : 'Passwords do not match'}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="text-[11px] text-[var(--sa-muted)]">
                    Stored securely as an encrypted hash. Required before opening or editing this company.
                  </div>
                </div>
              ) : (
                <div className="text-[12px] text-[var(--sa-muted)]">
                  Optional: Enable to protect this company with a dedicated Security ID and Password.
                </div>
              )}
            </section>

            <section>
              <div className="sa-classic-group-title flex items-center justify-between gap-2">
                <span>Currency &amp; Tax Regime</span>
                <span className="text-[10.5px] font-mono normal-case tracking-normal text-[var(--sa-muted)]">
                  {activePreset.currencyCode} · {activePreset.currencyName}
                </span>
              </div>
              <div className="sa-form-row">
                <label className="sa-form-label">Currency Symbol</label>
                <div className="flex items-center gap-2">
                  <input className="sa-input w-24 font-mono font-bold" maxLength={4} value={currencySymbol} onChange={(e) => setCurrencySymbol(e.target.value)} />
                  <span className="text-[12px] text-[var(--sa-muted)]">{activePreset.currencyName}</span>
                </div>
              </div>
              <div className="sa-form-row">
                <label className="sa-form-label">Decimal Places</label>
                <select className="sa-input w-40 font-mono" value={decimalPlaces} onChange={(e) => setDecimalPlaces(Number(e.target.value))}>
                  <option value={0}>0</option>
                  <option value={2}>2 (Standard)</option>
                  <option value={3}>3</option>
                  <option value={4}>4</option>
                </select>
              </div>
              <div className="sa-form-row">
                <label className="sa-form-label">Date Format</label>
                <select className="sa-input w-40 font-mono" value={dateFormat} onChange={(e) => setDateFormat(e.target.value)}>
                  <option value="DD-MM-YYYY">DD-MM-YYYY</option>
                  <option value="MM-DD-YYYY">MM-DD-YYYY</option>
                  <option value="YYYY-MM-DD">YYYY-MM-DD</option>
                </select>
              </div>
              <div className="sa-form-row sa-form-row-top pt-1">
                <label className="sa-form-label">Tax System</label>
                <div className="space-y-1.5">
                  <div className="text-[12.5px] font-semibold text-[var(--sa-accent-text)]">
                    {activePreset.taxLabel}
                  </div>
                  <div className="text-[11.5px] text-[var(--sa-muted)] leading-snug">
                    {activePreset.taxDescription}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-0.5 text-[12.5px] text-[var(--sa-text-secondary)]">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input type="checkbox" checked={gstEnabled} onChange={(e) => setGstEnabled(e.target.checked)} className="w-3.5 h-3.5 accent-[#0d6e66]" />
                      <span>GST</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input type="checkbox" checked={vatEnabled} onChange={(e) => setVatEnabled(e.target.checked)} className="w-3.5 h-3.5 accent-[#0d6e66]" />
                      <span>VAT / Sales Tax</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input type="checkbox" checked={tdsEnabled} onChange={(e) => setTdsEnabled(e.target.checked)} className="w-3.5 h-3.5 accent-[#0d6e66]" />
                      <span>TDS / Withholding</span>
                    </label>
                  </div>
                </div>
              </div>
              <div className="sa-form-row">
                <label className="sa-form-label">Default Tax Slabs</label>
                <input
                  className="sa-input w-full max-w-[240px] font-mono"
                  value={taxRatesText}
                  onChange={(e) => setTaxRatesText(e.target.value)}
                  placeholder="0, 5, 12, 18, 28"
                />
              </div>
            </section>

            {!initial && (
              <div className="rounded-[2px] border border-[var(--sa-border)] bg-[var(--sa-accent-soft)] px-3 py-2 text-[12.5px] leading-snug text-[var(--sa-accent-text)]">
                New companies automatically initialize standard Accounting Groups, Cash ledger, duty &amp; tax accounts, Voucher Types, Units, Main Godown, and default settings for <strong>{resolvedCountryName}</strong>.
              </div>
            )}
          </div>
        </div>

        <div className="sa-classic-footer">
          <span className="text-[12px] text-[var(--sa-muted)]">
            Press <kbd className="font-mono">Ctrl+S</kbd> to save · <kbd className="font-mono">Esc</kbd> to cancel
          </span>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onCancel} className="sa-btn">Cancel</button>
            <button type="button" disabled={saving} onClick={submit} className="sa-btn-primary">
              {saving ? 'Saving...' : 'Accept / Save'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function CompanyFeaturesScreen({
  company,
  isActive = true,
  onSave,
  onBack,
}: {
  company: Company;
  isActive?: boolean;
  onSave: (updates: Partial<Company>) => Promise<void>;
  onBack: () => void;
}) {
  const [gstEnabled, setGstEnabled] = useState(company.gstEnabled ?? true);
  const [inventoryEnabled, setInventoryEnabled] = useState(company.inventoryEnabled ?? true);
  const [payrollEnabled, setPayrollEnabled] = useState(company.payrollEnabled ?? true);
  const [tdsEnabled, setTdsEnabled] = useState(company.tdsEnabled ?? true);
  const [vatEnabled, setVatEnabled] = useState(company.vatEnabled ?? false);
  const [exciseEnabled, setExciseEnabled] = useState(company.exciseEnabled ?? false);
  const [serviceTaxEnabled, setServiceTaxEnabled] = useState(company.serviceTaxEnabled ?? false);
  const [billWiseEnabled, setBillWiseEnabled] = useState(company.billWiseEnabled ?? true);
  const [costCenterEnabled, setCostCenterEnabled] = useState(company.costCenterEnabled ?? true);
  const [ratesText, setRatesText] = useState((company.gstRates || DEFAULT_GST_RATES).join(', '));
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  const handleSave = async () => {
    setSaveError('');
    setSaving(true);
    try {
      const parsedRates = ratesText
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isFinite(n) && n >= 0 && n <= 100);
      await onSave({
        gstEnabled,
        inventoryEnabled,
        payrollEnabled,
        tdsEnabled,
        vatEnabled,
        exciseEnabled,
        serviceTaxEnabled,
        billWiseEnabled,
        costCenterEnabled,
        gstRates: parsedRates.length ? parsedRates.slice(0, 15) : DEFAULT_GST_RATES,
      });
      onBack();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Failed to save feature settings.');
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    if (!isActive) return;
    const onSaveEvent = () => void handleSave();
    window.addEventListener('sa-save-active', onSaveEvent);
    return () => window.removeEventListener('sa-save-active', onSaveEvent);
  });

  useEffect(() => {
    if (!isActive) return;
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onBack();
      } else if ((e.ctrlKey || e.metaKey) && matchesCharKey(e, 's')) {
        e.preventDefault();
        e.stopPropagation();
        void handleSave();
      }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  });

  return (
    <div className="h-full overflow-y-auto bg-[var(--sa-bg)] p-4 sm:p-6">
      <div className="sa-classic-sheet sa-classic-sheet-md">
        <div className="sa-classic-titlebar">
          <div>
            <h1 className="sa-classic-title">Company Features (F11)</h1>
            <p className="sa-classic-subtitle">{company.name}</p>
          </div>
          <span className="text-[11px] font-mono opacity-80 hidden sm:inline">
            Ctrl+S: Accept
          </span>
        </div>

        {saveError && (
          <div className="mx-5 mt-4 rounded-[2px] border border-[var(--sa-danger)] bg-[#fff1f0] px-3.5 py-2 text-[12.5px] text-[var(--sa-danger)]">
            {saveError}
          </div>
        )}

        <div className="divide-y divide-[var(--sa-border)]">
          <div className="px-5 py-2 bg-[var(--sa-surface-alt)] text-[11px] font-bold uppercase tracking-wider text-[var(--sa-muted)] flex items-center justify-between">
            <span>Accounting, Inventory &amp; Statutory Feature</span>
            <span>Enable</span>
          </div>
          {[
            { label: 'Maintain Bill-wise Details', desc: 'Track invoice-by-invoice Receivables and Payables ageing', val: billWiseEnabled, set: setBillWiseEnabled },
            { label: 'Cost Centres & Categories', desc: 'Allocate expenses and revenues by department or project', val: costCenterEnabled, set: setCostCenterEnabled },
            { label: 'Inventory Management', desc: 'Track Stock Items, Godowns, Units, Batches, and Valuation', val: inventoryEnabled, set: setInventoryEnabled },
            { label: 'Goods & Services Tax (GST)', desc: 'Calculate CGST / SGST / IGST, HSN summaries, and GSTR-3B / GSTR-1', val: gstEnabled, set: setGstEnabled },
            { label: 'TDS / TCS Statutory Compliance', desc: 'Manage withholding tax sections and deduction registers', val: tdsEnabled, set: setTdsEnabled },
            { label: 'Value Added Tax (VAT / CST)', desc: 'Enable VAT & CST output/input ledger tracking and statutory summary', val: vatEnabled, set: setVatEnabled },
            { label: 'Excise Duty (Central Excise / CENVAT)', desc: 'Track Central Excise, BED/AED duty payable and CENVAT credit', val: exciseEnabled, set: setExciseEnabled },
            { label: 'Service Tax (ST / SBC / KKC)', desc: 'Track Service Tax output liability, input credit, and register', val: serviceTaxEnabled, set: setServiceTaxEnabled },
            { label: 'Payroll Management', desc: 'Process employee attendance, pay heads, and monthly payslips', val: payrollEnabled, set: setPayrollEnabled },
          ].map((row) => (
            <label key={row.label} className="flex items-center justify-between gap-4 px-5 py-2.5 cursor-pointer hover:bg-[var(--sa-surface-hover)]">
              <div className="min-w-0">
                <div className="text-[13.5px] font-semibold text-[var(--sa-text)]">{row.label}</div>
                <div className="text-[12px] text-[var(--sa-muted)]">{row.desc}</div>
              </div>
              <input
                type="checkbox"
                checked={row.val}
                onChange={(e) => row.set(e.target.checked)}
                className="w-4 h-4 accent-[#16324f] shrink-0"
              />
            </label>
          ))}
          <div className="px-5 py-3">
            <div className="sa-form-row mb-0">
              <label className="sa-form-label">GST Tax Slabs (%)</label>
              <input
                className="sa-input w-full max-w-sm font-mono"
                value={ratesText}
                onChange={(e) => setRatesText(e.target.value)}
                placeholder="0, 5, 12, 18, 28"
              />
            </div>
          </div>
        </div>

        <div className="sa-classic-footer">
          <span className="text-[12px] text-[var(--sa-muted)]">
            Comma-separated tax slab rates · Press <kbd className="font-mono">Ctrl+S</kbd> to save
          </span>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onBack} className="sa-btn">Cancel</button>
            <button type="button" disabled={saving} onClick={handleSave} className="sa-btn-primary">
              {saving ? 'Saving...' : 'Accept / Save'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function CompanyUsersScreen({
  company,
  members,
  onSaveMember,
  onDeleteMember,
  onBack,
}: {
  company: Company;
  members: CompanyMember[];
  onSaveMember: (m: Omit<CompanyMember, 'createdAt' | 'updatedAt'>, addUidToCompany: boolean) => Promise<void>;
  onDeleteMember: (uid: string) => Promise<void>;
  onBack: () => void;
}) {
  const [uid, setUid] = useState('');
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<UserRole>('accountant');
  const [canCreateVoucher, setCanCreateVoucher] = useState(true);
  const [canAlterVoucher, setCanAlterVoucher] = useState(true);
  const [canDeleteVoucher, setCanDeleteVoucher] = useState(false);
  const [canViewReports, setCanViewReports] = useState(true);
  const [msg, setMsg] = useState('');
  const [msgIsErr, setMsgIsErr] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onBack();
      }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [onBack]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUid = uid.trim();
    const cleanEmail = email.trim();
    if (!cleanUid || !cleanEmail) {
      setMsgIsErr(true);
      setMsg('User UID and Email are required.');
      return;
    }
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanUid)) {
      setMsgIsErr(true);
      setMsg('User UID must contain only letters, numbers, underscores, or hyphens.');
      return;
    }
    setBusy(true);
    setMsg('');
    setMsgIsErr(false);
    try {
      await onSaveMember(
        {
          uid: cleanUid,
          email: cleanEmail,
          displayName: (displayName || cleanEmail.split('@')[0]).trim(),
          role,
          canCreateVoucher,
          canAlterVoucher,
          canDeleteVoucher,
          canViewReports,
        },
        true
      );
      setUid('');
      setEmail('');
      setDisplayName('');
      setMsgIsErr(false);
      setMsg('User permissions saved.');
    } catch (err) {
      setMsgIsErr(true);
      setMsg(err instanceof Error ? err.message : 'Failed to save user permissions.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto bg-[var(--sa-bg)] p-4">
      <div className="w-full space-y-3.5">
        <div className="sa-card px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-lg font-bold text-[var(--sa-text)]">
              Users &amp; Role Permissions
            </h1>
            <p className="text-[13px] text-[var(--sa-muted)]">{company.name}</p>
          </div>
          <button type="button" onClick={onBack} className="sa-btn">Close</button>
        </div>

        <div className="sa-card overflow-hidden">
          <div className="sa-section-head">
            <span className="flex items-center gap-2">
              <Shield className="w-4 h-4 text-[var(--sa-accent-text)]" />
              <span>Authorized Members ({members.length})</span>
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[14px] border-collapse">
              <thead>
                <tr className="border-b-2 border-[var(--sa-border-strong)] bg-[var(--sa-surface-alt)] text-left text-[var(--sa-text-secondary)]">
                  <th className="px-3 py-2 font-bold">Name</th>
                  <th className="px-3 py-2 font-bold">Email</th>
                  <th className="px-3 py-2 font-bold">Role</th>
                  <th className="px-3 py-2 font-bold text-center">Create</th>
                  <th className="px-3 py-2 font-bold text-center">Alter</th>
                  <th className="px-3 py-2 font-bold text-center">Delete</th>
                  <th className="px-3 py-2 font-bold text-center">Reports</th>
                  <th className="px-3 py-2 font-bold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--sa-border)]">
                {members.map((m) => (
                  <tr key={m.uid} className="hover:bg-[var(--sa-surface-hover)]">
                    <td className="px-3 py-2 font-semibold text-[var(--sa-text)]">{m.displayName}</td>
                    <td className="px-3 py-2 text-[var(--sa-text-secondary)]">{m.email}</td>
                    <td className="px-3 py-2 font-semibold text-[var(--sa-accent-text)] capitalize">{m.role}</td>
                    <td className="px-3 py-2 text-center">{m.canCreateVoucher ? 'Yes' : 'No'}</td>
                    <td className="px-3 py-2 text-center">{m.canAlterVoucher ? 'Yes' : 'No'}</td>
                    <td className="px-3 py-2 text-center">{m.canDeleteVoucher ? 'Yes' : 'No'}</td>
                    <td className="px-3 py-2 text-center">{m.canViewReports ? 'Yes' : 'No'}</td>
                    <td className="px-3 py-2 text-right">
                      {m.uid === company.ownerId ? (
                        <span className="text-[12.5px] text-[var(--sa-muted)]">Owner</span>
                      ) : (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            setBusy(true);
                            setMsg('');
                            setMsgIsErr(false);
                            try {
                              await onDeleteMember(m.uid);
                              setMsg(`Removed ${m.displayName || m.email}.`);
                            } catch (err) {
                              setMsgIsErr(true);
                              setMsg(err instanceof Error ? err.message : 'Failed to remove member.');
                            } finally {
                              setBusy(false);
                            }
                          }}
                          className="sa-btn text-[var(--sa-danger)]"
                        >
                          Remove
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <form onSubmit={handleAdd} className="sa-classic-sheet max-w-full overflow-hidden">
          <div className="px-4 py-2 border-b border-[var(--sa-border)] bg-[var(--sa-surface-alt)] font-display text-[13px] font-bold uppercase tracking-wide text-[var(--sa-text)]">
            Assign or Update Member Access
          </div>
          <div className="p-5 space-y-4">
            {msg && (
              <div className={`text-[13px] font-medium ${msgIsErr ? 'text-[var(--sa-danger)]' : 'text-[var(--sa-accent-text)]'}`}>
                {msg}
              </div>
            )}
            <div className="grid grid-cols-1 lg:grid-cols-2 lg:gap-x-8">
              <div>
                <div className="sa-form-row">
                  <label className="sa-form-label">User UID *</label>
                  <input className="sa-input w-full font-mono" value={uid} onChange={(e) => setUid(e.target.value)} />
                </div>
                <div className="sa-form-row">
                  <label className="sa-form-label">Display Name</label>
                  <input className="sa-input w-full" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
                </div>
              </div>
              <div>
                <div className="sa-form-row">
                  <label className="sa-form-label">Email *</label>
                  <input type="email" className="sa-input w-full" value={email} onChange={(e) => setEmail(e.target.value)} />
                </div>
                <div className="sa-form-row">
                  <label className="sa-form-label">Role</label>
                  <select
                    className="sa-input w-48"
                    value={role}
                    onChange={(e) => {
                      const r = e.target.value as UserRole;
                      setRole(r);
                      if (r === 'admin') {
                        setCanCreateVoucher(true); setCanAlterVoucher(true); setCanDeleteVoucher(true); setCanViewReports(true);
                      } else if (r === 'accountant') {
                        setCanCreateVoucher(true); setCanAlterVoucher(true); setCanDeleteVoucher(false); setCanViewReports(true);
                      } else {
                        setCanCreateVoucher(true); setCanAlterVoucher(false); setCanDeleteVoucher(false); setCanViewReports(false);
                      }
                    }}
                  >
                    <option value="admin">Admin</option>
                    <option value="accountant">Accountant</option>
                    <option value="staff">Staff</option>
                  </select>
                </div>
              </div>
            </div>
            <div className="pt-2 border-t border-[var(--sa-border)] flex flex-wrap gap-5 text-[13px] text-[var(--sa-text-secondary)]">
              <label className="flex items-center gap-2 cursor-pointer"><input type="checkbox" checked={canCreateVoucher} onChange={(e) => setCanCreateVoucher(e.target.checked)} className="w-4 h-4 accent-[#16324f]" /> Can Create Vouchers</label>
              <label className="flex items-center gap-2 cursor-pointer"><input type="checkbox" checked={canAlterVoucher} onChange={(e) => setCanAlterVoucher(e.target.checked)} className="w-4 h-4 accent-[#16324f]" /> Can Alter Vouchers</label>
              <label className="flex items-center gap-2 cursor-pointer"><input type="checkbox" checked={canDeleteVoucher} onChange={(e) => setCanDeleteVoucher(e.target.checked)} className="w-4 h-4 accent-[#16324f]" /> Can Delete Records</label>
              <label className="flex items-center gap-2 cursor-pointer"><input type="checkbox" checked={canViewReports} onChange={(e) => setCanViewReports(e.target.checked)} className="w-4 h-4 accent-[#16324f]" /> Can View Reports</label>
            </div>
          </div>
          <div className="sa-classic-footer">
            <span className="text-[12px] text-[var(--sa-muted)]">Role defaults automatically update permission checkboxes</span>
            <button type="submit" className="sa-btn-primary">Save Member Role</button>
          </div>
        </form>
      </div>
    </div>
  );
}
