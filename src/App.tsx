import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import {
  Search,
  ChevronDown,
  ChevronRight,
  ArrowLeft,
  Home,
  HelpCircle,
  Sun,
  Moon,
  Calendar,
  LogIn,
  LogOut,
  X,
  LayoutDashboard,
  Maximize2,
  Minimize2,
  Menu,
} from 'lucide-react';
import { auth, testConnection } from './firebase';
import {
  createCompanyWithDefaults,
  deleteCompanyMember,
  deleteCompanyRecord,
  deleteRecord,
  ensureUserProfile,
  fetchUserCompanies,
  loadCompanyDataset,
  restoreCompanyBackup,
  saveCompanyMember,
  saveRecord,
  saveVoucherAtomic,
  seedCompanyDefaults,
  updateCompanyRecord,
} from './services/firestoreService';
import {
  createLicensedCompany,
  deleteLicensedCompany,
  deleteLicensedMaster,
  fetchLicensedCompanies,
  loadLicensedDataset,
  restoreLicensedBackup,
  saveLicensedMaster,
  saveLicensedVoucher,
  updateLicensedCompany,
  type LicensedUserProfile,
} from './services/licenseService';
import type {
  Company,
  CompanyDataset,
  PayrollRecord,
  ScreenId,
  Voucher,
  VoucherKind,
} from './types/accounting';
import type { NavOptions, VoucherInspectorContext, WorkspaceTab } from './types/workspace';
import { currentFinancialYear, formatDateDisplay, makeSafeId, todayIso } from './utils/money';
import {
  createFreeCompany,
  deleteFreeCompany,
  deleteFreeMaster,
  getFreeDataset,
  loadFreeWorkspace,
  saveFreeMaster,
  saveFreeVoucher,
  updateFreeCompany,
} from './utils/freeWorkspace';
import { focusSearchField, matchesCharKey } from './utils/keyboard';
import { registerPrintPreviewHandler } from './utils/exportUtils';
import {
  loadShortcuts,
  matchesShortcut,
  resetShortcuts,
  saveShortcuts,
  type ShortcutMap,
} from './utils/shortcuts';
import { ErrorBoundary } from './components/ErrorBoundary';
import { BrandMark, SplashScreen } from './components/BrandMark';
import { trackRecentReport } from './components/DesktopControls';
import { LoginScreen } from './components/LoginScreen';
import { SuperAdminPanel } from './components/SuperAdminPanel';
import { DashboardScreen } from './components/DashboardScreen';
import { ClassicControlMenu } from './components/ClassicControlMenu';
import {
  CompanyFeaturesScreen,
  CompanyFormScreen,
  CompanyListScreen,
  CompanyUsersScreen,
} from './components/CompanyScreens';
import { MastersManager, type MasterTab } from './components/MastersManager';
import { VoucherEntryScreen } from './components/VoucherEntryScreen';
import { DayBookScreen } from './components/DayBookScreen';
import { FinancialReports } from './components/FinancialReports';
import {
  AuditLogScreen,
  BackupRestoreScreen,
  BankReconciliationScreen,
  ImportExportScreen,
  PayrollEntryScreen,
} from './components/OperationalModules';
import {
  ChangeDateModal,
  ChangePeriodModal,
  HelpShortcutModal,
  OtherVouchersModal,
  SmartConfirmDialog,
} from './components/SmartDialogs';
import { CommandPalette } from './components/CommandPalette';
import { ContextInspector } from './components/ContextInspector';
import { SettingsWorkspace } from './components/SettingsWorkspace';
import { ReportPrintPreviewModal } from './components/ReportPrintPreviewModal';

const EMPTY_DATASET: CompanyDataset = {
  groups: [],
  ledgers: [],
  voucherTypes: [],
  vouchers: [],
  stockGroups: [],
  stockCategories: [],
  units: [],
  godowns: [],
  stockItems: [],
  costCategories: [],
  costCentres: [],
  currencies: [],
  priceLists: [],
  employees: [],
  payHeads: [],
  payrollCategories: [],
  attendanceTypes: [],
  payrollRecords: [],
  tdsSections: [],
  bankReconciliations: [],
  budgets: [],
  auditLogs: [],
  backups: [],
  members: [],
};


type TopMenuKey =
  | 'company'
  | 'masters'
  | 'transactions'
  | 'inventory'
  | 'banking'
  | 'taxation'
  | 'reports'
  | 'tools'
  | 'help';

interface TopMenuItemDef {
  id: string;
  label: string;
  hotkey?: string;
  shortcut?: string;
  dividerBefore?: boolean;
  action: () => void;
}

interface TopMenuDef {
  key: TopMenuKey;
  label: string;
  hotkey: string;
  items: TopMenuItemDef[];
}

function renderMnemonicLabel(label: string, hotkey?: string) {
  if (!hotkey) return label;
  const idx = label.toLowerCase().indexOf(hotkey.toLowerCase());
  if (idx === -1) return label;
  return (
    <>
      {label.slice(0, idx)}
      <span className="underline decoration-2 underline-offset-2 decoration-[var(--sa-accent)]">
        {label.slice(idx, idx + 1)}
      </span>
      {label.slice(idx + 1)}
    </>
  );
}

function computeTabTitle(screen: ScreenId, opts?: NavOptions): string {
  if (screen === 'dashboard' || screen === 'gateway') return 'Dashboard';
  if (screen === 'voucher_entry') {
    if (opts?.voucher) return `${opts.voucher.voucherType} #${opts.voucher.voucherNo}`;
    return `New ${opts?.voucherType || 'Voucher'}`;
  }
  if (screen === 'masters_create' || screen === 'masters_alter' || screen === 'chart_of_accounts') {
    if (screen === 'chart_of_accounts') return 'Chart of Accounts';
    const mMap: Record<string, string> = {
      ledgers: 'Ledgers',
      groups: 'Account Groups',
      stockItems: 'Stock Items',
      stockGroups: 'Stock Groups',
      units: 'Units',
      godowns: 'Godowns',
      costCentres: 'Cost Centres',
      employees: 'Employees',
      voucherTypes: 'Voucher Types',
      tdsSections: 'Tax Masters',
      budgets: 'Budgets',
      payHeads: 'Pay Heads',
    };
    return mMap[opts?.masterTab || 'ledgers'] || 'Masters';
  }
  if (screen === 'report_register' && opts?.registerType) return `${opts.registerType} Register`;
  if (screen === 'report_cash_bank') return opts?.reportTab === 'bank' ? 'Bank Book' : 'Cash Book';
  if (screen === 'report_outstanding') {
    return opts?.reportTab === 'payables' ? 'Payables' : 'Receivables';
  }
  const map: Partial<Record<ScreenId, string>> = {
    companies: 'Companies',
    company_form: 'Company Details',
    company_features: 'Feature Controls',
    company_config: 'Configuration',
    company_users: 'Users & Roles',
    day_book: 'Day Book',
    reports_hub: 'Reports Hub',
    report_balance_sheet: 'Balance Sheet',
    report_pnl: 'Profit & Loss',
    report_trial_balance: 'Trial Balance',
    report_group_summary: 'Group Summary',
    report_ledger: 'Ledger Statement',
    report_stock_summary: 'Stock Summary',
    report_stock_ledger: 'Stock Ledger',
    report_ageing: 'Ageing Analysis',
    report_cash_flow: 'Cash Flow',
    report_funds_flow: 'Funds Flow',
    report_ratio: 'Ratio Analysis',
    report_cost_centre: 'Cost Centres Report',
    report_budget: 'Budget Variance',
    report_gst: 'GST Reports',
    report_tds: 'TDS / TCS Summary',
    report_vat: 'VAT Reports',
    report_excise: 'Excise Duty',
    report_service_tax: 'Service Tax',
    report_payroll: 'Salary Register',
    bank_reconciliation: 'Bank Reconciliation',
    payroll_entry: 'Payroll Run',
    import_export: 'Import / Export',
    backup_restore: 'Backup & Restore',
    audit_logs: 'Audit Trail',
    settings: 'Settings',
  };
  return map[screen] || 'Workspace';
}

function getTopMenuForScreen(screen: ScreenId, opts?: NavOptions): TopMenuKey | 'home' {
  if (screen === 'dashboard' || screen === 'gateway') return 'home';
  if (
    screen === 'companies' ||
    screen === 'company_form' ||
    screen === 'company_features' ||
    screen === 'company_config' ||
    screen === 'company_users'
  ) {
    return 'company';
  }
  if (screen === 'bank_reconciliation' || screen === 'report_cash_bank') return 'banking';
  if (
    screen === 'report_gst' ||
    screen === 'report_tds' ||
    screen === 'report_vat' ||
    screen === 'report_excise' ||
    screen === 'report_service_tax'
  ) {
    return 'taxation';
  }
  if (screen === 'report_stock_summary' || screen === 'report_stock_ledger') return 'inventory';
  if (
    screen === 'voucher_entry' &&
    (opts?.voucherType === 'Stock Journal' ||
      opts?.voucherType === 'Physical Stock' ||
      opts?.voucherType === 'Delivery Note' ||
      opts?.voucherType === 'Receipt Note' ||
      opts?.voucherType === 'Material In' ||
      opts?.voucherType === 'Material Out' ||
      opts?.voucherType === 'Sales Order' ||
      opts?.voucherType === 'Purchase Order')
  ) {
    return 'inventory';
  }
  if (screen === 'voucher_entry' || screen === 'day_book') return 'transactions';
  if (screen === 'masters_create' || screen === 'masters_alter' || screen === 'chart_of_accounts') {
    const mt = opts?.masterTab;
    if (
      mt === 'stockItems' ||
      mt === 'stockGroups' ||
      mt === 'units' ||
      mt === 'godowns' ||
      mt === 'stockCategories' ||
      mt === 'priceLists'
    ) {
      return 'inventory';
    }
    return 'masters';
  }
  if (
    screen === 'payroll_entry' ||
    screen === 'import_export' ||
    screen === 'backup_restore' ||
    screen === 'audit_logs' ||
    screen === 'settings'
  ) {
    return 'tools';
  }
  return 'reports';
}

function AccountingApp() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [licenseSession, setLicenseSession] = useState<{
    token: string;
    user: LicensedUserProfile;
  } | null>(null);
  const [showSuperAdmin, setShowSuperAdmin] = useState<boolean>(false);
  const [superAdminLaunch, setSuperAdminLaunch] = useState<{
    token?: string;
    notice?: string;
  }>({});
  const [freeWorkspaceMode, setFreeWorkspaceMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('sa_free_workspace_active') === '1';
    } catch {
      return false;
    }
  });
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const hasAuthenticatedUser = Boolean(licenseSession || user);
  const isFreeWorkspace = !hasAuthenticatedUser && freeWorkspaceMode;
  const isDateRestricted =
    isFreeWorkspace || Boolean(licenseSession && !licenseSession.user.allowCustomDates);

  const [companies, setCompanies] = useState<Company[]>([]);
  const [activeCompany, setActiveCompany] = useState<Company | null>(null);
  const [dataset, setDataset] = useState<CompanyDataset>(EMPTY_DATASET);
  const [loadingData, setLoadingData] = useState(false);

  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      return localStorage.getItem('sa_theme') === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });
  const [shortcuts, setShortcuts] = useState<ShortcutMap>(() => loadShortcuts());

  // Default closed so there is NO permanent right-side panel
  const [inspectorOpen, setInspectorOpen] = useState(false);

  const [tabs, setTabs] = useState<WorkspaceTab[]>([
    { id: 'tab_overview', screen: 'dashboard', title: 'Dashboard' },
  ]);
  const [activeTabId, setActiveTabId] = useState<string>('tab_overview');
  const [voucherInspectorMap, setVoucherInspectorMap] = useState<
    Record<string, VoucherInspectorContext>
  >({});

  const fyDefault = currentFinancialYear();
  const [liveTodayDate, setLiveTodayDate] = useState(() => todayIso());
  const [currentDate, setCurrentDate] = useState(todayIso());
  const [periodFrom, setPeriodFrom] = useState(fyDefault.fyStart);
  const [periodTo, setPeriodTo] = useState(fyDefault.fyEnd);

  const [openMenu, setOpenMenu] = useState<TopMenuKey | null>(null);
  const [menuItemIdx, setMenuItemIdx] = useState(0);
  const [showDateModal, setShowDateModal] = useState(false);
  const [showPeriodModal, setShowPeriodModal] = useState(false);
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [showControlMenu, setShowControlMenu] = useState(false);
  const [showHelpModal, setShowHelpModal] = useState(false);
  const [showOtherVouchersModal, setShowOtherVouchersModal] = useState(false);
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [showSignOutConfirm, setShowSignOutConfirm] = useState(false);
  const [pendingCloseTabId, setPendingCloseTabId] = useState<string | null>(null);
  const [showAboutModal, setShowAboutModal] = useState(false);
  const [showReportPrintPreview, setShowReportPrintPreview] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [toast, setToast] = useState('');

  const menuBarRef = useRef<HTMLDivElement>(null);
  const menuItemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const topMenusRef = useRef<TopMenuDef[]>([]);
  const userMenuRef = useRef<HTMLDivElement>(null);
  const activePrintRootRef = useRef<HTMLDivElement>(null);
  const autoFsAttemptedRef = useRef(false);
  const companySavingLockRef = useRef(false);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(''), 3000);
  }, []);

  const openDateModalRestricted = useCallback(() => {
    if (isDateRestricted) {
      showToast(
        isFreeWorkspace
          ? 'Date change is restricted in Free Workspace. Activate a license to unlock custom dates.'
          : 'Custom date changes are restricted for this license.'
      );
      return;
    }
    setShowDateModal(true);
  }, [isDateRestricted, isFreeWorkspace, showToast]);

  const openPeriodModalRestricted = useCallback(() => {
    if (isDateRestricted) {
      showToast(
        isFreeWorkspace
          ? 'Date & period change is restricted in Free Workspace. Activate a license to unlock.'
          : 'Period changes are restricted for this license.'
      );
      return;
    }
    setShowPeriodModal(true);
  }, [isDateRestricted, isFreeWorkspace, showToast]);

  useEffect(() => {
    const syncToday = () => {
      const next = todayIso();
      setLiveTodayDate((prev) => (prev === next ? prev : next));
      if (isDateRestricted) {
        setCurrentDate((prev) => (prev === next ? prev : next));
      }
    };
    syncToday();
    const timer = window.setInterval(syncToday, 30000);
    window.addEventListener('focus', syncToday);
    document.addEventListener('visibilitychange', syncToday);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', syncToday);
      document.removeEventListener('visibilitychange', syncToday);
    };
  }, [isDateRestricted]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      localStorage.setItem('sa_theme', theme);
    } catch {
      // ignore
    }
  }, [theme]);

  useEffect(() => {
    const syncFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', syncFs);
    return () => document.removeEventListener('fullscreenchange', syncFs);
  }, []);

  useEffect(() => {
    if (!authReady || (!hasAuthenticatedUser && !freeWorkspaceMode) || autoFsAttemptedRef.current) return;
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
          // Browsers or embedded preview frames may block automatic fullscreen.
        });
      }
    };

    window.addEventListener('pointerdown', tryEnterFullscreen, true);
    window.addEventListener('keydown', tryEnterFullscreen, true);
    return cleanup;
  }, [authReady, freeWorkspaceMode, hasAuthenticatedUser]);

  const toggleFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement) {
        if (document.documentElement.requestFullscreen) {
          await document.documentElement.requestFullscreen();
        } else {
          showToast('Full screen is blocked in this view. Use your browser menu or open the app in a new tab.');
        }
      } else if (document.exitFullscreen) {
        await document.exitFullscreen();
      }
    } catch {
      showToast('Full screen is blocked inside the preview frame. Use your browser menu or open in a new tab.');
    }
  }, [showToast]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (menuBarRef.current && !menuBarRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setShowUserMenu(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  useEffect(() => {
    void testConnection();
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    const unsub = onAuthStateChanged(auth, async (u) => {
      setUser(u);
      setAuthReady(true);
      if (licenseSession) return;
      if (u) {
        try {
          localStorage.removeItem('sa_free_workspace_active');
        } catch {
          // ignore
        }
        setFreeWorkspaceMode(false);
        await ensureUserProfile();
        const list = await fetchUserCompanies();
        setCompanies(list);
        if (list.length > 0) {
          const lastId = localStorage.getItem('ca_last_company_id');
          const picked = list.find((c) => c.id === lastId) || list[0];
          setActiveCompany(picked);
          setPeriodFrom(picked.fyStart);
          setPeriodTo(picked.fyEnd);
        } else {
          setTabs([{ id: 'tab_company_setup', screen: 'company_form', title: 'Create Company' }]);
          setActiveTabId('tab_company_setup');
        }
      } else {
        let wantsFree = false;
        try {
          wantsFree = localStorage.getItem('sa_free_workspace_active') === '1';
        } catch {
          wantsFree = false;
        }
        if (wantsFree) {
          const store = loadFreeWorkspace();
          setFreeWorkspaceMode(true);
          setCompanies(store.companies);
          const lastId = localStorage.getItem('ca_last_company_id');
          const picked = store.companies.find((c) => c.id === lastId) || store.companies[0] || null;
          setActiveCompany(picked);
          if (picked) {
            setPeriodFrom(picked.fyStart);
            setPeriodTo(picked.fyEnd);
            setDataset(getFreeDataset(store, picked.id));
          } else {
            setDataset(EMPTY_DATASET);
          }
          setCurrentDate(todayIso());
          setTabs([{ id: 'tab_overview', screen: 'dashboard', title: 'Dashboard' }]);
          setActiveTabId('tab_overview');
        } else {
          setCompanies([]);
          setActiveCompany(null);
          setDataset(EMPTY_DATASET);
          setTabs([{ id: 'tab_overview', screen: 'dashboard', title: 'Dashboard' }]);
          setActiveTabId('tab_overview');
        }
      }
    });

    return () => {
      unsub();
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [licenseSession]);

  const refreshDataset = useCallback(
    async (companyId: string, companyMeta?: Company) => {
      if (licenseSession) {
        setLoadingData(true);
        try {
          const ds = await loadLicensedDataset(licenseSession.token, companyId);
          setDataset(ds);
        } finally {
          setLoadingData(false);
        }
        return;
      }
      if (!auth.currentUser && freeWorkspaceMode) {
        const store = loadFreeWorkspace();
        setDataset(getFreeDataset(store, companyId));
        return;
      }
      setLoadingData(true);
      try {
        let ds = await loadCompanyDataset(companyId);
        if (companyMeta && ds.groups.length === 0) {
          await seedCompanyDefaults(companyId, {
            name: companyMeta.name,
            address: companyMeta.address,
            currencySymbol: companyMeta.currencySymbol,
          });
          ds = await loadCompanyDataset(companyId);
        }
        setDataset(ds);
      } finally {
        setLoadingData(false);
      }
    },
    [freeWorkspaceMode, licenseSession]
  );

  const handleLicenseLogin = useCallback(
    async (session: { token: string; user: LicensedUserProfile }) => {
      try {
        localStorage.removeItem('sa_free_workspace_active');
      } catch {
        // ignore
      }
      setFreeWorkspaceMode(false);
      setShowSuperAdmin(false);
      setLicenseSession(session);
      setLoadingData(true);
      try {
        const list = await fetchLicensedCompanies(session.token);
        setCompanies(list);
        if (list.length > 0) {
          const lastId = localStorage.getItem('ca_last_company_id');
          const picked = list.find((c) => c.id === lastId) || list[0];
          setActiveCompany(picked);
          setPeriodFrom(picked.fyStart);
          setPeriodTo(picked.fyEnd);
          setCurrentDate(todayIso());
          const ds = await loadLicensedDataset(session.token, picked.id);
          setDataset(ds);
          setTabs([{ id: 'tab_overview', screen: 'dashboard', title: 'Dashboard' }]);
          setActiveTabId('tab_overview');
        } else {
          setActiveCompany(null);
          setDataset(EMPTY_DATASET);
          setCurrentDate(todayIso());
          setTabs([{ id: 'tab_company_setup', screen: 'company_form', title: 'Create Company' }]);
          setActiveTabId('tab_company_setup');
        }
        showToast(`Welcome, ${session.user.customerName}! License active (${session.user.planName}).`);
      } finally {
        setLoadingData(false);
      }
    },
    [showToast]
  );

  const enterFreeWorkspace = useCallback(() => {
    try {
      localStorage.setItem('sa_free_workspace_active', '1');
    } catch {
      // ignore
    }
    const store = loadFreeWorkspace();
    const picked = store.companies[0] || null;
    setFreeWorkspaceMode(true);
    setCompanies(store.companies);
    setActiveCompany(picked);
    setCurrentDate(todayIso());
    if (picked) {
      setPeriodFrom(picked.fyStart);
      setPeriodTo(picked.fyEnd);
      setDataset(getFreeDataset(store, picked.id));
    } else {
      setDataset(EMPTY_DATASET);
    }
    setTabs([{ id: 'tab_overview', screen: 'dashboard', title: 'Dashboard' }]);
    setActiveTabId('tab_overview');
    showToast('Free Workspace opened. Voucher date is locked to today.');
  }, [showToast]);

  const exitFreeWorkspace = useCallback(() => {
    try {
      localStorage.removeItem('sa_free_workspace_active');
    } catch {
      // ignore
    }
    setFreeWorkspaceMode(false);
    setLicenseSession(null);
    setCompanies([]);
    setActiveCompany(null);
    setDataset(EMPTY_DATASET);
    setTabs([{ id: 'tab_overview', screen: 'dashboard', title: 'Dashboard' }]);
    setActiveTabId('tab_overview');
  }, []);

  useEffect(() => {
    if (activeCompany) {
      localStorage.setItem('ca_last_company_id', activeCompany.id);
      void refreshDataset(activeCompany.id, activeCompany);
    }
  }, [activeCompany, refreshDataset]);

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) || tabs[0] || null,
    [tabs, activeTabId]
  );

  const updateTab = useCallback((tabId: string, patch: Partial<WorkspaceTab>) => {
    setTabs((prev) => {
      const idx = prev.findIndex((t) => t.id === tabId);
      if (idx === -1) return prev;
      const cur = prev[idx];
      const unchanged = (Object.keys(patch) as (keyof WorkspaceTab)[]).every(
        (k) => cur[k] === patch[k]
      );
      if (unchanged) return prev;
      return prev.map((t) => (t.id === tabId ? { ...t, ...patch } : t));
    });
  }, []);

  const handleInspectorChange = useCallback((ctx: VoucherInspectorContext) => {
    setVoucherInspectorMap((prev) => {
      const cur = prev[ctx.tabId];
      if (
        cur &&
        cur.tabId === ctx.tabId &&
        cur.voucherType === ctx.voucherType &&
        cur.mode === ctx.mode &&
        cur.partyLedgerId === ctx.partyLedgerId &&
        cur.selectedStockItemId === ctx.selectedStockItemId &&
        cur.lineCount === ctx.lineCount &&
        cur.debitTotalPaise === ctx.debitTotalPaise &&
        cur.creditTotalPaise === ctx.creditTotalPaise &&
        cur.taxableTotalPaise === ctx.taxableTotalPaise &&
        cur.taxTotalPaise === ctx.taxTotalPaise &&
        cur.netTotalPaise === ctx.netTotalPaise &&
        cur.isBalanced === ctx.isBalanced
      ) {
        return prev;
      }
      return { ...prev, [ctx.tabId]: ctx };
    });
  }, []);

  const forceCloseTab = useCallback(
    (tabId: string) => {
      setTabs((prev) => {
        if (prev.length <= 1) {
          const fallback: WorkspaceTab = activeCompany
            ? { id: 'tab_overview', screen: 'dashboard', title: 'Dashboard' }
            : { id: 'tab_companies', screen: 'companies', title: 'Companies' };
          setActiveTabId(fallback.id);
          return [fallback];
        }
        const idx = prev.findIndex((t) => t.id === tabId);
        const filtered = prev.filter((t) => t.id !== tabId);
        if (tabId === activeTabId) {
          const next = filtered[Math.max(0, idx - 1)] || filtered[0];
          setActiveTabId(next.id);
        }
        return filtered;
      });
    },
    [activeCompany, activeTabId]
  );

  const closeTab = useCallback(
    (tabId: string) => {
      const target = tabs.find((t) => t.id === tabId);
      if (target?.dirty) {
        setPendingCloseTabId(tabId);
        return;
      }
      forceCloseTab(tabId);
    },
    [forceCloseTab, tabs]
  );

  const navigate = useCallback(
    (rawNext: ScreenId, opts?: NavOptions) => {
      const next: ScreenId = rawNext === 'gateway' ? 'dashboard' : rawNext;

      if (
        !activeCompany &&
        next !== 'companies' &&
        next !== 'company_form' &&
        next !== 'settings'
      ) {
        showToast('Please create or select a company first.');
        setTabs((prev) => {
          const existing = prev.find((t) => t.screen === 'company_form');
          if (existing) {
            setActiveTabId(existing.id);
            return prev;
          }
          const newTab: WorkspaceTab = {
            id: makeSafeId('tab'),
            screen: 'company_form',
            title: 'Create Company',
            companyEditId: null,
          };
          setActiveTabId(newTab.id);
          return [...prev, newTab];
        });
        return;
      }

      setOpenMenu(null);

      if (next === 'day_book' || (next.startsWith('report_') && next !== 'report_register') || next === 'report_register') {
        trackRecentReport(next, computeTabTitle(next, opts));
      }

      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }

      const resolvedEditId =
        opts?.companyEditId !== undefined
          ? opts.companyEditId
          : next === 'company_form'
          ? activeCompany?.id || null
          : undefined;

      setTabs((prev) => {
        if (!opts?.forceNewTab) {
          const match = prev.find((t) => {
            if (t.screen !== next) return false;
            if (next === 'voucher_entry') {
              if (opts?.voucher?.id) return t.voucher?.id === opts.voucher.id;
              return !t.voucher && t.voucherType === (opts?.voucherType || 'Payment');
            }
            if (next === 'report_register') return t.registerType === opts?.registerType;
            if (next === 'report_outstanding' || next === 'report_cash_bank') {
              return t.reportTab === opts?.reportTab;
            }
            if (next === 'masters_create' || next === 'masters_alter') {
              return t.masterTab === (opts?.masterTab || 'ledgers') && !opts?.masterAutoNew;
            }
            if (next === 'company_form') {
              return (t.companyEditId ?? null) === (resolvedEditId ?? null);
            }
            return true;
          });

          if (match) {
            if (next === 'report_ledger' && opts?.ledgerId) {
              setActiveTabId(match.id);
              return prev.map((t) =>
                t.id === match.id ? { ...t, ledgerId: opts.ledgerId } : t
              );
            }
            setActiveTabId(match.id);
            return prev;
          }
        }

        const newTab: WorkspaceTab = {
          id: makeSafeId('tab'),
          screen: next,
          title: computeTabTitle(next, opts),
          voucherType: opts?.voucherType || opts?.voucher?.voucherType || 'Payment',
          voucher: opts?.voucher ?? null,
          reportTab: opts?.reportTab,
          registerType: opts?.registerType,
          ledgerId: opts?.ledgerId,
          masterTab: opts?.masterTab || 'ledgers',
          masterAutoNew: opts?.masterAutoNew,
          companyEditId: resolvedEditId,
          dirty: false,
        };
        setActiveTabId(newTab.id);
        return [...prev.slice(-11), newTab];
      });
    },
    [activeCompany, showToast]
  );

  const openOrSwitchVoucher = useCallback(
    (vt: VoucherKind) => {
      if (activeTab?.screen === 'voucher_entry' && !activeTab.voucher && !activeTab.dirty) {
        updateTab(activeTab.id, { voucherType: vt, voucher: null, title: `New ${vt}` });
        showToast(`Switched transaction type to ${vt}.`);
      } else {
        navigate('voucher_entry', { voucherType: vt, voucher: null, forceNewTab: true });
      }
    },
    [activeTab, navigate, showToast, updateTab]
  );

  const triggerToolbarNew = useCallback(() => {
    if (!activeTab) return;
    if (
      activeTab.screen === 'masters_create' ||
      activeTab.screen === 'masters_alter' ||
      activeTab.screen === 'chart_of_accounts'
    ) {
      window.dispatchEvent(new CustomEvent('sa-new-active'));
    } else if (activeTab.screen === 'companies') {
      navigate('company_form', { companyEditId: null, forceNewTab: true });
    } else if (activeTab.screen === 'report_register' && activeTab.registerType) {
      navigate('voucher_entry', { voucherType: activeTab.registerType, voucher: null, forceNewTab: true });
    } else if (activeTab.screen === 'voucher_entry') {
      navigate('voucher_entry', { voucherType: activeTab.voucherType || 'Sales', voucher: null, forceNewTab: true });
    } else {
      navigate('voucher_entry', { voucherType: 'Sales', voucher: null, forceNewTab: true });
    }
  }, [activeTab, navigate]);

  const triggerToolbarPrint = useCallback(() => {
    if (activeTab?.screen === 'voucher_entry') {
      window.dispatchEvent(new CustomEvent('ca-print-voucher'));
    } else {
      setShowReportPrintPreview(true);
    }
  }, [activeTab?.screen]);

  useEffect(() => {
    return registerPrintPreviewHandler(() => {
      if (activeTab?.screen === 'voucher_entry') {
        window.dispatchEvent(new CustomEvent('ca-print-voucher'));
      } else {
        setShowReportPrintPreview(true);
      }
    });
  }, [activeTab?.screen]);

  const triggerToolbarExport = useCallback(() => {
    window.dispatchEvent(new CustomEvent('sa-export-request'));
    window.dispatchEvent(new CustomEvent('ca-export-request'));
  }, []);

  // Global Smart Classic Shortcut System
  useEffect(() => {
    if (!hasAuthenticatedUser && !freeWorkspaceMode) return;
    const h = (e: KeyboardEvent) => {
      if (
        showCommandPalette ||
        showControlMenu ||
        showHelpModal ||
        showOtherVouchersModal ||
        showDateModal ||
        showPeriodModal ||
        showSignOutConfirm ||
        pendingCloseTabId ||
        showAboutModal ||
        showReportPrintPreview
      ) {
        return;
      }

      // Unified single Control Menu drawer (Alt+Q) works from any screen
      if (e.altKey && !e.ctrlKey && !e.metaKey && matchesCharKey(e, 'q')) {
        e.preventDefault();
        e.stopPropagation();
        setOpenMenu(null);
        setShowControlMenu(true);
        return;
      }

      // Full keyboard control for open Top Menu dropdowns (Arrows, Home/End, Enter, Space, single-letter hotkeys, Alt+Menu jump)
      const menusList = topMenusRef.current;
      const inVoucherScreen = activeTab?.screen === 'voucher_entry';
      if (openMenu) {
        const curMenuIdx = menusList.findIndex((m) => m.key === openMenu);
        const curMenu = menusList[curMenuIdx];
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          setOpenMenu(null);
          return;
        }
        if (e.key === 'ArrowDown' && curMenu?.items.length) {
          e.preventDefault();
          e.stopPropagation();
          setMenuItemIdx((i) => (i + 1) % curMenu.items.length);
          return;
        }
        if (e.key === 'ArrowUp' && curMenu?.items.length) {
          e.preventDefault();
          e.stopPropagation();
          setMenuItemIdx((i) => (i - 1 + curMenu.items.length) % curMenu.items.length);
          return;
        }
        if (e.key === 'Home' && curMenu?.items.length) {
          e.preventDefault();
          e.stopPropagation();
          setMenuItemIdx(0);
          return;
        }
        if (e.key === 'End' && curMenu?.items.length) {
          e.preventDefault();
          e.stopPropagation();
          setMenuItemIdx(curMenu.items.length - 1);
          return;
        }
        if (e.key === 'ArrowRight' && menusList.length) {
          e.preventDefault();
          e.stopPropagation();
          setOpenMenu(menusList[(curMenuIdx + 1) % menusList.length].key);
          setMenuItemIdx(0);
          return;
        }
        if (e.key === 'ArrowLeft' && menusList.length) {
          e.preventDefault();
          e.stopPropagation();
          setOpenMenu(menusList[(curMenuIdx - 1 + menusList.length) % menusList.length].key);
          setMenuItemIdx(0);
          return;
        }
        if ((e.key === 'Enter' || e.key === ' ') && curMenu?.items[menuItemIdx]) {
          e.preventDefault();
          e.stopPropagation();
          const chosen = curMenu.items[menuItemIdx];
          setOpenMenu(null);
          chosen.action();
          return;
        }
        if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.length === 1) {
          const hitMenu = menusList.find((m) => matchesCharKey(e, m.hotkey));
          if (hitMenu) {
            e.preventDefault();
            e.stopPropagation();
            setOpenMenu(hitMenu.key);
            setMenuItemIdx(0);
            return;
          }
        }
        if (!e.ctrlKey && !e.altKey && !e.metaKey && e.key.length === 1 && curMenu) {
          const hitItem = curMenu.items.find(
            (it) => it.hotkey && matchesCharKey(e, it.hotkey)
          );
          if (hitItem) {
            e.preventDefault();
            e.stopPropagation();
            setOpenMenu(null);
            hitItem.action();
            return;
          }
        }
        return;
      }

      // Open any top menu bar dropdown via Alt + underlined mnemonic key (outside full-screen voucher entry)
      if (!inVoucherScreen && e.altKey && !e.ctrlKey && !e.metaKey && e.key.length === 1) {
        if (matchesCharKey(e, '0')) {
          e.preventDefault();
          e.stopPropagation();
          navigate('dashboard');
          return;
        }
        const hitMenu = menusList.find((m) => matchesCharKey(e, m.hotkey));
        if (hitMenu) {
          e.preventDefault();
          e.stopPropagation();
          setOpenMenu(hitMenu.key);
          setMenuItemIdx(0);
          return;
        }
      }

      if (matchesShortcut(e, shortcuts.helpGuide) || (e.key === 'F1' && !e.altKey && !e.ctrlKey && !e.metaKey)) {
        e.preventDefault();
        e.stopPropagation();
        setShowHelpModal(true);
        return;
      }

      if (
        matchesShortcut(e, shortcuts.otherVouchers) ||
        (e.key === 'F10' && !e.altKey && !e.ctrlKey && !e.metaKey)
      ) {
        e.preventDefault();
        e.stopPropagation();
        setShowOtherVouchersModal(true);
        return;
      }

      if (
        matchesShortcut(e, shortcuts.commandPalette) ||
        (e.altKey && !e.ctrlKey && !e.metaKey && matchesCharKey(e, 'g'))
      ) {
        e.preventDefault();
        e.stopPropagation();
        setShowCommandPalette(true);
        return;
      }

      // Save / Accept: supports Ctrl+A (when on a form screen) and Ctrl+S (or configured shortcut)
      const onFormScreen =
        activeTab?.screen === 'voucher_entry' ||
        activeTab?.screen === 'company_form' ||
        activeTab?.screen === 'masters_create' ||
        activeTab?.screen === 'masters_alter' ||
        activeTab?.screen === 'company_features';

      if (
        matchesShortcut(e, shortcuts.saveRecord) ||
        ((e.ctrlKey || e.metaKey) && !e.altKey && matchesCharKey(e, 's'))
      ) {
        if (activeTab?.screen === 'voucher_entry' || activeTab?.screen === 'company_form') {
          // Those screens listen directly to handle save with inline validation
          return;
        }
        const isCtrlA = (e.ctrlKey || e.metaKey) && !e.altKey && matchesCharKey(e, 'a');
        if (isCtrlA && !onFormScreen) {
          // Allow normal text select-all inside search boxes / report pages
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        window.dispatchEvent(new CustomEvent('sa-save-active'));
        return;
      }

      if (
        matchesShortcut(e, shortcuts.editRecord) ||
        (matchesShortcut(e, shortcuts.openSelected) && activeTab?.screen !== 'voucher_entry')
      ) {
        if (activeTab?.screen === 'voucher_entry') return;
        e.preventDefault();
        e.stopPropagation();
        window.dispatchEvent(new CustomEvent('sa-edit-active'));
        return;
      }

      if (matchesShortcut(e, shortcuts.duplicateEntry)) {
        if (activeTab?.screen === 'voucher_entry' || activeTab?.screen === 'day_book' || activeTab?.screen === 'report_register') {
          e.preventDefault();
          e.stopPropagation();
          window.dispatchEvent(new CustomEvent('sa-duplicate-active'));
          return;
        }
      }

      if (matchesShortcut(e, shortcuts.exportExcel)) {
        e.preventDefault();
        e.stopPropagation();
        triggerToolbarExport();
        return;
      }

      if (matchesShortcut(e, shortcuts.printView)) {
        e.preventDefault();
        e.stopPropagation();
        triggerToolbarPrint();
        return;
      }

      if (matchesShortcut(e, shortcuts.focusSearch)) {
        e.preventDefault();
        e.stopPropagation();
        if (!focusSearchField()) {
          setShowCommandPalette(true);
        }
        return;
      }

      if (matchesShortcut(e, shortcuts.createNew)) {
        e.preventDefault();
        e.stopPropagation();
        triggerToolbarNew();
        return;
      }

      if (matchesShortcut(e, shortcuts.salesVoucher)) {
        if (activeTab?.screen === 'voucher_entry') return;
        e.preventDefault();
        e.stopPropagation();
        openOrSwitchVoucher('Sales');
        return;
      }

      if (matchesShortcut(e, shortcuts.purchaseVoucher)) {
        if (activeTab?.screen === 'voucher_entry') return;
        e.preventDefault();
        e.stopPropagation();
        openOrSwitchVoucher('Purchase');
        return;
      }

      if (matchesShortcut(e, shortcuts.paymentVoucher)) {
        if (activeTab?.screen === 'voucher_entry') return;
        e.preventDefault();
        e.stopPropagation();
        openOrSwitchVoucher('Payment');
        return;
      }

      if (matchesShortcut(e, shortcuts.receiptVoucher)) {
        if (activeTab?.screen === 'voucher_entry') return;
        e.preventDefault();
        e.stopPropagation();
        openOrSwitchVoucher('Receipt');
        return;
      }

      if (matchesShortcut(e, shortcuts.journalVoucher)) {
        if (activeTab?.screen === 'voucher_entry') return;
        e.preventDefault();
        e.stopPropagation();
        openOrSwitchVoucher('Journal');
        return;
      }

      if (matchesShortcut(e, shortcuts.contraVoucher)) {
        if (activeTab?.screen === 'voucher_entry') return;
        e.preventDefault();
        e.stopPropagation();
        openOrSwitchVoucher('Contra');
        return;
      }

      if (matchesShortcut(e, shortcuts.createMaster)) {
        if (activeTab?.screen === 'voucher_entry') {
          return; // Alt+C inside voucher entry creates ledger/item/godown inline
        }
        e.preventDefault();
        e.stopPropagation();
        if (
          activeTab?.screen === 'masters_create' ||
          activeTab?.screen === 'masters_alter' ||
          activeTab?.screen === 'chart_of_accounts'
        ) {
          window.dispatchEvent(new CustomEvent('sa-new-active'));
        } else {
          navigate('masters_create', { masterTab: 'ledgers', masterAutoNew: true });
        }
        return;
      }

      if (matchesShortcut(e, shortcuts.openLedgers)) {
        e.preventDefault();
        e.stopPropagation();
        navigate('masters_create', { masterTab: 'ledgers' });
        return;
      }

      if (matchesShortcut(e, shortcuts.openReports)) {
        e.preventDefault();
        e.stopPropagation();
        navigate('report_trial_balance');
        return;
      }

      if (matchesShortcut(e, shortcuts.selectCompany)) {
        e.preventDefault();
        e.stopPropagation();
        navigate('companies');
        return;
      }

      if (matchesShortcut(e, shortcuts.changeDate) || (e.key === 'F2' && !e.altKey && !e.ctrlKey && !e.metaKey)) {
        if (activeTab?.screen === 'voucher_entry') return;
        e.preventDefault();
        e.stopPropagation();
        openDateModalRestricted();
        return;
      }

      if (matchesShortcut(e, shortcuts.changePeriod) || (e.key === 'F2' && e.altKey && !e.ctrlKey && !e.metaKey)) {
        e.preventDefault();
        e.stopPropagation();
        openPeriodModalRestricted();
        return;
      }

      if (matchesShortcut(e, shortcuts.openBanking)) {
        e.preventDefault();
        e.stopPropagation();
        navigate('bank_reconciliation');
        return;
      }

      if (matchesShortcut(e, shortcuts.openInventory)) {
        if (activeTab?.screen === 'voucher_entry' && shortcuts.openInventory.toLowerCase() === 'ctrl+i') {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        navigate('report_stock_summary');
        return;
      }

      if (matchesShortcut(e, shortcuts.navOverview)) {
        e.preventDefault();
        e.stopPropagation();
        navigate('dashboard');
      } else if (matchesShortcut(e, shortcuts.navAccounting)) {
        e.preventDefault();
        e.stopPropagation();
        navigate('day_book');
      } else if (matchesShortcut(e, shortcuts.navSales)) {
        e.preventDefault();
        e.stopPropagation();
        navigate('report_register', { registerType: 'Sales' });
      } else if (matchesShortcut(e, shortcuts.navPurchases)) {
        e.preventDefault();
        e.stopPropagation();
        navigate('report_register', { registerType: 'Purchase' });
      } else if (matchesShortcut(e, shortcuts.navBanking)) {
        e.preventDefault();
        e.stopPropagation();
        navigate('bank_reconciliation');
      } else if (matchesShortcut(e, shortcuts.navInventory)) {
        e.preventDefault();
        e.stopPropagation();
        navigate('masters_create', { masterTab: 'stockItems' });
      } else if (matchesShortcut(e, shortcuts.navReports)) {
        e.preventDefault();
        e.stopPropagation();
        navigate('reports_hub');
      } else if (e.key === 'F11' && !e.altKey && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        e.stopPropagation();
        navigate('company_features');
      } else if (e.key === 'F12' && !e.altKey && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        e.stopPropagation();
        navigate('settings');
      }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [
    activeTab,
    freeWorkspaceMode,
    hasAuthenticatedUser,
    menuItemIdx,
    navigate,
    openDateModalRestricted,
    openMenu,
    openOrSwitchVoucher,
    openPeriodModalRestricted,
    pendingCloseTabId,
    shortcuts,
    showAboutModal,
    showCommandPalette,
    showControlMenu,
    showHelpModal,
    showOtherVouchersModal,
    showDateModal,
    showPeriodModal,
    showReportPrintPreview,
    showSignOutConfirm,
    triggerToolbarExport,
    triggerToolbarNew,
    triggerToolbarPrint,
  ]);

  const topMenus: TopMenuDef[] = useMemo(
    () => [
      {
        key: 'company',
        label: 'Company',
        hotkey: 'y',
        items: [
          { id: 'co_list', label: 'Select / Switch Company', hotkey: 's', shortcut: shortcuts.selectCompany, action: () => navigate('companies') },
          { id: 'co_new', label: 'Create New Company', hotkey: 'n', action: () => navigate('company_form', { companyEditId: null, forceNewTab: true }) },
          { id: 'co_edit', label: 'Edit Active Company', hotkey: 'e', action: () => navigate('company_form', { companyEditId: activeCompany?.id || null }) },
          { id: 'co_feat', label: 'Feature Controls', hotkey: 'f', shortcut: 'F11', dividerBefore: true, action: () => navigate('company_features') },
          { id: 'co_users', label: 'Users & Permissions', hotkey: 'u', action: () => navigate('company_users') },
          { id: 'co_period', label: 'Change Accounting Period', hotkey: 'p', shortcut: shortcuts.changePeriod, dividerBefore: true, action: () => openPeriodModalRestricted() },
          { id: 'co_date', label: 'Change Active Voucher Date', hotkey: 'd', shortcut: shortcuts.changeDate, action: () => openDateModalRestricted() },
        ],
      },
      {
        key: 'masters',
        label: 'Masters',
        hotkey: 'm',
        items: [
          { id: 'm_ledgers', label: 'Ledgers', hotkey: 'l', shortcut: shortcuts.openLedgers, action: () => navigate('masters_create', { masterTab: 'ledgers' }) },
          { id: 'm_groups', label: 'Account Groups', hotkey: 'g', action: () => navigate('masters_create', { masterTab: 'groups' }) },
          { id: 'm_coa', label: 'Chart of Accounts', hotkey: 'a', action: () => navigate('chart_of_accounts') },
          { id: 'm_cc', label: 'Cost Centres', hotkey: 'c', dividerBefore: true, action: () => navigate('masters_create', { masterTab: 'costCentres' }) },
          { id: 'm_budgets', label: 'Budgets', hotkey: 'b', action: () => navigate('masters_create', { masterTab: 'budgets' }) },
          { id: 'm_vtypes', label: 'Voucher Types', hotkey: 'v', action: () => navigate('masters_create', { masterTab: 'voucherTypes' }) },
          { id: 'm_emp', label: 'Employees (Payroll)', hotkey: 'e', dividerBefore: true, action: () => navigate('masters_create', { masterTab: 'employees' }) },
          { id: 'm_payhead', label: 'Pay Heads', hotkey: 'p', action: () => navigate('masters_create', { masterTab: 'payHeads' }) },
        ],
      },
      {
        key: 'transactions',
        label: 'Transactions',
        hotkey: 't',
        items: [
          { id: 't_sales', label: 'Sales Invoice', hotkey: 's', shortcut: shortcuts.salesVoucher, action: () => openOrSwitchVoucher('Sales') },
          { id: 't_purchase', label: 'Purchase Invoice', hotkey: 'p', shortcut: shortcuts.purchaseVoucher, action: () => openOrSwitchVoucher('Purchase') },
          { id: 't_payment', label: 'Payment Entry', hotkey: 'y', shortcut: shortcuts.paymentVoucher, action: () => openOrSwitchVoucher('Payment') },
          { id: 't_receipt', label: 'Receipt Entry', hotkey: 'r', shortcut: shortcuts.receiptVoucher, action: () => openOrSwitchVoucher('Receipt') },
          { id: 't_journal', label: 'Journal Entry', hotkey: 'j', shortcut: shortcuts.journalVoucher, action: () => openOrSwitchVoucher('Journal') },
          { id: 't_contra', label: 'Contra Entry', hotkey: 'c', shortcut: shortcuts.contraVoucher, action: () => openOrSwitchVoucher('Contra') },
          { id: 't_cn', label: 'Credit Note', hotkey: 'n', dividerBefore: true, action: () => openOrSwitchVoucher('Credit Note') },
          { id: 't_dn', label: 'Debit Note', hotkey: 'e', action: () => openOrSwitchVoucher('Debit Note') },
          { id: 't_other', label: 'Other Voucher Options...', hotkey: 'o', shortcut: shortcuts.otherVouchers, action: () => setShowOtherVouchersModal(true) },
          { id: 't_so', label: 'Sales Order', hotkey: 'a', dividerBefore: true, action: () => openOrSwitchVoucher('Sales Order') },
          { id: 't_po', label: 'Purchase Order', hotkey: 'h', action: () => openOrSwitchVoucher('Purchase Order') },
          { id: 't_deln', label: 'Delivery Note (Challan)', hotkey: 'l', action: () => openOrSwitchVoucher('Delivery Note') },
          { id: 't_rcptn', label: 'Receipt Note (GRN)', hotkey: 'g', action: () => openOrSwitchVoucher('Receipt Note') },
          { id: 't_daybook', label: 'Transaction Day Book', hotkey: 'd', shortcut: shortcuts.navAccounting, dividerBefore: true, action: () => navigate('day_book') },
        ],
      },
      {
        key: 'inventory',
        label: 'Inventory',
        hotkey: 'i',
        items: [
          { id: 'i_sum', label: 'Stock Summary', hotkey: 's', shortcut: shortcuts.openInventory, action: () => navigate('report_stock_summary') },
          { id: 'i_ledger', label: 'Stock Item Ledger', hotkey: 'l', action: () => navigate('report_stock_ledger') },
          { id: 'i_items', label: 'Stock Items Master', hotkey: 'i', dividerBefore: true, action: () => navigate('masters_create', { masterTab: 'stockItems' }) },
          { id: 'i_groups', label: 'Stock Groups', hotkey: 'g', action: () => navigate('masters_create', { masterTab: 'stockGroups' }) },
          { id: 'i_units', label: 'Units of Measure', hotkey: 'u', action: () => navigate('masters_create', { masterTab: 'units' }) },
          { id: 'i_godowns', label: 'Godowns / Warehouses', hotkey: 'w', action: () => navigate('masters_create', { masterTab: 'godowns' }) },
          { id: 'i_stkj', label: 'Stock Journal (Transfer / Mfg)', hotkey: 'j', shortcut: 'Alt+F7', dividerBefore: true, action: () => openOrSwitchVoucher('Stock Journal') },
          { id: 'i_phst', label: 'Physical Stock Verification', hotkey: 'v', action: () => openOrSwitchVoucher('Physical Stock') },
          { id: 'i_matout', label: 'Material Out Voucher', hotkey: 'o', action: () => openOrSwitchVoucher('Material Out') },
          { id: 'i_matin', label: 'Material In Voucher', hotkey: 'n', action: () => openOrSwitchVoucher('Material In') },
          { id: 'i_so', label: 'Sales Order', hotkey: 'a', dividerBefore: true, action: () => openOrSwitchVoucher('Sales Order') },
          { id: 'i_po', label: 'Purchase Order', hotkey: 'p', action: () => openOrSwitchVoucher('Purchase Order') },
          { id: 'i_deln', label: 'Delivery Note (Challan)', hotkey: 'd', action: () => openOrSwitchVoucher('Delivery Note') },
          { id: 'i_rcptn', label: 'Receipt Note (GRN)', hotkey: 'r', action: () => openOrSwitchVoucher('Receipt Note') },
          { id: 'i_reg_so', label: 'Sales Order Register', hotkey: '1', dividerBefore: true, action: () => navigate('report_register', { registerType: 'Sales Order' }) },
          { id: 'i_reg_po', label: 'Purchase Order Register', hotkey: '2', action: () => navigate('report_register', { registerType: 'Purchase Order' }) },
          { id: 'i_reg_stkj', label: 'Stock Journal Register', hotkey: '3', action: () => navigate('report_register', { registerType: 'Stock Journal' }) },
          { id: 'i_reg_phst', label: 'Physical Stock Register', hotkey: '4', action: () => navigate('report_register', { registerType: 'Physical Stock' }) },
        ],
      },
      {
        key: 'banking',
        label: 'Banking',
        hotkey: 'b',
        items: [
          { id: 'b_reconcile', label: 'Bank Reconciliation', hotkey: 'r', shortcut: shortcuts.openBanking, action: () => navigate('bank_reconciliation') },
          { id: 'b_bankbook', label: 'Bank Book', hotkey: 'b', action: () => navigate('report_cash_bank', { reportTab: 'bank' }) },
          { id: 'b_cashbook', label: 'Cash Book', hotkey: 'c', action: () => navigate('report_cash_bank', { reportTab: 'cash' }) },
        ],
      },
      {
        key: 'taxation',
        label: 'Taxation',
        hotkey: 'x',
        items: [
          { id: 'tx_gst', label: 'GST Reports (GSTR-3B / GSTR-1)', hotkey: 'g', action: () => navigate('report_gst') },
          { id: 'tx_tds', label: 'TDS / TCS Summary', hotkey: 't', action: () => navigate('report_tds') },
          { id: 'tx_vat', label: 'VAT Reports', hotkey: 'v', dividerBefore: true, action: () => navigate('report_vat') },
          { id: 'tx_excise', label: 'Excise Duty', hotkey: 'e', action: () => navigate('report_excise') },
          { id: 'tx_stax', label: 'Service Tax', hotkey: 's', action: () => navigate('report_service_tax') },
          { id: 'tx_masters', label: 'Tax Masters', hotkey: 'm', dividerBefore: true, action: () => navigate('masters_create', { masterTab: 'tdsSections' }) },
        ],
      },
      {
        key: 'reports',
        label: 'Reports',
        hotkey: 'r',
        items: [
          { id: 'r_tb', label: 'Trial Balance', hotkey: 't', shortcut: shortcuts.openReports, action: () => navigate('report_trial_balance') },
          { id: 'r_pnl', label: 'Profit & Loss Statement', hotkey: 'p', action: () => navigate('report_pnl') },
          { id: 'r_bs', label: 'Balance Sheet', hotkey: 'b', action: () => navigate('report_balance_sheet') },
          { id: 'r_ledger', label: 'Ledger Account Statement', hotkey: 'l', dividerBefore: true, action: () => navigate('report_ledger') },
          { id: 'r_sales', label: 'Sales Register', hotkey: 's', action: () => navigate('report_register', { registerType: 'Sales' }) },
          { id: 'r_purc', label: 'Purchase Register', hotkey: 'u', action: () => navigate('report_register', { registerType: 'Purchase' }) },
          { id: 'r_rec', label: 'Receivables & Ageing', hotkey: 'r', dividerBefore: true, action: () => navigate('report_outstanding', { reportTab: 'receivables' }) },
          { id: 'r_pay', label: 'Payables & Ageing', hotkey: 'y', action: () => navigate('report_outstanding', { reportTab: 'payables' }) },
          { id: 'r_ratio', label: 'Financial Ratios', hotkey: 'f', action: () => navigate('report_ratio') },
          { id: 'r_payroll', label: 'Salary Register (Payroll)', hotkey: 'a', action: () => navigate('report_payroll') },
          { id: 'r_hub', label: 'All Reports Directory', hotkey: 'd', dividerBefore: true, action: () => navigate('reports_hub') },
        ],
      },
      {
        key: 'tools',
        label: 'Tools',
        hotkey: 's',
        items: [
          { id: 'tl_cmd', label: 'Command Search', hotkey: 'c', shortcut: shortcuts.commandPalette, action: () => setShowCommandPalette(true) },
          { id: 'tl_payroll', label: 'Payroll Processing', hotkey: 'p', dividerBefore: true, action: () => navigate('payroll_entry') },
          { id: 'tl_emp', label: 'Manage Employees', hotkey: 'e', action: () => navigate('masters_create', { masterTab: 'employees' }) },
          { id: 'tl_payhead', label: 'Pay Heads Setup', hotkey: 'h', action: () => navigate('masters_create', { masterTab: 'payHeads' }) },
          { id: 'tl_salreg', label: 'Salary Register', hotkey: 'r', action: () => navigate('report_payroll') },
          { id: 'tl_imp', label: 'Import / Export Excel', hotkey: 'i', dividerBefore: true, action: () => navigate('import_export') },
          { id: 'tl_bak', label: 'Backup & Restore', hotkey: 'b', action: () => navigate('backup_restore') },
          { id: 'tl_audit', label: 'Audit Trail', hotkey: 'a', action: () => navigate('audit_logs') },
          { id: 'tl_insp', label: inspectorOpen ? 'Hide Context Inspector' : 'Show Context Inspector', hotkey: 'v', dividerBefore: true, action: () => setInspectorOpen((v) => !v) },
          { id: 'tl_feat', label: 'Company Features', hotkey: 'f', shortcut: 'F11', action: () => navigate('company_features') },
          { id: 'tl_set', label: 'Preferences & Shortcuts', hotkey: 's', shortcut: 'F12', action: () => navigate('settings') },
        ],
      },
      {
        key: 'help',
        label: 'Help',
        hotkey: 'h',
        items: [
          { id: 'h_guide', label: 'Keyboard Shortcut Guide', hotkey: 'g', shortcut: shortcuts.helpGuide, action: () => setShowHelpModal(true) },
          { id: 'h_keys', label: 'Customize Keyboard Shortcuts', hotkey: 'c', shortcut: 'F12', action: () => navigate('settings') },
          { id: 'h_about', label: 'About Smart Accounting Classic Edition', hotkey: 'a', dividerBefore: true, action: () => setShowAboutModal(true) },
        ],
      },
    ],
    [activeCompany?.id, inspectorOpen, navigate, openDateModalRestricted, openOrSwitchVoucher, openPeriodModalRestricted, shortcuts]
  );

  topMenusRef.current = topMenus;

  useEffect(() => {
    if (!openMenu) return;
    menuItemRefs.current[menuItemIdx]?.scrollIntoView({ block: 'nearest' });
  }, [menuItemIdx, openMenu]);

  const statusHints = useMemo(() => {
    if (activeTab?.screen === 'voucher_entry') {
      return `Enter: Next Field · ${shortcuts.saveRecord}/Ctrl+S: Save · ${shortcuts.createMaster}: New Master · ${shortcuts.duplicateEntry}: Duplicate · ${shortcuts.otherVouchers}: Other Vch · ${shortcuts.helpGuide}: Help · Esc: Back`;
    }
    if (
      activeTab?.screen === 'masters_create' ||
      activeTab?.screen === 'masters_alter' ||
      activeTab?.screen === 'chart_of_accounts'
    ) {
      return `↑/↓: Select · Enter/${shortcuts.openSelected}: Edit · ${shortcuts.createNew}/${shortcuts.createMaster}: New · ${shortcuts.focusSearch}: Search · Del: Delete · ${shortcuts.helpGuide}: Help · Esc: Back`;
    }
    if (activeTab?.screen === 'day_book' || activeTab?.screen?.startsWith('report_')) {
      return `↑/↓: Select · Enter/${shortcuts.openSelected}: Open · ${shortcuts.duplicateEntry}: Duplicate · ${shortcuts.focusSearch}: Search · ${shortcuts.printView}: Print · ${shortcuts.exportExcel}: Excel · ${shortcuts.helpGuide}: Help`;
    }
    return `Alt+Q: Control Menu · ↑/↓ & Letter: Select · ${shortcuts.commandPalette}: Search · ${shortcuts.selectCompany}: Company · ${shortcuts.contraVoucher}-${shortcuts.purchaseVoucher}: Vouchers · ${shortcuts.otherVouchers}: Other · ${shortcuts.helpGuide}: Help`;
  }, [activeTab?.screen, shortcuts]);

  if (showSuperAdmin) {
    return (
      <SuperAdminPanel
        initialToken={superAdminLaunch.token || null}
        initialNotice={superAdminLaunch.notice || ''}
        onBack={() => {
          setShowSuperAdmin(false);
          setSuperAdminLaunch({});
        }}
      />
    );
  }

  if (!authReady && !licenseSession && !freeWorkspaceMode) {
    return <SplashScreen subtitle="Initializing Smart Classic Workspace..." />;
  }

  if (!hasAuthenticatedUser && !freeWorkspaceMode) {
    return (
      <LoginScreen
        onStartFreeWorkspace={enterFreeWorkspace}
        onLicenseLogin={(session) => {
          void handleLicenseLogin(session);
        }}
        onOpenSuperAdmin={(opts) => {
          setSuperAdminLaunch(opts || {});
          setShowSuperAdmin(true);
        }}
      />
    );
  }

  const handleSaveCompany = async (
    data: Omit<Company, 'id' | 'ownerId' | 'memberUids' | 'createdAt' | 'updatedAt' | 'seeded'>,
    editId?: string | null,
    tabIdToClose?: string
  ) => {
    if (companySavingLockRef.current) return;
    companySavingLockRef.current = true;
    try {
      if (licenseSession) {
        if (editId) {
          await updateLicensedCompany(licenseSession.token, editId, data);
          const updatedList = await fetchLicensedCompanies(licenseSession.token);
          setCompanies(updatedList);
          const fresh = updatedList.find((c) => c.id === editId) || activeCompany;
          setActiveCompany(fresh);
          showToast(`Updated company "${data.name}".`);
        } else {
          const created = await createLicensedCompany(licenseSession.token, data);
          const updatedList = await fetchLicensedCompanies(licenseSession.token);
          setCompanies(updatedList);
          setActiveCompany(created);
          setPeriodFrom(created.fyStart);
          setPeriodTo(created.fyEnd);
          showToast(`Created company "${created.name}".`);
        }
      } else if (isFreeWorkspace) {
        if (editId) {
          const store = updateFreeCompany(editId, data);
          setCompanies(store.companies);
          const fresh = store.companies.find((c) => c.id === editId) || activeCompany;
          setActiveCompany(fresh);
          showToast(`Updated company "${data.name}".`);
        } else {
          const { store, created } = createFreeCompany(data);
          setCompanies(store.companies);
          setActiveCompany(created);
          setPeriodFrom(created.fyStart);
          setPeriodTo(created.fyEnd);
          setDataset(getFreeDataset(store, created.id));
          showToast(`Created company "${created.name}".`);
        }
      } else if (editId) {
        await updateCompanyRecord(editId, data);
        const updatedList = await fetchUserCompanies();
        setCompanies(updatedList);
        const fresh = updatedList.find((c) => c.id === editId) || activeCompany;
        setActiveCompany(fresh);
        showToast(`Updated company "${data.name}".`);
      } else {
        const created = await createCompanyWithDefaults(data);
        const updatedList = await fetchUserCompanies();
        setCompanies(updatedList);
        setActiveCompany(created);
        setPeriodFrom(created.fyStart);
        setPeriodTo(created.fyEnd);
        showToast(`Created company "${created.name}".`);
      }
      if (tabIdToClose) forceCloseTab(tabIdToClose);
      navigate('dashboard');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save company.');
    } finally {
      companySavingLockRef.current = false;
    }
  };

  const handleDeleteCompany = async (c: Company) => {
    if (licenseSession) {
      await deleteLicensedCompany(licenseSession.token, c.id);
      const list = await fetchLicensedCompanies(licenseSession.token);
      setCompanies(list);
      if (activeCompany?.id === c.id) {
        setActiveCompany(list[0] || null);
        if (!list.length) setDataset(EMPTY_DATASET);
      }
      showToast(`Deleted company "${c.name}".`);
      return;
    }
    if (isFreeWorkspace) {
      const store = deleteFreeCompany(c.id);
      setCompanies(store.companies);
      if (activeCompany?.id === c.id) {
        const nextCo = store.companies[0] || null;
        setActiveCompany(nextCo);
        setDataset(nextCo ? getFreeDataset(store, nextCo.id) : EMPTY_DATASET);
      }
      showToast(`Deleted company "${c.name}".`);
      return;
    }
    await deleteCompanyRecord(c.id);
    const list = await fetchUserCompanies();
    setCompanies(list);
    if (activeCompany?.id === c.id) {
      setActiveCompany(list[0] || null);
      if (!list.length) setDataset(EMPTY_DATASET);
    }
    showToast(`Deleted company "${c.name}".`);
  };

  const handleSaveMaster = async (subCol: string, data: Record<string, unknown>, label: string) => {
    if (!activeCompany) throw new Error('No active company');
    if (licenseSession) {
      const res = await saveLicensedMaster(licenseSession.token, activeCompany.id, subCol, data, {
        action: data.id ? 'SAVE_MASTER' : 'CREATE_MASTER',
        entityType: subCol,
        summary: `Saved ${subCol}: ${label}`,
      });
      setDataset(res.dataset);
      return res.id;
    }
    if (isFreeWorkspace) {
      const res = saveFreeMaster(activeCompany.id, subCol, data, {
        action: data.id ? 'SAVE_MASTER' : 'CREATE_MASTER',
        entityType: subCol,
        summary: `Saved ${subCol}: ${label}`,
      });
      setDataset(res.dataset);
      return res.id;
    }
    const id = await saveRecord(activeCompany.id, subCol, data, {
      action: data.id ? 'SAVE_MASTER' : 'CREATE_MASTER',
      entityType: subCol,
      summary: `Saved ${subCol}: ${label}`,
    });
    await refreshDataset(activeCompany.id);
    return id;
  };

  const handleDeleteMaster = async (subCol: string, id: string, label: string) => {
    if (!activeCompany) return;
    if (licenseSession) {
      const nextDs = await deleteLicensedMaster(licenseSession.token, activeCompany.id, subCol, id, {
        entityType: subCol,
        summary: `Deleted ${subCol}: ${label}`,
      });
      setDataset(nextDs);
      return;
    }
    if (isFreeWorkspace) {
      const nextDs = deleteFreeMaster(activeCompany.id, subCol, id, {
        entityType: subCol,
        summary: `Deleted ${subCol}: ${label}`,
      });
      setDataset(nextDs);
      return;
    }
    await deleteRecord(activeCompany.id, subCol, id, {
      entityType: subCol,
      summary: `Deleted ${subCol}: ${label}`,
    });
    await refreshDataset(activeCompany.id);
  };

  const handleSaveVoucher = async (
    payload: Omit<Voucher, 'id' | 'companyId' | 'createdBy' | 'createdAt' | 'updatedAt'> & { id?: string },
    autoCfg?: { voucherTypeId: string; prefix: string }
  ) => {
    if (!activeCompany) throw new Error('No active company');
    const safePayload = isDateRestricted ? { ...payload, date: liveTodayDate } : payload;
    const sysTaxLedgers: Record<string, string> = {
      ldg_vat: 'VAT',
      ldg_excise: 'Excise Duty',
      ldg_service_tax: 'Service Tax',
    };
    const existingIds = new Set(dataset.ledgers.map((l) => l.id));
    for (const entry of safePayload.entries) {
      const sysName = sysTaxLedgers[entry.ledgerId];
      if (sysName && !existingIds.has(entry.ledgerId)) {
        const ledgerData = {
          id: entry.ledgerId,
          name: sysName,
          underGroupId: 'grp_duties',
          underGroupName: 'Duties and Taxes',
          openingBalancePaise: 0,
          openingBalanceType: 'Cr',
          gstApplicable: false,
          isReserved: true,
        };
        if (licenseSession) {
          await saveLicensedMaster(licenseSession.token, activeCompany.id, 'ledgers', ledgerData);
        } else if (isFreeWorkspace) {
          saveFreeMaster(activeCompany.id, 'ledgers', ledgerData);
        } else {
          await saveRecord(activeCompany.id, 'ledgers', ledgerData);
        }
        existingIds.add(entry.ledgerId);
      }
    }
    if (licenseSession) {
      const res = await saveLicensedVoucher(licenseSession.token, activeCompany.id, safePayload, autoCfg);
      setDataset(res.dataset);
      return res.saved;
    }
    if (isFreeWorkspace) {
      const res = saveFreeVoucher(activeCompany.id, safePayload, autoCfg);
      setDataset(res.dataset);
      return res.saved;
    }
    const saved = await saveVoucherAtomic(activeCompany.id, safePayload, autoCfg);
    await refreshDataset(activeCompany.id);
    return saved;
  };

  const handleDeleteVoucher = async (v: Voucher) => {
    if (!activeCompany) return;
    if (licenseSession) {
      const nextDs = await deleteLicensedMaster(licenseSession.token, activeCompany.id, 'vouchers', v.id, {
        entityType: v.voucherType,
        summary: `Deleted ${v.voucherType} #${v.voucherNo}`,
      });
      setDataset(nextDs);
      showToast(`Deleted ${v.voucherType} #${v.voucherNo}.`);
      return;
    }
    if (isFreeWorkspace) {
      const nextDs = deleteFreeMaster(activeCompany.id, 'vouchers', v.id, {
        entityType: v.voucherType,
        summary: `Deleted ${v.voucherType} #${v.voucherNo}`,
      });
      setDataset(nextDs);
      showToast(`Deleted ${v.voucherType} #${v.voucherNo}.`);
      return;
    }
    await deleteRecord(activeCompany.id, 'vouchers', v.id, {
      entityType: v.voucherType,
      summary: `Deleted ${v.voucherType} #${v.voucherNo}`,
    });
    await refreshDataset(activeCompany.id);
    showToast(`Deleted ${v.voucherType} #${v.voucherNo}.`);
  };

  const handleSavePayroll = async (
    rec: Omit<PayrollRecord, 'companyId' | 'createdBy' | 'createdAt' | 'updatedAt'>
  ) => {
    if (!activeCompany) return;
    const payrollDate = isDateRestricted ? liveTodayDate : rec.date;
    const safeRec = { ...rec, date: payrollDate };
    if (licenseSession) {
      await saveLicensedMaster(licenseSession.token, activeCompany.id, 'payrollRecords', safeRec as Record<string, unknown>, {
        action: 'POST_PAYROLL',
        entityType: 'Payroll',
        summary: `Posted salary for ${rec.employeeName} (${rec.month})`,
      });
    } else if (isFreeWorkspace) {
      saveFreeMaster(activeCompany.id, 'payrollRecords', safeRec as Record<string, unknown>, {
        action: 'POST_PAYROLL',
        entityType: 'Payroll',
        summary: `Posted salary for ${rec.employeeName} (${rec.month})`,
      });
    } else {
      await saveRecord(activeCompany.id, 'payrollRecords', safeRec, {
        action: 'POST_PAYROLL',
        entityType: 'Payroll',
        summary: `Posted salary for ${rec.employeeName} (${rec.month})`,
      });
    }
    const salExp = dataset.ledgers.find((l) => l.id === 'ldg_salary_exp');
    const salPay = dataset.ledgers.find((l) => l.id === 'ldg_salary_payable');
    const pfPay = dataset.ledgers.find((l) => l.id === 'ldg_pf_payable');
    const tdsPay = dataset.ledgers.find((l) => l.id === 'ldg_tds_payable');
    if (salExp && salPay) {
      const entries = [
        { ledgerId: salExp.id, ledgerName: salExp.name, drCr: 'Dr' as const, amountPaise: rec.grossPaise },
        {
          ledgerId: salPay.id,
          ledgerName: salPay.name,
          drCr: 'Cr' as const,
          amountPaise: rec.netPayPaise + rec.esiPaise + rec.ptPaise + rec.otherDeductionPaise,
        },
      ];
      if (pfPay && rec.pfPaise > 0) {
        entries.push({ ledgerId: pfPay.id, ledgerName: pfPay.name, drCr: 'Cr' as const, amountPaise: rec.pfPaise });
      }
      if (tdsPay && rec.tdsPaise > 0) {
        entries.push({ ledgerId: tdsPay.id, ledgerName: tdsPay.name, drCr: 'Cr' as const, amountPaise: rec.tdsPaise });
      }
      const journalPayload = {
        voucherType: 'Journal' as const,
        voucherNo: rec.voucherNo,
        date: payrollDate,
        mode: 'accounting' as const,
        entries,
        totalDebitPaise: rec.grossPaise,
        totalCreditPaise: rec.grossPaise,
        narration: `Monthly salary posted for ${rec.employeeName} (${rec.month})`,
      };
      if (licenseSession) {
        await saveLicensedVoucher(licenseSession.token, activeCompany.id, journalPayload);
      } else if (isFreeWorkspace) {
        saveFreeVoucher(activeCompany.id, journalPayload);
      } else {
        await saveVoucherAtomic(activeCompany.id, journalPayload);
      }
    }
    await refreshDataset(activeCompany.id);
  };

  const activeVoucherCtx =
    activeTab?.screen === 'voucher_entry' ? voucherInspectorMap[activeTab.id] || null : null;

  const activeTopMenuKey = activeTab
    ? getTopMenuForScreen(activeTab.screen, {
        voucherType: activeTab.voucherType,
        registerType: activeTab.registerType,
        reportTab: activeTab.reportTab,
        masterTab: activeTab.masterTab,
      })
    : 'home';

  const isVoucherFullScreen = activeTab?.screen === 'voucher_entry';

  return (
    <div className="sa-app-shell h-screen w-screen flex flex-col overflow-hidden bg-[var(--sa-bg)] text-[var(--sa-text)]">
      {/* Row 1: Classic Desktop Title & Company Context Strip */}
      {!isVoucherFullScreen && (
      <header className="h-10 bg-[var(--sa-navy)] text-white border-b border-black/25 px-3 flex items-center justify-between gap-3 shrink-0 no-print">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => navigate('dashboard')}
            className="flex items-center gap-2.5 text-left cursor-pointer whitespace-nowrap shrink-0"
          >
            <BrandMark size={26} />
            <span className="font-display font-bold text-[14.5px] tracking-wide text-white">
              Smart Accounting (Classic Edition)
            </span>
          </button>
        </div>

        {/* Right Compact Company & Period Controls */}
        <div className="flex items-center gap-2 shrink-0">
          <select
            aria-label="Active company"
            className="h-7 rounded-[2px] border border-white/20 bg-white/10 text-white px-2 text-[13px] font-semibold max-w-[210px] truncate cursor-pointer [&>option]:bg-[var(--sa-surface)] [&>option]:text-[var(--sa-text)]"
            value={activeCompany?.id || ''}
            onChange={(e) => {
              const val = e.target.value;
              if (val === '__NEW__') {
                navigate('company_form', { companyEditId: null, forceNewTab: true });
                return;
              }
              const picked = companies.find((c) => c.id === val);
              if (picked) {
                setActiveCompany(picked);
                setPeriodFrom(picked.fyStart);
                setPeriodTo(picked.fyEnd);
                setTabs([{ id: 'tab_overview', screen: 'dashboard', title: 'Dashboard' }]);
                setActiveTabId('tab_overview');
                showToast(`Switched to "${picked.name}".`);
              }
            }}
          >
            {companies.length === 0 && <option value="">No Company</option>}
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
            <option value="__NEW__">+ Create Company</option>
          </select>

          {activeCompany && (
            <button
              type="button"
              onClick={openPeriodModalRestricted}
              className="hidden md:inline-flex h-7 px-2 rounded-[2px] hover:bg-white/15 text-[12px] font-mono font-medium text-white/90 items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              title={
                isFreeWorkspace
                  ? 'Period & Date locked in Free Workspace'
                  : `Accounting Period (${shortcuts.changePeriod}) · Active Date ${formatDateDisplay(currentDate)}`
              }
            >
              <Calendar className="w-3.5 h-3.5 text-[#5eead4]" />
              <span>
                {formatDateDisplay(periodFrom)} – {formatDateDisplay(periodTo)}
              </span>
            </button>
          )}

          {isFreeWorkspace && (
            <button
              type="button"
              onClick={exitFreeWorkspace}
              className="h-7 px-2.5 rounded-[2px] bg-[var(--sa-accent)] hover:bg-[var(--sa-accent-hover)] text-white inline-flex items-center gap-1.5 text-[12.5px] font-semibold cursor-pointer whitespace-nowrap shrink-0"
              title="Activate a license key or sign in with your Login ID"
            >
              <LogIn className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Activate / Login</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowCommandPalette(true)}
            className="h-7 px-2.5 rounded-[2px] hover:bg-white/15 inline-flex items-center gap-1.5 text-[12.5px] text-white/95 cursor-pointer whitespace-nowrap shrink-0"
            title={`Command Search (${shortcuts.commandPalette})`}
          >
            <Search className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Go To</span>
          </button>

          <button
            type="button"
            data-fullscreen-toggle="true"
            onClick={() => void toggleFullscreen()}
            className="h-7 px-2.5 rounded-[2px] hover:bg-white/15 inline-flex items-center gap-1.5 text-[12.5px] text-white/95 cursor-pointer whitespace-nowrap shrink-0"
            title={isFullscreen ? 'Exit Full Screen' : 'Full Screen'}
            aria-label={isFullscreen ? 'Exit Full Screen' : 'Full Screen'}
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">{isFullscreen ? 'Exit Full' : 'Full Screen'}</span>
          </button>

          <div className="relative" ref={userMenuRef}>
            <button
              type="button"
              onClick={() => setShowUserMenu((v) => !v)}
              className="h-7 px-2 rounded-[2px] hover:bg-white/15 inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-white cursor-pointer max-w-[140px]"
            >
              <span className="w-5 h-5 rounded-[2px] bg-[#0f766e] text-white text-[10.5px] font-bold inline-flex items-center justify-center shrink-0">
                {isFreeWorkspace
                  ? 'F'
                  : (licenseSession?.user.customerName || user?.displayName || user?.email || 'U')
                      .slice(0, 1)
                      .toUpperCase()}
              </span>
              <ChevronDown className="w-3.5 h-3.5 text-white/75 shrink-0" />
            </button>
            {showUserMenu && (
              <div className="absolute right-0 mt-1 w-60 rounded-[3px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] text-[var(--sa-text)] shadow-md py-1 z-50">
                <div className="px-3 py-2 border-b border-[var(--sa-border)]">
                  <div className="text-[13.5px] font-bold truncate">
                    {isFreeWorkspace
                      ? 'Free Workspace'
                      : licenseSession
                        ? licenseSession.user.customerName
                        : user?.displayName || 'Account User'}
                  </div>
                  <div className="text-[12px] text-[var(--sa-muted)] truncate">
                    {isFreeWorkspace
                      ? 'Date Locked · Local Mode'
                      : licenseSession
                        ? `ID: ${licenseSession.user.userId} · ${licenseSession.user.planName}`
                        : user?.email}
                  </div>
                </div>
                {activeCompany && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowUserMenu(false);
                      openDateModalRestricted();
                    }}
                    className="w-full px-3 py-1.5 text-left text-[13.5px] hover:bg-[var(--sa-select-bg)] flex items-center justify-between cursor-pointer"
                  >
                    <span>{isDateRestricted ? 'Voucher Date (Locked)' : 'Voucher Date'}</span>
                    <span className="font-mono text-[11.5px] text-[var(--sa-muted)]">
                      {formatDateDisplay(currentDate)}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setShowUserMenu(false);
                    setTheme((t) => (t === 'dark' ? 'light' : 'dark'));
                  }}
                  className="w-full px-3 py-1.5 text-left text-[13.5px] hover:bg-[var(--sa-select-bg)] flex items-center gap-2 cursor-pointer"
                >
                  {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                  <span>{theme === 'dark' ? 'Light Theme' : 'Dark Theme'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowUserMenu(false);
                    void toggleFullscreen();
                  }}
                  className="w-full px-3 py-1.5 text-left text-[13.5px] hover:bg-[var(--sa-select-bg)] flex items-center gap-2 cursor-pointer"
                >
                  {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
                  <span>{isFullscreen ? 'Exit Full Screen' : 'Full Screen'}</span>
                </button>
                <div className="my-1 border-t border-[var(--sa-border)]" />
                <button
                  type="button"
                  onClick={() => {
                    setShowUserMenu(false);
                    navigate('companies');
                  }}
                  className="w-full px-3 py-1.5 text-left text-[13.5px] hover:bg-[var(--sa-select-bg)] cursor-pointer"
                >
                  Companies
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowUserMenu(false);
                    navigate('settings');
                  }}
                  className="w-full px-3 py-1.5 text-left text-[13.5px] hover:bg-[var(--sa-select-bg)] cursor-pointer"
                >
                  Workspace Preferences
                </button>
                <div className="my-1 border-t border-[var(--sa-border)]" />
                {isFreeWorkspace ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setShowUserMenu(false);
                        exitFreeWorkspace();
                      }}
                      className="w-full px-3 py-1.5 text-left text-[13.5px] text-[var(--sa-accent-text)] font-semibold hover:bg-[var(--sa-select-bg)] flex items-center gap-2 cursor-pointer"
                    >
                      <LogIn className="w-4 h-4" />
                      <span>Activate / Login License</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowUserMenu(false);
                        exitFreeWorkspace();
                      }}
                      className="w-full px-3 py-1.5 text-left text-[13.5px] text-[var(--sa-muted)] hover:bg-[var(--sa-select-bg)] flex items-center gap-2 cursor-pointer"
                    >
                      <LogOut className="w-4 h-4" />
                      <span>Back to Workspace Access</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setShowUserMenu(false);
                      setShowSignOutConfirm(true);
                    }}
                    className="w-full px-3 py-1.5 text-left text-[13.5px] text-[var(--sa-danger)] hover:bg-red-500/10 flex items-center gap-2 cursor-pointer"
                  >
                    <LogOut className="w-4 h-4" />
                    <span>Sign Out</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </header>
      )}

      {/* Row 2: Classic Full-Width Horizontal Menu Bar (No Left Sidebar) */}
      {!isVoucherFullScreen && (
      <div
        ref={menuBarRef}
        className="bg-[var(--sa-surface)] border-b border-[var(--sa-border-strong)] px-2.5 py-1 flex items-center justify-between gap-2 shrink-0 no-print relative z-30"
      >
        <nav
          className="flex flex-wrap items-center gap-0.5"
          aria-label="Application menu"
          onKeyDown={(e) => {
            if (!openMenu) return;
            const idx = topMenus.findIndex((m) => m.key === openMenu);
            if (e.key === 'ArrowRight') {
              e.preventDefault();
              setOpenMenu(topMenus[(idx + 1) % topMenus.length].key);
            } else if (e.key === 'ArrowLeft') {
              e.preventDefault();
              setOpenMenu(topMenus[(idx - 1 + topMenus.length) % topMenus.length].key);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              setOpenMenu(null);
            }
          }}
        >
          <button
            type="button"
            onClick={() => {
              setOpenMenu(null);
              setShowControlMenu(true);
            }}
            title="Open Unified Control Menu (Alt+Q)"
            className="px-2.5 py-1 text-[13.5px] font-bold rounded-[2px] cursor-pointer whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 bg-[var(--sa-navy)] text-white hover:bg-[var(--sa-navy-hover)] border border-[var(--sa-navy)]"
          >
            <Menu className="w-3.5 h-3.5" />
            <span>Menu</span>
            <span className="font-mono text-[10.5px] opacity-80 hidden sm:inline">Alt+Q</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setOpenMenu(null);
              try {
                localStorage.setItem('sa_home_view_v1', 'overview');
              } catch {
                // ignore
              }
              navigate('dashboard');
              window.dispatchEvent(new CustomEvent('sa-open-dashboard-view'));
            }}
            title="Dashboard Overview & Smart Desk (Alt+0)"
            className={`px-2.5 py-1 text-[13.5px] font-semibold rounded-[2px] cursor-pointer whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
              activeTopMenuKey === 'home' && !openMenu
                ? 'bg-[var(--sa-select-bg)] text-[var(--sa-select-text)] border border-[var(--sa-select-border)]/40'
                : 'text-[var(--sa-text-secondary)] hover:bg-[var(--sa-surface-hover)] hover:text-[var(--sa-text)] border border-transparent'
            }`}
          >
            <LayoutDashboard className="w-3.5 h-3.5 text-[var(--sa-accent-text)]" />
            <span>Dashboard</span>
          </button>

          <span className="h-4 w-px bg-[var(--sa-border)] mx-0.5 shrink-0" />

          {topMenus.map((menu) => {
            const isOpen = openMenu === menu.key;
            const isModuleCurrent = activeTopMenuKey === menu.key;
            return (
              <div key={menu.key} className="relative">
                <button
                  type="button"
                  title={`${menu.label} Menu (Alt+${menu.hotkey.toUpperCase()})`}
                  aria-haspopup="menu"
                  aria-expanded={isOpen}
                  onClick={() => {
                    setOpenMenu((prev) => {
                      if (prev === menu.key) return null;
                      setMenuItemIdx(0);
                      return menu.key;
                    });
                  }}
                  onMouseEnter={() => {
                    if (openMenu && openMenu !== menu.key) {
                      setOpenMenu(menu.key);
                      setMenuItemIdx(0);
                    }
                  }}
                  className={`px-2.5 py-1 text-[13.5px] font-semibold rounded-[2px] cursor-pointer whitespace-nowrap shrink-0 border ${
                    isOpen
                      ? 'bg-[var(--sa-navy)] text-white border-[var(--sa-navy)]'
                      : isModuleCurrent
                      ? 'bg-[var(--sa-select-bg)] text-[var(--sa-select-text)] border-[var(--sa-select-border)]/40'
                      : 'border-transparent text-[var(--sa-text-secondary)] hover:bg-[var(--sa-surface-hover)] hover:text-[var(--sa-text)]'
                  }`}
                >
                  {renderMnemonicLabel(menu.label, menu.hotkey)}
                </button>

                {isOpen && (
                  <div
                    role="menu"
                    aria-label={`${menu.label} menu`}
                    className="absolute left-0 top-full mt-0.5 w-68 bg-[var(--sa-surface)] border border-[var(--sa-border-strong)] rounded-[2px] shadow-md py-1 z-50 max-h-[75vh] overflow-y-auto"
                  >
                    <div className="px-3 py-1 border-b border-[var(--sa-border)] bg-[var(--sa-surface-alt)] text-[10.5px] font-mono text-[var(--sa-muted)] flex items-center justify-between">
                      <span>Alt+{menu.hotkey.toUpperCase()} · {menu.label}</span>
                      <span>↑↓ / Letter / Enter</span>
                    </div>
                    {menu.items.map((item, idx) => {
                      const active = idx === menuItemIdx;
                      return (
                        <div key={item.id}>
                          {item.dividerBefore && <div className="my-1 border-t border-[var(--sa-border)]" />}
                          <button
                            ref={(el) => {
                              menuItemRefs.current[idx] = el;
                            }}
                            role="menuitem"
                            type="button"
                            onMouseEnter={() => setMenuItemIdx(idx)}
                            onClick={() => {
                              setOpenMenu(null);
                              item.action();
                            }}
                            className={`w-full px-3 py-1.5 text-left flex items-center justify-between gap-2 text-[13.5px] cursor-pointer ${
                              active
                                ? 'bg-[var(--sa-select-bg)] text-[var(--sa-select-text)] font-semibold'
                                : 'text-[var(--sa-text)] hover:bg-[var(--sa-select-bg)] hover:text-[var(--sa-select-text)]'
                            }`}
                          >
                            <span className="truncate font-medium">
                              {renderMnemonicLabel(item.label, item.hotkey)}
                            </span>
                            <span className="flex items-center gap-1.5 shrink-0">
                              {item.shortcut && (
                                <span className="font-mono text-[11px] text-[var(--sa-muted)]">
                                  {item.shortcut}
                                </span>
                              )}
                            </span>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setShowHelpModal(true)}
            className="h-7 px-2 rounded-[2px] hover:bg-[var(--sa-surface-hover)] inline-flex items-center gap-1 text-[12px] font-semibold text-[var(--sa-text-secondary)] cursor-pointer whitespace-nowrap"
            title={`Help & Keyboard Shortcuts (${shortcuts.helpGuide})`}
          >
            <HelpCircle className="w-3.5 h-3.5 text-[var(--sa-accent-text)]" />
            <span className="hidden lg:inline">{shortcuts.helpGuide} Help</span>
          </button>
          <div
            className="h-7 px-2.5 rounded-[2px] border border-[var(--sa-border)] bg-[var(--sa-surface-alt)]/60 inline-flex items-center gap-1.5 text-[12.5px] text-[var(--sa-text)] shrink-0 whitespace-nowrap select-none"
            aria-label="Current Date"
          >
            <Calendar className="w-3.5 h-3.5 text-[var(--sa-accent-text)] shrink-0" />
            <span className="hidden sm:inline text-[var(--sa-muted)] font-medium">Current Date:</span>
            <span className="font-mono font-semibold tabular-nums">
              {formatDateDisplay(liveTodayDate, activeCompany?.dateFormat)}
            </span>
          </div>
        </div>
      </div>
      )}

      {/* Compact Breadcrumb + Back / Home Strip for non-dashboard views */}
      {!isVoucherFullScreen && activeTab && activeTab.screen !== 'dashboard' && activeTab.screen !== 'gateway' && (
        <div className="h-8 bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border)] px-3 flex items-center justify-between gap-2 text-[12.5px] shrink-0 no-print">
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              onClick={() => closeTab(activeTab.id)}
              className="px-2 py-0.5 rounded-[2px] hover:bg-[var(--sa-surface-hover)] text-[var(--sa-text)] font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
              title="Go Back (Esc)"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back</span>
            </button>
            <span className="text-[var(--sa-border-strong)]">|</span>
            <button
              type="button"
              onClick={() => navigate('dashboard')}
              className="px-1.5 py-0.5 rounded-[2px] hover:bg-[var(--sa-surface-hover)] text-[var(--sa-muted)] hover:text-[var(--sa-text)] inline-flex items-center gap-1 cursor-pointer shrink-0"
              title="Dashboard Home"
            >
              <Home className="w-3.5 h-3.5" />
              <span>Home</span>
            </button>
            <ChevronRight className="w-3.5 h-3.5 text-[var(--sa-muted)] shrink-0" />
            <span className="text-[var(--sa-muted)] capitalize shrink-0">{activeTopMenuKey}</span>
            <ChevronRight className="w-3.5 h-3.5 text-[var(--sa-muted)] shrink-0" />
            <span className="font-bold text-[var(--sa-text)] truncate">{activeTab.title}</span>
          </div>
          {tabs.length > 1 && (
            <div className="hidden lg:flex items-center gap-1 overflow-x-auto max-w-[45%]">
              {tabs.slice(-5).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTabId(t.id)}
                  className={`px-2 py-0.5 rounded-[2px] text-[11.5px] whitespace-nowrap cursor-pointer border ${
                    t.id === activeTab.id
                      ? 'bg-[var(--sa-select-bg)] text-[var(--sa-select-text)] border-[var(--sa-select-border)]/40 font-semibold'
                      : 'bg-transparent border-transparent text-[var(--sa-muted)] hover:text-[var(--sa-text)] hover:bg-[var(--sa-surface-hover)]'
                  }`}
                >
                  {t.dirty ? '• ' : ''}{t.title}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Main Full-Width Classic Workspace Body */}
      <div className="sa-main-wrap flex-1 flex overflow-hidden relative">
        {/* Central Single-Screen Classic Workspace */}
        <div className="flex-1 flex flex-col min-w-0 overflow-hidden bg-[var(--sa-bg)]">
          {/* Mounted Workspace Viewport */}
          <main className="sa-main flex-1 overflow-hidden relative">
            {loadingData && (
              <div className="absolute top-2 right-3 z-30 rounded-[2px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] px-2.5 py-1 text-[12.5px] font-semibold text-[var(--sa-accent-text)] shadow-sm no-print">
                Syncing books...
              </div>
            )}
            {toast && (
              <div className="absolute bottom-3 left-3 z-40 rounded-[2px] border border-[var(--sa-navy)] bg-[var(--sa-surface)] px-3 py-1.5 text-[13.5px] font-semibold text-[var(--sa-text)] shadow-md no-print">
                {toast}
              </div>
            )}

            {(activeTab ? [activeTab] : []).map((tab) => {
              const isTabActive = true;
              const editCoTarget = tab.companyEditId
                ? companies.find((c) => c.id === tab.companyEditId) || activeCompany
                : null;

              return (
                <div
                  key={tab.id}
                  ref={activePrintRootRef}
                  className="h-full w-full"
                >
                  {(tab.screen === 'dashboard' || tab.screen === 'gateway') && activeCompany && (
                    <DashboardScreen
                      company={activeCompany}
                      dataset={dataset}
                      fromDate={periodFrom}
                      toDate={periodTo}
                      currentDate={currentDate}
                      isActive={isTabActive}
                      onNavigate={navigate}
                      onOpenVoucher={openOrSwitchVoucher}
                      onOpenOtherVouchers={() => setShowOtherVouchersModal(true)}
                      onOpenDateModal={openDateModalRestricted}
                      onOpenPeriodModal={openPeriodModalRestricted}
                      onOpenCommandPalette={() => setShowCommandPalette(true)}
                      onOpenHelp={() => setShowHelpModal(true)}
                    />
                  )}

                  {tab.screen === 'companies' && (
                    <CompanyListScreen
                      companies={companies}
                      activeCompany={activeCompany}
                      isActive={isTabActive}
                      onSelect={(c) => {
                        setActiveCompany(c);
                        setPeriodFrom(c.fyStart);
                        setPeriodTo(c.fyEnd);
                        navigate('dashboard');
                      }}
                      onCreate={() => navigate('company_form', { companyEditId: null, forceNewTab: true })}
                      onAlter={(c) => navigate('company_form', { companyEditId: c.id, forceNewTab: true })}
                      onDelete={handleDeleteCompany}
                      onBack={() => closeTab(tab.id)}
                    />
                  )}

                  {tab.screen === 'company_form' && (
                    <CompanyFormScreen
                      initial={editCoTarget}
                      isActive={isTabActive}
                      onSave={(data) => handleSaveCompany(data, tab.companyEditId, tab.id)}
                      onCancel={() => closeTab(tab.id)}
                    />
                  )}

                  {tab.screen === 'company_features' && activeCompany && (
                    <CompanyFeaturesScreen
                      company={activeCompany}
                      onSave={async (updates) => {
                        if (licenseSession) {
                          await updateLicensedCompany(licenseSession.token, activeCompany.id, updates);
                          const list = await fetchLicensedCompanies(licenseSession.token);
                          setCompanies(list);
                          setActiveCompany(list.find((c) => c.id === activeCompany.id) || activeCompany);
                          showToast('Feature settings saved.');
                          return;
                        }
                        if (isFreeWorkspace) {
                          const store = updateFreeCompany(activeCompany.id, updates);
                          setCompanies(store.companies);
                          setActiveCompany(store.companies.find((c) => c.id === activeCompany.id) || activeCompany);
                          showToast('Feature settings saved.');
                          return;
                        }
                        await updateCompanyRecord(activeCompany.id, updates);
                        const list = await fetchUserCompanies();
                        setCompanies(list);
                        setActiveCompany(list.find((c) => c.id === activeCompany.id) || activeCompany);
                        showToast('Feature settings saved.');
                      }}
                      onBack={() => closeTab(tab.id)}
                    />
                  )}

                  {tab.screen === 'company_users' && activeCompany && (
                    <CompanyUsersScreen
                      company={activeCompany}
                      members={dataset.members}
                      onSaveMember={async (m, addUid) => {
                        if (isFreeWorkspace) {
                          showToast('Activate a license to add multi-user team members.');
                          return;
                        }
                        if (licenseSession) {
                          await saveLicensedMaster(licenseSession.token, activeCompany.id, 'members', {
                            ...m,
                            id: m.uid,
                          });
                          if (addUid && !activeCompany.memberUids.includes(m.uid) && activeCompany.memberUids.length < 25) {
                            await updateLicensedCompany(licenseSession.token, activeCompany.id, {
                              memberUids: [...activeCompany.memberUids, m.uid],
                            });
                          }
                          await refreshDataset(activeCompany.id);
                          return;
                        }
                        await saveCompanyMember(activeCompany.id, m);
                        if (addUid && !activeCompany.memberUids.includes(m.uid) && activeCompany.memberUids.length < 25) {
                          await updateCompanyRecord(activeCompany.id, {
                            memberUids: [...activeCompany.memberUids, m.uid],
                          });
                        }
                        await refreshDataset(activeCompany.id);
                      }}
                      onDeleteMember={async (uid) => {
                        if (isFreeWorkspace) return;
                        if (licenseSession) {
                          await deleteLicensedMaster(licenseSession.token, activeCompany.id, 'members', uid);
                          await refreshDataset(activeCompany.id);
                          return;
                        }
                        await deleteCompanyMember(activeCompany.id, uid);
                        await refreshDataset(activeCompany.id);
                      }}
                      onBack={() => closeTab(tab.id)}
                    />
                  )}

                  {(tab.screen === 'masters_create' ||
                    tab.screen === 'masters_alter' ||
                    tab.screen === 'chart_of_accounts') &&
                    activeCompany && (
                      <MastersManager
                        mode={
                          tab.screen === 'chart_of_accounts'
                            ? 'chart'
                            : tab.screen === 'masters_alter'
                            ? 'alter'
                            : 'create'
                        }
                        initialTab={(tab.masterTab as MasterTab) || 'ledgers'}
                        autoOpenCreate={Boolean(tab.masterAutoNew)}
                        isActive={isTabActive}
                        company={activeCompany}
                        dataset={dataset}
                        onSaveMaster={handleSaveMaster}
                        onDeleteMaster={handleDeleteMaster}
                        onOpenCompanies={() => navigate('companies')}
                        onBack={() => closeTab(tab.id)}
                        onOpenLedgerReport={(ledgerId) => navigate('report_ledger', { ledgerId })}
                      />
                    )}

                  {tab.screen === 'voucher_entry' && activeCompany && (
                    <VoucherEntryScreen
                      key={`${tab.id}_${tab.voucher?.id || 'new'}`}
                      tabId={tab.id}
                      isActive={isTabActive}
                      voucherType={tab.voucherType || 'Payment'}
                      editingVoucher={tab.voucher || null}
                      currentDate={isDateRestricted ? liveTodayDate : currentDate}
                      restrictDateChange={isDateRestricted}
                      company={activeCompany}
                      dataset={dataset}
                      onChangeType={(vt) =>
                        updateTab(tab.id, {
                          voucherType: vt,
                          voucher: null,
                          title: `New ${vt}`,
                          dirty: false,
                        })
                      }
                      onOpenVoucher={(v) =>
                        updateTab(tab.id, {
                          voucherType: v.voucherType,
                          voucher: v,
                          title: `${v.voucherType} #${v.voucherNo}`,
                          dirty: false,
                        })
                      }
                      onDirtyChange={(dirty) => updateTab(tab.id, { dirty })}
                      onSaveVoucher={handleSaveVoucher}
                      onDeleteVoucher={handleDeleteVoucher}
                      onQuickSaveLedger={(data, label) => handleSaveMaster('ledgers', data, label)}
                      onQuickSaveStockItem={(data, label) => handleSaveMaster('stockItems', data, label)}
                      onQuickSaveMaster={handleSaveMaster}
                      onInspectorChange={handleInspectorChange}
                      onOpenCompanies={() => navigate('companies')}
                      onOpenOtherVouchers={() => setShowOtherVouchersModal(true)}
                      onOpenSettings={() => navigate('settings')}
                      onBack={() => closeTab(tab.id)}
                    />
                  )}

                  {(tab.screen === 'day_book' || tab.screen === 'report_register') && activeCompany && (
                    <DayBookScreen
                      title={
                        tab.screen === 'report_register' && tab.registerType
                          ? `${tab.registerType} Register`
                          : 'Transaction Day Book'
                      }
                      isActive={isTabActive}
                      company={activeCompany}
                      vouchers={dataset.vouchers}
                      fromDate={periodFrom}
                      toDate={periodTo}
                      fixedType={tab.screen === 'report_register' ? tab.registerType : undefined}
                      onOpenVoucher={(v) =>
                        navigate('voucher_entry', { voucherType: v.voucherType, voucher: v })
                      }
                      onOpenLedger={(ledgerId) => navigate('report_ledger', { ledgerId })}
                      onCreateVoucher={(vt) =>
                        navigate('voucher_entry', {
                          voucherType: vt || 'Payment',
                          voucher: null,
                          forceNewTab: true,
                        })
                      }
                      onDuplicateVoucher={(v) => {
                        void (async () => {
                          await handleSaveVoucher({
                            ...v,
                            id: undefined,
                            voucherNo: '',
                            date: isDateRestricted ? liveTodayDate : v.date,
                            isCancelled: false,
                          });
                          showToast(`Duplicated ${v.voucherType} #${v.voucherNo}.`);
                        })();
                      }}
                      onToggleCancelVoucher={async (v) => {
                        await handleSaveVoucher({
                          ...v,
                          isCancelled: !v.isCancelled,
                        });
                      }}
                      onDeleteVoucher={handleDeleteVoucher}
                      onOpenPeriodModal={openPeriodModalRestricted}
                      onBack={() => closeTab(tab.id)}
                    />
                  )}

                  {(tab.screen === 'reports_hub' ||
                    (tab.screen.startsWith('report_') && tab.screen !== 'report_register')) &&
                    activeCompany && (
                      <FinancialReports
                        screen={tab.screen}
                        isActive={isTabActive}
                        company={activeCompany}
                        dataset={dataset}
                        fromDate={periodFrom}
                        toDate={periodTo}
                        initialLedgerId={tab.ledgerId}
                        initialTab={tab.reportTab}
                        onOpenLedger={(ledgerId) => navigate('report_ledger', { ledgerId })}
                        onOpenVoucher={(v) =>
                          navigate('voucher_entry', { voucherType: v.voucherType, voucher: v })
                        }
                        onOpenPeriodModal={openPeriodModalRestricted}
                        onNavigateReport={(s, o) => navigate(s, o)}
                        onBack={() => closeTab(tab.id)}
                      />
                    )}

                  {tab.screen === 'bank_reconciliation' && activeCompany && (
                    <BankReconciliationScreen
                      isActive={isTabActive}
                      company={activeCompany}
                      dataset={dataset}
                      onSaveVoucherDate={async (v, bankDate) => {
                        if (licenseSession) {
                          const res = await saveLicensedVoucher(licenseSession.token, activeCompany.id, {
                            ...v,
                            reconciledBankDate: bankDate,
                          });
                          setDataset(res.dataset);
                          return;
                        }
                        if (isFreeWorkspace) {
                          const res = saveFreeVoucher(activeCompany.id, {
                            ...v,
                            reconciledBankDate: bankDate,
                          });
                          setDataset(res.dataset);
                          return;
                        }
                        await saveVoucherAtomic(activeCompany.id, {
                          ...v,
                          reconciledBankDate: bankDate,
                        });
                        await refreshDataset(activeCompany.id);
                      }}
                      onBack={() => closeTab(tab.id)}
                    />
                  )}

                  {tab.screen === 'payroll_entry' && activeCompany && (
                    <PayrollEntryScreen
                      isActive={isTabActive}
                      company={activeCompany}
                      dataset={dataset}
                      onSavePayroll={handleSavePayroll}
                      onNavigate={navigate}
                      onBack={() => closeTab(tab.id)}
                    />
                  )}

                  {tab.screen === 'import_export' && activeCompany && (
                    <ImportExportScreen
                      isActive={isTabActive}
                      company={activeCompany}
                      dataset={dataset}
                      onSaveMaster={handleSaveMaster}
                      onBack={() => closeTab(tab.id)}
                    />
                  )}

                  {tab.screen === 'backup_restore' && activeCompany && (
                    <BackupRestoreScreen
                      isActive={isTabActive}
                      company={activeCompany}
                      dataset={dataset}
                      onLogBackup={async (fileName) => {
                        await handleSaveMaster('backups', {
                          fileName,
                          timestampIso: new Date().toISOString(),
                          ledgerCount: dataset.ledgers.length,
                          voucherCount: dataset.vouchers.length,
                        }, fileName);
                      }}
                      onRestoreBackup={async (payload) => {
                        if (licenseSession) {
                          const res = await restoreLicensedBackup(licenseSession.token, activeCompany.id, payload);
                          setDataset(res.dataset);
                          return { restoredCount: res.restoredCount };
                        }
                        if (isFreeWorkspace) {
                          showToast('Activate a license to restore full cloud backups.');
                          return { restoredCount: 0 };
                        }
                        const res = await restoreCompanyBackup(activeCompany.id, payload);
                        await refreshDataset(activeCompany.id);
                        return res;
                      }}
                      onBack={() => closeTab(tab.id)}
                    />
                  )}

                  {tab.screen === 'audit_logs' && activeCompany && (
                    <AuditLogScreen
                      isActive={isTabActive}
                      company={activeCompany}
                      dataset={dataset}
                      onBack={() => closeTab(tab.id)}
                    />
                  )}

                  {(tab.screen === 'settings' || tab.screen === 'company_config') && (
                    <SettingsWorkspace
                      company={activeCompany}
                      theme={theme}
                      onSetTheme={setTheme}
                      shortcuts={shortcuts}
                      onUpdateShortcuts={(next) => {
                        setShortcuts(next);
                        saveShortcuts(next);
                        showToast('Keyboard shortcuts updated.');
                      }}
                      onResetShortcuts={() => {
                        const def = resetShortcuts();
                        setShortcuts(def);
                        showToast('Shortcuts restored to defaults.');
                      }}
                      onSaveCompanyConfig={async (updates) => {
                        if (!activeCompany) return;
                        if (licenseSession) {
                          await updateLicensedCompany(licenseSession.token, activeCompany.id, updates);
                          const list = await fetchLicensedCompanies(licenseSession.token);
                          setCompanies(list);
                          setActiveCompany(list.find((c) => c.id === activeCompany.id) || activeCompany);
                          showToast('Workspace preferences saved.');
                          return;
                        }
                        if (isFreeWorkspace) {
                          const store = updateFreeCompany(activeCompany.id, updates);
                          setCompanies(store.companies);
                          setActiveCompany(store.companies.find((c) => c.id === activeCompany.id) || activeCompany);
                          showToast('Workspace preferences saved.');
                          return;
                        }
                        await updateCompanyRecord(activeCompany.id, updates);
                        const list = await fetchUserCompanies();
                        setCompanies(list);
                        setActiveCompany(list.find((c) => c.id === activeCompany.id) || activeCompany);
                        showToast('Workspace preferences saved.');
                      }}
                      onNavigate={navigate}
                    />
                  )}
                </div>
              );
            })}
          </main>
        </div>

        {/* Optional On-Demand Context Inspector Drawer (Closed by Default) */}
        <ContextInspector
          open={inspectorOpen}
          onClose={() => setInspectorOpen(false)}
          company={activeCompany}
          dataset={dataset}
          activeTab={activeTab}
          fromDate={periodFrom}
          toDate={periodTo}
          voucherContext={activeVoucherCtx}
          onNavigate={navigate}
        />
      </div>

      {/* Bottom Compact Contextual Keyboard Hint Strip */}
      {!isVoucherFullScreen && (
      <footer className="h-7 bg-[var(--sa-surface-alt)] border-t border-[var(--sa-border)] px-3 flex items-center justify-between gap-4 text-[12px] text-[var(--sa-muted)] shrink-0 no-print">
        <div className="truncate font-medium">{statusHints}</div>
        <div className="flex items-center gap-3 shrink-0 font-mono">
          {activeCompany && (
            <span className="hidden md:inline text-[var(--sa-text-secondary)]">
              {activeCompany.name} · FY {formatDateDisplay(periodFrom)} – {formatDateDisplay(periodTo)}
            </span>
          )}
          <span className="hidden sm:inline">
            {isFreeWorkspace
              ? 'Free Workspace · Date Locked'
              : licenseSession
                ? `Licensed (${licenseSession.user.planName})`
                : isOnline
                  ? 'Synced'
                  : 'Offline'}
          </span>
        </div>
      </footer>
      )}

      {/* Global Modals */}
      <CommandPalette
        open={showCommandPalette}
        onClose={() => setShowCommandPalette(false)}
        company={activeCompany}
        dataset={dataset}
        shortcuts={shortcuts}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        onNavigate={navigate}
      />

      {showHelpModal && (
        <HelpShortcutModal
          shortcuts={shortcuts}
          onOpenSettings={() => navigate('settings')}
          onClose={() => setShowHelpModal(false)}
        />
      )}

      {showOtherVouchersModal && (
        <OtherVouchersModal
          onSelect={(vt) => {
            setShowOtherVouchersModal(false);
            openOrSwitchVoucher(vt);
          }}
          onClose={() => setShowOtherVouchersModal(false)}
        />
      )}

      {showDateModal && (
        <ChangeDateModal
          currentDate={currentDate}
          onSave={(d) => {
            setCurrentDate(d);
            setShowDateModal(false);
            showToast(`Active voucher date set to ${formatDateDisplay(d)}.`);
          }}
          onClose={() => setShowDateModal(false)}
        />
      )}

      {showPeriodModal && (
        <ChangePeriodModal
          fromDate={periodFrom}
          toDate={periodTo}
          onSave={(f, t) => {
            setPeriodFrom(f);
            setPeriodTo(t);
            setShowPeriodModal(false);
            showToast(`Reporting period set to ${formatDateDisplay(f)} – ${formatDateDisplay(t)}.`);
          }}
          onClose={() => setShowPeriodModal(false)}
        />
      )}

      {pendingCloseTabId && (
        <SmartConfirmDialog
          title="Discard Unsaved Changes?"
          message="This voucher has unsaved entries. Leaving it will discard your edits."
          confirmLabel="Discard Changes"
          cancelLabel="Keep Editing"
          danger
          onConfirm={() => {
            const id = pendingCloseTabId;
            setPendingCloseTabId(null);
            if (id) forceCloseTab(id);
          }}
          onCancel={() => setPendingCloseTabId(null)}
        />
      )}

      {showAboutModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4 no-print"
          onClick={() => setShowAboutModal(false)}
        >
          <div
            className="w-full max-w-md sa-card shadow-lg overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sa-section-head">
              <span>About Smart Accounting (Classic Edition)</span>
              <button
                type="button"
                onClick={() => setShowAboutModal(false)}
                className="p-0.5 text-[var(--sa-muted)] hover:text-[var(--sa-text)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-[14px]">
              <div className="flex items-center gap-3">
                <BrandMark size={44} />
                <div>
                  <div className="font-display font-bold text-base">Smart Accounting (Classic Edition)</div>
                  <div className="text-[13px] text-[var(--sa-muted)]">Global Software</div>
                </div>
              </div>
              <p className="text-[var(--sa-text-secondary)]">
                Desktop-speed accounting workspace featuring double-entry vouchers, multi-tab registers, GST/TDS compliance, inventory control, bank reconciliation, and full keyboard/mouse navigation.
              </p>
              <div className="flex justify-end pt-2 border-t border-[var(--sa-border)]">
                <button type="button" onClick={() => setShowAboutModal(false)} className="sa-btn-primary">
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {showSignOutConfirm && (
        <SmartConfirmDialog
          title="Sign Out of Smart Accounting"
          message="Your saved books remain safely stored. Are you sure you want to sign out?"
          confirmLabel="Sign Out"
          cancelLabel="Stay Signed In"
          onConfirm={async () => {
            setShowSignOutConfirm(false);
            setLicenseSession(null);
            setCompanies([]);
            setActiveCompany(null);
            setDataset(EMPTY_DATASET);
            setTabs([{ id: 'tab_overview', screen: 'dashboard', title: 'Dashboard' }]);
            setActiveTabId('tab_overview');
            if (auth.currentUser) {
              await signOut(auth);
            }
          }}
          onCancel={() => setShowSignOutConfirm(false)}
        />
      )}

      {showControlMenu && (
        <ClassicControlMenu
          variant="drawer"
          companyName={activeCompany?.name}
          activeCompanyId={activeCompany?.id}
          isActive={showControlMenu}
          onClose={() => setShowControlMenu(false)}
          callbacks={{
            onNavigate: navigate,
            onOpenVoucher: openOrSwitchVoucher,
            onOpenOtherVouchers: () => setShowOtherVouchersModal(true),
            onOpenDateModal: openDateModalRestricted,
            onOpenPeriodModal: openPeriodModalRestricted,
            onOpenCommandPalette: () => setShowCommandPalette(true),
            onOpenHelp: () => setShowHelpModal(true),
          }}
        />
      )}

      <ReportPrintPreviewModal
        open={showReportPrintPreview}
        onClose={() => setShowReportPrintPreview(false)}
        company={activeCompany}
        reportTitle={activeTab?.title || 'Financial Report'}
        periodFrom={periodFrom}
        periodTo={periodTo}
        sourceRef={activePrintRootRef}
      />
    </div>
  );
}

export function App() {
  return (
    <ErrorBoundary>
      <AccountingApp />
    </ErrorBoundary>
  );
}

export default App;
