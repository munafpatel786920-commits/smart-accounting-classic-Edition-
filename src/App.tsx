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
  Calculator,
  LogIn,
  LogOut,
  X,
  Maximize2,
  Minimize2,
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
  isActivationInProgress,
  isSuperAdminEmail,
  validateActiveLicenseForUid,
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
  defaultEducationalDate,
  deleteFreeCompany,
  deleteFreeMaster,
  FREE_DEMO_MAX_COMPANIES,
  FREE_DEMO_MAX_VOUCHERS,
  getFreeDataset,
  isEducationalDateAllowed,
  loadFreeWorkspace,
  resetLocalWorkspaceScope,
  saveFreeMaster,
  saveFreeVoucher,
  setLocalWorkspaceScope,
  updateFreeCompany,
} from './utils/freeWorkspace';
import { getOfflineBooksStorageKey } from './utils/offlineLicense';
import {
  ensureAppFullscreenIfPreferred,
  enterAppFullscreen,
  exitAppFullscreen,
  focusSearchField,
  isAppFullscreen,
  matchesCharKey,
  subscribeAppFullscreen,
} from './utils/keyboard';
import { registerPrintPreviewHandler, setDemoExportBlocked } from './utils/exportUtils';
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
import { CalculatorPanel } from './components/CalculatorPanel';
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
  EInvoiceEWayScreen,
  Gstr2bReconciliationScreen,
} from './components/GstComplianceScreens';
import { PartyCashflowScreen } from './components/PartyCashflowScreen';
import { BankingToolsScreen } from './components/BankingToolsScreen';
import { InventoryAssetsScreen } from './components/InventoryAssetsScreen';
import { AutomationToolsScreen } from './components/AutomationToolsScreen';
import { ExceptionAuditScreen } from './components/ExceptionAuditScreen';
import { AdvancedInventoryScreen } from './components/AdvancedInventoryScreen';
import { PowerReportsScreen } from './components/PowerReportsScreen';
import { StatutoryUtilitiesScreen } from './components/StatutoryUtilitiesScreen';
import { TallyPayrollScreen } from './components/TallyPayrollScreen';
import { recordVoucherEditLog, type EditLogAction } from './utils/editLogStore';
import {
  AuditLogScreen,
  BackupRestoreScreen,
  BankReconciliationScreen,
  ImportExportScreen,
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


type WorkspaceSectionKey =
  | 'home'
  | 'company'
  | 'masters'
  | 'transactions'
  | 'inventory'
  | 'banking'
  | 'taxation'
  | 'reports'
  | 'tools';

function computeTabTitle(screen: ScreenId, opts?: NavOptions): string {
  if (screen === 'dashboard' || screen === 'gateway') return 'Dashboard';
  if (screen === 'voucher_entry') {
    if (opts?.voucher) return `${opts.voucher.voucherType} #${opts.voucher.voucherNo}`;
    return `New ${opts?.voucherType || 'Voucher'}`;
  }
  if (screen === 'masters_create' || screen === 'masters_alter' || screen === 'chart_of_accounts') {
    if (screen === 'chart_of_accounts') return 'Chart of Accounts';
    if (opts?.multiLedgerMode === 'create') return 'Multi-Create Ledgers';
    if (opts?.multiLedgerMode === 'alter') return 'Multi-Alter Ledgers';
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
  if (screen === 'banking_cheques' && opts?.reportTab === 'cheque_register') {
    return 'Cheque Register';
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
    report_gstr2b: 'GSTR-2A/2B Recon',
    einvoice_eway: 'E-Invoice & E-Way',
    party_cashflow: 'Reminders & Interest',
    banking_cheques: 'Cheque & PDC',
    inventory_assets: 'Alerts, IMEI & Assets',
    automation_tools: 'Automation & Year-End',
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
    exception_audit: 'Exception Reports & Audit Control',
    advanced_inventory: 'Advanced Inventory & Orders',
    power_reports: 'Scenario, Confirmation & Group Co.',
    statutory_utilities: 'Statutory Returns & Attachments',
    settings: 'Settings',
  };
  return map[screen] || 'Workspace';
}

function getSectionForScreen(screen: ScreenId, opts?: NavOptions): WorkspaceSectionKey {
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
  if (
    screen === 'bank_reconciliation' ||
    screen === 'banking_cheques' ||
    screen === 'report_cash_bank'
  ) {
    return 'banking';
  }
  if (
    screen === 'report_gst' ||
    screen === 'report_gstr2b' ||
    screen === 'einvoice_eway' ||
    screen === 'report_tds' ||
    screen === 'report_vat' ||
    screen === 'report_excise' ||
    screen === 'report_service_tax'
  ) {
    return 'taxation';
  }
  if (
    screen === 'report_stock_summary' ||
    screen === 'report_stock_ledger' ||
    screen === 'inventory_assets'
  ) {
    return 'inventory';
  }
  if (
    screen === 'voucher_entry' &&
    (opts?.voucherType === 'Stock Journal' ||
      opts?.voucherType === 'Physical Stock' ||
      opts?.voucherType === 'Delivery Note' ||
      opts?.voucherType === 'Receipt Note' ||
      opts?.voucherType === 'Material In' ||
      opts?.voucherType === 'Material Out' ||
      opts?.voucherType === 'Rejections In' ||
      opts?.voucherType === 'Rejections Out' ||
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
    screen === 'exception_audit' ||
    screen === 'settings'
  ) {
    return 'tools';
  }
  return 'reports';
}

function AccountingApp() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [activeLicense, setActiveLicense] = useState<LicensedUserProfile | null>(null);
  const [showSuperAdmin, setShowSuperAdmin] = useState<boolean>(false);
  const [superAdminLaunch, setSuperAdminLaunch] = useState<{
    notice?: string;
    authMode?: 'signin' | 'setup';
  }>({});
  const [freeWorkspaceMode, setFreeWorkspaceMode] = useState<boolean>(false);
  const [offlineLicenseMode, setOfflineLicenseMode] = useState<boolean>(false);
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const hasAuthenticatedUser = Boolean(user);
  const isFreeWorkspace = !hasAuthenticatedUser && !offlineLicenseMode && freeWorkspaceMode;
  const isLocalBooksMode = isFreeWorkspace || offlineLicenseMode;
  const isActiveWorkspace = hasAuthenticatedUser || freeWorkspaceMode || offlineLicenseMode;
  const isFixedTodayLicense =
    !isFreeWorkspace && Boolean(activeLicense && !activeLicense.allowCustomDates);
  const isDateRestricted = isFreeWorkspace || isFixedTodayLicense;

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

  const [showDateModal, setShowDateModal] = useState(false);
  const [showPeriodModal, setShowPeriodModal] = useState(false);
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [showControlMenu, setShowControlMenu] = useState(false);
  const [showCalculator, setShowCalculator] = useState(false);
  const [showHelpModal, setShowHelpModal] = useState(false);
  const [showOtherVouchersModal, setShowOtherVouchersModal] = useState(false);
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [showSignOutConfirm, setShowSignOutConfirm] = useState(false);
  const [pendingCloseTabId, setPendingCloseTabId] = useState<string | null>(null);
  const [showAboutModal, setShowAboutModal] = useState(false);
  const [showReportPrintPreview, setShowReportPrintPreview] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(() => isAppFullscreen());
  const [toast, setToast] = useState('');
  const [bootAuthError, setBootAuthError] = useState('');

  const userMenuRef = useRef<HTMLDivElement>(null);
  const activePrintRootRef = useRef<HTMLDivElement>(null);
  const companySavingLockRef = useRef(false);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast(msg);
    toastTimerRef.current = window.setTimeout(() => {
      setToast('');
      toastTimerRef.current = null;
    }, 3000);
  }, []);

  useEffect(() => {
    setDemoExportBlocked(isFreeWorkspace, (msg) => showToast(msg));
    return () => setDemoExportBlocked(false);
  }, [isFreeWorkspace, showToast]);

  const openDateModalRestricted = useCallback(() => {
    if (isFixedTodayLicense) {
      showToast('Custom date changes are restricted for this license.');
      return;
    }
    setShowDateModal(true);
  }, [isFixedTodayLicense, showToast]);

  const openPeriodModalRestricted = useCallback(() => {
    if (isDateRestricted) {
      showToast(
        isFreeWorkspace
          ? 'Reporting period is locked in Demo / Educational Mode. Activate a license to unlock.'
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
      if (isFixedTodayLicense) {
        setCurrentDate((prev) => (prev === next ? prev : next));
      } else if (isFreeWorkspace) {
        setCurrentDate((prev) => (isEducationalDateAllowed(prev) ? prev : defaultEducationalDate()));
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
  }, [isFixedTodayLicense, isFreeWorkspace]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      localStorage.setItem('sa_theme', theme);
    } catch {
      // ignore
    }
  }, [theme]);

  useEffect(() => {
    setIsFullscreen(isAppFullscreen());
    return subscribeAppFullscreen(() => {
      setIsFullscreen(isAppFullscreen());
    });
  }, []);

  const toggleFullscreen = useCallback(async () => {
    try {
      if (!isAppFullscreen()) {
        await enterAppFullscreen();
      } else {
        await exitAppFullscreen();
      }
    } catch {
      showToast('Unable to toggle Full Screen in this browser window.');
    }
  }, [showToast]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setShowUserMenu(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const loadCloudBooksForCurrentUser = useCallback(async () => {
    try {
      await ensureUserProfile();
      const list = await fetchUserCompanies();
      setCompanies(list);
      if (list.length > 0) {
        const lastId = localStorage.getItem('ca_last_company_id');
        const picked = list.find((c) => c.id === lastId) || list[0];
        setActiveCompany(picked);
        setPeriodFrom(picked.fyStart);
        setPeriodTo(picked.fyEnd);
        setTabs([{ id: 'tab_overview', screen: 'dashboard', title: 'Dashboard' }]);
        setActiveTabId('tab_overview');
      } else {
        setActiveCompany(null);
        setDataset(EMPTY_DATASET);
        setTabs([{ id: 'tab_company_setup', screen: 'company_form', title: 'Create Company' }]);
        setActiveTabId('tab_company_setup');
      }
    } catch (err) {
      console.error('Failed to load Google Firebase workspace:', err);
      setToast('Unable to load cloud books from Firebase Firestore. Check permissions or connection.');
    }
  }, []);

  useEffect(() => {
    void testConnection();
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    const unsub = onAuthStateChanged(auth, async (u) => {
      if (isActivationInProgress()) {
        return;
      }
      setUser(u);
      setAuthReady(true);
      if (u) {
        try {
          localStorage.removeItem('sa_free_workspace_active');
        } catch {
          // ignore
        }
        setFreeWorkspaceMode(false);

        const isAdminUser = isSuperAdminEmail(u.email || '');
        const adminInWorkspaceMode = (() => {
          try {
            return sessionStorage.getItem('sa_admin_workspace_mode') === '1';
          } catch {
            return false;
          }
        })();

        if (isAdminUser && !adminInWorkspaceMode) {
          setActiveLicense(null);
          setShowSuperAdmin(true);
          void ensureUserProfile().catch(() => {});
          return;
        }

        try {
          if (!isAdminUser) {
            const lic = await validateActiveLicenseForUid(u.uid);
            if (!lic) {
              setActiveLicense(null);
              setBootAuthError('No active license found for this Login ID. Please activate a license first.');
              await signOut(auth).catch(() => {});
              return;
            }
            setBootAuthError('');
            setActiveLicense(lic);
          } else {
            setBootAuthError('');
            setActiveLicense(null);
          }
        } catch (licErr) {
          setActiveLicense(null);
          setBootAuthError(licErr instanceof Error ? licErr.message : 'License validation failed.');
          await signOut(auth).catch(() => {});
          return;
        }

        await loadCloudBooksForCurrentUser();
        ensureAppFullscreenIfPreferred();
      } else {
        try {
          localStorage.removeItem('sa_free_workspace_active');
          sessionStorage.removeItem('sa_admin_workspace_mode');
        } catch {
          // ignore
        }
        setFreeWorkspaceMode(false);
        setActiveLicense(null);
        setCompanies([]);
        setActiveCompany(null);
        setDataset(EMPTY_DATASET);
        setTabs([{ id: 'tab_overview', screen: 'dashboard', title: 'Dashboard' }]);
        setActiveTabId('tab_overview');
      }
    });

    return () => {
      unsub();
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [loadCloudBooksForCurrentUser]);

  const refreshDataset = useCallback(
    async (companyId: string, companyMeta?: Company) => {
      if (!auth.currentUser && isLocalBooksMode) {
        const store = loadFreeWorkspace();
        setDataset(getFreeDataset(store, companyId));
        return;
      }
      setLoadingData(true);
      try {
        let ds = await loadCompanyDataset(companyId);
        if (companyMeta && (ds.groups.length === 0 || ds.voucherTypes.length === 0)) {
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
    [isLocalBooksMode]
  );

  const handleLicenseLogin = useCallback(
    (session: { user: LicensedUserProfile }) => {
      ensureAppFullscreenIfPreferred();
      resetLocalWorkspaceScope();
      setOfflineLicenseMode(false);
      setFreeWorkspaceMode(false);
      setShowSuperAdmin(false);
      setActiveLicense(session.user);
      showToast(`Welcome, ${session.user.customerName}! Cloud Firebase books synced.`);
    },
    [showToast]
  );

  const handleOfflineLicenseLogin = useCallback(
    (session: { user: LicensedUserProfile }) => {
      ensureAppFullscreenIfPreferred();
      setLocalWorkspaceScope({
        storageKey: getOfflineBooksStorageKey(session.user.id),
        ownerId: `offline_${session.user.id}`,
        emptyByDefault: true,
      });
      const store = loadFreeWorkspace();
      const picked = store.companies[0] || null;
      setFreeWorkspaceMode(false);
      setOfflineLicenseMode(true);
      setActiveLicense(session.user);
      setShowSuperAdmin(false);
      setCompanies(store.companies);
      setActiveCompany(picked);
      if (!session.user.allowCustomDates) {
        setCurrentDate(todayIso());
      }
      if (picked) {
        setPeriodFrom(picked.fyStart);
        setPeriodTo(picked.fyEnd);
        setDataset(getFreeDataset(store, picked.id));
        setTabs([{ id: 'tab_overview', screen: 'dashboard', title: 'Dashboard' }]);
        setActiveTabId('tab_overview');
      } else {
        setDataset(EMPTY_DATASET);
        setTabs([{ id: 'tab_company_setup', screen: 'company_form', title: 'Create Company' }]);
        setActiveTabId('tab_company_setup');
      }
      showToast(`Signed in to Offline License (${session.user.customerName}).`);
    },
    [showToast]
  );

  const enterFreeWorkspace = useCallback(() => {
    ensureAppFullscreenIfPreferred();
    resetLocalWorkspaceScope();
    try {
      localStorage.removeItem('sa_free_workspace_active');
    } catch {
      // ignore
    }
    const store = loadFreeWorkspace();
    const picked = store.companies[0] || null;
    setOfflineLicenseMode(false);
    setFreeWorkspaceMode(true);
    setCompanies(store.companies);
    setActiveCompany(picked);
    setCurrentDate(defaultEducationalDate());
    if (picked) {
      setPeriodFrom(picked.fyStart);
      setPeriodTo(picked.fyEnd);
      setDataset(getFreeDataset(store, picked.id));
    } else {
      setDataset(EMPTY_DATASET);
    }
    setTabs([{ id: 'tab_overview', screen: 'dashboard', title: 'Dashboard' }]);
    setActiveTabId('tab_overview');
    showToast(
      `Demo Mode opened: only 1st, 2nd & 31st dates allowed and max ${FREE_DEMO_MAX_VOUCHERS} vouchers.`
    );
  }, [showToast]);

  const exitFreeWorkspace = useCallback(() => {
    resetLocalWorkspaceScope();
    try {
      localStorage.removeItem('sa_free_workspace_active');
    } catch {
      // ignore
    }
    setFreeWorkspaceMode(false);
    setOfflineLicenseMode(false);
    setActiveLicense(null);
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
              return (
                t.masterTab === (opts?.masterTab || 'ledgers') &&
                !opts?.masterAutoNew &&
                (t.multiLedgerMode ?? null) === (opts?.multiLedgerMode ?? null)
              );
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
          multiLedgerMode: opts?.multiLedgerMode,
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
      navigate('voucher_entry', { voucherType: activeTab.voucherType || 'Payment', voucher: null, forceNewTab: true });
    } else {
      navigate('voucher_entry', { voucherType: 'Payment', voucher: null, forceNewTab: true });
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
    if (isFreeWorkspace) {
      showToast('Excel / Report exports are disabled in Demo / Free Workspace. Activate a license to unlock.');
      return;
    }
    window.dispatchEvent(new CustomEvent('sa-export-request'));
    window.dispatchEvent(new CustomEvent('ca-export-request'));
  }, [isFreeWorkspace, showToast]);

  // Global Smart Classic Shortcut System
  useEffect(() => {
    if (!isActiveWorkspace) return;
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
        setShowControlMenu(true);
        return;
      }

      // TallyPrime-style Calculator toggle (Alt+N or Ctrl+N) works from any screen
      if (
        ((e.altKey && !e.ctrlKey && !e.metaKey) || ((e.ctrlKey || e.metaKey) && !e.altKey)) &&
        matchesCharKey(e, 'n') &&
        !e.shiftKey
      ) {
        e.preventDefault();
        e.stopPropagation();
        setShowCalculator((v) => !v);
        return;
      }

      // Close open User dropdown on Escape
      if (showUserMenu && e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setShowUserMenu(false);
        return;
      }

      // Quick return to Dashboard via Alt+0 (outside full-screen voucher entry)
      const inVoucherScreen = activeTab?.screen === 'voucher_entry';
      if (!inVoucherScreen && e.altKey && !e.ctrlKey && !e.metaKey && matchesCharKey(e, '0')) {
        e.preventDefault();
        e.stopPropagation();
        navigate('dashboard');
        return;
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
    isActiveWorkspace,
    navigate,
    openDateModalRestricted,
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
    showUserMenu,
    triggerToolbarExport,
    triggerToolbarNew,
    triggerToolbarPrint,
  ]);

  const statusHints = useMemo(() => {
    if (activeTab?.screen === 'voucher_entry') {
      return `Enter: Next Field · ${shortcuts.saveRecord}/Ctrl+S: Save · F11: Features · F12: Configure · Alt+N: Calc · ${shortcuts.createMaster}: New Master · ${shortcuts.helpGuide}: Help`;
    }
    if (
      activeTab?.screen === 'masters_create' ||
      activeTab?.screen === 'masters_alter' ||
      activeTab?.screen === 'chart_of_accounts'
    ) {
      return `↑/↓: Select · Enter/${shortcuts.openSelected}: Edit · F11: Features · F12: Configure · Alt+N: Calc · ${shortcuts.focusSearch}: Search · ${shortcuts.helpGuide}: Help`;
    }
    if (activeTab?.screen === 'day_book' || activeTab?.screen?.startsWith('report_')) {
      return `↑/↓: Select · Enter/${shortcuts.openSelected}: Open · F11: Features · F12: Configure · Alt+N: Calc · ${shortcuts.printView}: Print · ${shortcuts.exportExcel}: Excel`;
    }
    return `F11: Features (GST/Stock/Payroll) · F12: Configure (Settings) · Alt+N: Calculator · Alt+Q: Menu · ${shortcuts.commandPalette}: Search · ${shortcuts.helpGuide}: Help`;
  }, [activeTab?.screen, shortcuts]);

  if (showSuperAdmin) {
    return (
      <SuperAdminPanel
        initialNotice={superAdminLaunch.notice || ''}
        initialAuthMode={superAdminLaunch.authMode || 'signin'}
        onOpenWorkspace={() => {
          try {
            sessionStorage.setItem('sa_admin_workspace_mode', '1');
          } catch {
            // ignore
          }
          setShowSuperAdmin(false);
          setSuperAdminLaunch({});
          void loadCloudBooksForCurrentUser();
        }}
        onBack={() => {
          try {
            sessionStorage.removeItem('sa_admin_workspace_mode');
          } catch {
            // ignore
          }
          setShowSuperAdmin(false);
          setSuperAdminLaunch({});
        }}
      />
    );
  }

  if (!authReady && !freeWorkspaceMode && !offlineLicenseMode) {
    return <SplashScreen subtitle="Initializing Smart Classic Workspace..." />;
  }

  if (!isActiveWorkspace) {
    return (
      <LoginScreen
        initialError={bootAuthError}
        onClearInitialError={() => setBootAuthError('')}
        onStartFreeWorkspace={enterFreeWorkspace}
        onLicenseLogin={(session) => {
          handleLicenseLogin(session);
        }}
        onOfflineLicenseLogin={(session) => {
          handleOfflineLicenseLogin(session);
        }}
        onOpenSuperAdmin={(opts) => {
          try {
            sessionStorage.removeItem('sa_admin_workspace_mode');
          } catch {
            // ignore
          }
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
      if (isFreeWorkspace && !editId && companies.length >= FREE_DEMO_MAX_COMPANIES) {
        showToast(
          `Demo limit reached: Free Workspace allows ${FREE_DEMO_MAX_COMPANIES} company only. Activate a license for multi-company access.`
        );
        return;
      }
      if (!editId && activeLicense && companies.length >= activeLicense.maxCompanies) {
        showToast(
          `Company limit reached (${activeLicense.maxCompanies}) for ${activeLicense.planName} plan.`
        );
        return;
      }
      if (isLocalBooksMode) {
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
    if (isLocalBooksMode) {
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

  const handleSaveMaster = async (
    subCol: string,
    data: Record<string, unknown>,
    label: string,
    options?: { skipRefresh?: boolean }
  ) => {
    if (!activeCompany) throw new Error('No active company');
    if (isLocalBooksMode) {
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
    if (!options?.skipRefresh) {
      await refreshDataset(activeCompany.id);
    }
    return id;
  };

  const handleDeleteMaster = async (
    subCol: string,
    id: string,
    label: string,
    options?: { skipRefresh?: boolean }
  ) => {
    if (!activeCompany) return;
    if (isLocalBooksMode) {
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
    if (!options?.skipRefresh) {
      await refreshDataset(activeCompany.id);
    }
  };

  const handleSaveVoucher = async (
    payload: Omit<Voucher, 'id' | 'companyId' | 'createdBy' | 'createdAt' | 'updatedAt'> & { id?: string },
    autoCfg?: { voucherTypeId: string; prefix: string; minNextNumber?: number },
    options?: { skipRefresh?: boolean }
  ) => {
    if (!activeCompany) throw new Error('No active company');
    if (isFreeWorkspace) {
      if (!isEducationalDateAllowed(payload.date)) {
        throw new Error(
          'Demo / Educational Mode allows dates only on 1st, 2nd, or 31st of a month (3rd–30th locked). Activate a license for daily billing.'
        );
      }
      if (!payload.id && dataset.vouchers.length >= FREE_DEMO_MAX_VOUCHERS) {
        throw new Error(
          `Demo limit reached: Free Workspace allows maximum ${FREE_DEMO_MAX_VOUCHERS} vouchers. Activate a license for unlimited entries.`
        );
      }
    }
    const safePayload = isFixedTodayLicense ? { ...payload, date: liveTodayDate } : payload;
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
        if (isLocalBooksMode) {
          saveFreeMaster(activeCompany.id, 'ledgers', ledgerData);
        } else {
          await saveRecord(activeCompany.id, 'ledgers', ledgerData);
        }
        existingIds.add(entry.ledgerId);
      }
    }
    const beforeVoucher = safePayload.id
      ? dataset.vouchers.find((v) => v.id === safePayload.id) || null
      : null;
    const logUserName =
      activeLicense?.customerName ||
      user?.displayName ||
      user?.email ||
      (isFreeWorkspace ? 'Free Workspace' : 'User');
    const logUserEmail = user?.email || activeLicense?.contactEmail || '';
    const emitEditLog = (savedVch: Voucher) => {
      let action: EditLogAction = beforeVoucher ? 'ALTER' : 'CREATE';
      if (beforeVoucher && !beforeVoucher.isCancelled && savedVch.isCancelled) {
        action = 'CANCEL';
      } else if (beforeVoucher && beforeVoucher.isCancelled && !savedVch.isCancelled) {
        action = 'RESTORE';
      }
      recordVoucherEditLog({
        companyId: activeCompany.id,
        currencySymbol: activeCompany.currencySymbol,
        action,
        before: beforeVoucher,
        after: savedVch,
        userName: logUserName,
        userEmail: logUserEmail,
      });
    };

    if (isLocalBooksMode) {
      const res = saveFreeVoucher(activeCompany.id, safePayload, autoCfg);
      emitEditLog(res.saved);
      setDataset(res.dataset);
      return res.saved;
    }
    const saved = await saveVoucherAtomic(activeCompany.id, safePayload, autoCfg);
    emitEditLog(saved);
    if (!options?.skipRefresh) {
      await refreshDataset(activeCompany.id);
    }
    return saved;
  };

  const handleDeleteVoucher = async (v: Voucher, options?: { skipRefresh?: boolean }) => {
    if (!activeCompany) return;
    const logUserName =
      activeLicense?.customerName ||
      user?.displayName ||
      user?.email ||
      (isFreeWorkspace ? 'Free Workspace' : 'User');
    const logUserEmail = user?.email || activeLicense?.contactEmail || '';
    const logDelete = () =>
      recordVoucherEditLog({
        companyId: activeCompany.id,
        currencySymbol: activeCompany.currencySymbol,
        action: 'DELETE',
        before: v,
        after: null,
        userName: logUserName,
        userEmail: logUserEmail,
      });

    if (isLocalBooksMode) {
      const nextDs = deleteFreeMaster(activeCompany.id, 'vouchers', v.id, {
        entityType: v.voucherType,
        summary: `Deleted ${v.voucherType} #${v.voucherNo}`,
      });
      logDelete();
      setDataset(nextDs);
      showToast(`Deleted ${v.voucherType} #${v.voucherNo}.`);
      return;
    }
    await deleteRecord(activeCompany.id, 'vouchers', v.id, {
      entityType: v.voucherType,
      summary: `Deleted ${v.voucherType} #${v.voucherNo}`,
    });
    logDelete();
    if (!options?.skipRefresh) {
      await refreshDataset(activeCompany.id);
    }
    showToast(`Deleted ${v.voucherType} #${v.voucherNo}.`);
  };

  const handleSavePayroll = async (
    rec: Omit<PayrollRecord, 'companyId' | 'createdBy' | 'createdAt' | 'updatedAt'>,
    options?: { skipRefresh?: boolean }
  ) => {
    if (!activeCompany) return;
    const payrollDate = isFixedTodayLicense
      ? liveTodayDate
      : isFreeWorkspace && !isEducationalDateAllowed(rec.date)
        ? defaultEducationalDate()
        : rec.date;
    const safeRec = { ...rec, date: payrollDate };
    if (isLocalBooksMode) {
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
    const existingAccrual = dataset.vouchers.some(
      (v) => v.voucherType === 'Journal' && v.voucherNo === rec.voucherNo
    );
    if (salExp && salPay && !existingAccrual) {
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
      const dedParts: string[] = [];
      if (rec.pfPaise > 0) dedParts.push(`PF ${(rec.pfPaise / 100).toFixed(2)}`);
      if (rec.esiPaise > 0) dedParts.push(`ESI ${(rec.esiPaise / 100).toFixed(2)}`);
      if (rec.ptPaise > 0) dedParts.push(`PT ${(rec.ptPaise / 100).toFixed(2)}`);
      if (rec.tdsPaise > 0) dedParts.push(`TDS ${(rec.tdsPaise / 100).toFixed(2)}`);
      if (rec.otherDeductionPaise > 0) dedParts.push(`Adv/Oth ${(rec.otherDeductionPaise / 100).toFixed(2)}`);
      const journalPayload = {
        voucherType: 'Journal' as const,
        voucherNo: rec.voucherNo,
        date: payrollDate,
        mode: 'accounting' as const,
        entries,
        totalDebitPaise: rec.grossPaise,
        totalCreditPaise: rec.grossPaise,
        narration: `Monthly salary posted for ${rec.employeeName} (${rec.month}) · Days ${rec.daysPresent}/${rec.totalDays}${dedParts.length ? ` · Ded: ${dedParts.join(', ')}` : ''} · Net ${(rec.netPayPaise / 100).toFixed(2)}`,
      };
      await handleSaveVoucher(journalPayload, undefined, { skipRefresh: true });
    }
    if (!options?.skipRefresh) {
      await refreshDataset(activeCompany.id);
    }
  };

  const activeVoucherCtx =
    activeTab?.screen === 'voucher_entry' ? voucherInspectorMap[activeTab.id] || null : null;

  const activeSectionKey = activeTab
    ? getSectionForScreen(activeTab.screen, {
        voucherType: activeTab.voucherType,
        registerType: activeTab.registerType,
        reportTab: activeTab.reportTab,
        masterTab: activeTab.masterTab,
      })
    : 'home';

  const isVoucherFullScreen = activeTab?.screen === 'voucher_entry';

  return (
    <div className="sa-app-shell h-[100dvh] w-screen flex flex-col overflow-hidden bg-[var(--sa-bg)] text-[var(--sa-text)]">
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
                  ? 'Period locked in Demo / Educational Mode'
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
            onClick={() => setShowCalculator((v) => !v)}
            className={`h-7 px-2.5 rounded-[2px] border inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-white cursor-pointer whitespace-nowrap shrink-0 ${
              showCalculator
                ? 'bg-[var(--sa-accent)] border-white/25'
                : 'bg-white/10 hover:bg-white/20 border-white/15'
            }`}
            title="Calculator (Alt+N / Ctrl+N)"
          >
            <Calculator className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Calc</span>
          </button>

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

          <button
            type="button"
            onClick={() => setShowHelpModal(true)}
            className="h-7 w-7 rounded-[2px] hover:bg-white/15 inline-flex items-center justify-center text-white/90 cursor-pointer shrink-0"
            title={`Help & Keyboard Shortcuts (${shortcuts.helpGuide})`}
            aria-label="Help & Keyboard Shortcuts"
          >
            <HelpCircle className="w-3.5 h-3.5" />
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
                  : (activeLicense?.customerName || user?.displayName || user?.email || 'U')
                      .slice(0, 1)
                      .toUpperCase()}
              </span>
              <ChevronDown className="w-3.5 h-3.5 text-white/75 shrink-0" />
            </button>
            {showUserMenu && (
              <div data-sa-top-dropdown="true" className="absolute right-0 mt-1 w-60 rounded-[3px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] text-[var(--sa-text)] shadow-md py-1 z-50">
                <div className="px-3 py-2 border-b border-[var(--sa-border)]">
                  <div className="text-[13.5px] font-bold truncate">
                    {isFreeWorkspace
                      ? 'Free Workspace'
                      : activeLicense
                        ? activeLicense.customerName
                        : user?.displayName || 'Account User'}
                  </div>
                  <div className="text-[12px] text-[var(--sa-muted)] truncate">
                    {isFreeWorkspace
                      ? `Demo · 1/2/31 Dates · Max ${FREE_DEMO_MAX_VOUCHERS} Vch`
                      : offlineLicenseMode && activeLicense
                        ? `Offline · ${activeLicense.planName}`
                        : activeLicense
                          ? `ID: ${activeLicense.userId} · ${activeLicense.planName}`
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
                    <span>{isFixedTodayLicense ? 'Voucher Date (Locked)' : isFreeWorkspace ? 'Demo Date (1/2/31)' : 'Voucher Date'}</span>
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
                  data-fullscreen-toggle="true"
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
                {user && isSuperAdminEmail(user.email || '') && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowUserMenu(false);
                      try {
                        sessionStorage.removeItem('sa_admin_workspace_mode');
                      } catch {
                        // ignore
                      }
                      setShowSuperAdmin(true);
                    }}
                    className="w-full px-3 py-1.5 text-left text-[13.5px] font-semibold text-[var(--sa-accent-text)] hover:bg-[var(--sa-select-bg)] cursor-pointer"
                  >
                    Super Admin Panel
                  </button>
                )}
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
            <span className="text-[var(--sa-muted)] capitalize shrink-0">{activeSectionKey}</span>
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
                      onToggleCalculator={() => setShowCalculator((v) => !v)}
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
                        if (isLocalBooksMode) {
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

                  {!activeCompany &&
                    tab.screen !== 'companies' &&
                    tab.screen !== 'company_form' &&
                    tab.screen !== 'settings' &&
                    tab.screen !== 'company_config' && (
                      <div className="h-full w-full flex items-center justify-center p-6 bg-[var(--sa-bg)]">
                        <div className="sa-card max-w-md w-full p-6 text-center space-y-4">
                          <h2 className="font-display text-lg font-bold text-[var(--sa-text)]">
                            No Company Selected
                          </h2>
                          <p className="text-[13.5px] text-[var(--sa-muted)]">
                            Select an existing company or create a new company workspace to continue.
                          </p>
                          <div className="flex items-center justify-center gap-2.5">
                            <button
                              type="button"
                              onClick={() => navigate('companies')}
                              className="sa-btn"
                            >
                              Open Companies
                            </button>
                            <button
                              type="button"
                              onClick={() => navigate('company_form', { companyEditId: null, forceNewTab: true })}
                              className="sa-btn-primary"
                            >
                              Create Company
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                  {tab.screen === 'company_users' && activeCompany && (
                    <CompanyUsersScreen
                      company={activeCompany}
                      members={dataset.members}
                      onSaveMember={async (m, addUid) => {
                        if (isLocalBooksMode) {
                          showToast(
                            offlineLicenseMode
                              ? 'Multi-user team sync requires an online cloud license.'
                              : 'Activate a license to add multi-user team members.'
                          );
                          return;
                        }
                        await saveCompanyMember(activeCompany.id, m);
                        if (addUid && !activeCompany.memberUids.includes(m.uid) && activeCompany.memberUids.length < 25) {
                          const nextUids = [...activeCompany.memberUids, m.uid];
                          await updateCompanyRecord(activeCompany.id, { memberUids: nextUids });
                          const updatedCo = { ...activeCompany, memberUids: nextUids };
                          setActiveCompany(updatedCo);
                          setCompanies((prev) =>
                            prev.map((c) => (c.id === activeCompany.id ? updatedCo : c))
                          );
                        }
                        await refreshDataset(activeCompany.id);
                      }}
                      onDeleteMember={async (uid) => {
                        if (isLocalBooksMode) return;
                        await deleteCompanyMember(activeCompany.id, uid);
                        if (uid !== activeCompany.ownerId && activeCompany.memberUids.includes(uid)) {
                          const nextUids = activeCompany.memberUids.filter((id) => id !== uid);
                          await updateCompanyRecord(activeCompany.id, { memberUids: nextUids });
                          const updatedCo = { ...activeCompany, memberUids: nextUids };
                          setActiveCompany(updatedCo);
                          setCompanies((prev) =>
                            prev.map((c) => (c.id === activeCompany.id ? updatedCo : c))
                          );
                        }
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
                        initialMultiLedgerMode={tab.multiLedgerMode}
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
                      currentDate={isFixedTodayLicense ? liveTodayDate : currentDate}
                      restrictDateChange={isFixedTodayLicense}
                      educationalDateOnly={isFreeWorkspace}
                      demoWatermark={isFreeWorkspace}
                      initialBankLedgerId={tab.ledgerId}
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
                            date: isFixedTodayLicense
                              ? liveTodayDate
                              : isFreeWorkspace
                                ? isEducationalDateAllowed(v.date)
                                  ? v.date
                                  : currentDate
                                : v.date,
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
                      key={activeCompany.id}
                      isActive={isTabActive}
                      company={activeCompany}
                      dataset={dataset}
                      onSaveVoucherDate={async (v, bankDate) => {
                        await handleSaveVoucher({
                          ...v,
                          reconciledBankDate: bankDate,
                        });
                      }}
                      onBack={() => closeTab(tab.id)}
                    />
                  )}

                  {tab.screen === 'einvoice_eway' && activeCompany && (
                    <EInvoiceEWayScreen
                      key={activeCompany.id}
                      isActive={isTabActive}
                      company={activeCompany}
                      dataset={dataset}
                      periodFrom={periodFrom}
                      periodTo={periodTo}
                      onSaveVoucher={async (v) => {
                        await handleSaveVoucher(v);
                      }}
                      onOpenVoucher={(v) =>
                        navigate('voucher_entry', { voucherType: v.voucherType, voucher: v })
                      }
                      onNotify={showToast}
                      onBack={() => closeTab(tab.id)}
                    />
                  )}

                  {tab.screen === 'report_gstr2b' && activeCompany && (
                    <Gstr2bReconciliationScreen
                      key={activeCompany.id}
                      company={activeCompany}
                      dataset={dataset}
                      periodFrom={periodFrom}
                      periodTo={periodTo}
                      onOpenVoucher={(v) =>
                        navigate('voucher_entry', { voucherType: v.voucherType, voucher: v })
                      }
                      onNotify={showToast}
                      onBack={() => closeTab(tab.id)}
                    />
                  )}

                  {tab.screen === 'party_cashflow' && activeCompany && (
                    <PartyCashflowScreen
                      key={activeCompany.id}
                      company={activeCompany}
                      dataset={dataset}
                      periodTo={periodTo}
                      onOpenLedger={(ledgerId) => navigate('report_ledger', { ledgerId })}
                      onNotify={showToast}
                      onBack={() => closeTab(tab.id)}
                    />
                  )}

                  {tab.screen === 'banking_cheques' && activeCompany && (
                    <BankingToolsScreen
                      key={activeCompany.id}
                      company={activeCompany}
                      dataset={dataset}
                      initialTab={
                        (tab.reportTab as
                          | 'cheque_print'
                          | 'cheque_register'
                          | 'pdc_register'
                          | 'deposit_slip'
                          | 'payment_advice'
                          | undefined) || 'cheque_print'
                      }
                      onSaveVoucher={async (v) => {
                        await handleSaveVoucher(v);
                      }}
                      onSaveLedger={async (ledger) => {
                        await handleSaveMaster('ledgers', ledger as unknown as Record<string, unknown>, ledger.name);
                      }}
                      onOpenVoucher={(v) =>
                        navigate('voucher_entry', { voucherType: v.voucherType, voucher: v })
                      }
                      onCreatePaymentVoucher={(bankLedgerId) =>
                        navigate('voucher_entry', {
                          voucherType: 'Payment',
                          voucher: null,
                          ledgerId: bankLedgerId,
                          forceNewTab: true,
                        })
                      }
                      onNotify={showToast}
                      onBack={() => closeTab(tab.id)}
                    />
                  )}

                  {tab.screen === 'inventory_assets' && activeCompany && (
                    <InventoryAssetsScreen
                      key={activeCompany.id}
                      company={activeCompany}
                      dataset={dataset}
                      periodFrom={periodFrom}
                      periodTo={periodTo}
                      onSaveVoucher={async (v) => {
                        await handleSaveVoucher(v);
                      }}
                      onNotify={showToast}
                      onBack={() => closeTab(tab.id)}
                    />
                  )}

                  {tab.screen === 'automation_tools' && activeCompany && (
                    <AutomationToolsScreen
                      key={activeCompany.id}
                      company={activeCompany}
                      dataset={dataset}
                      periodFrom={periodFrom}
                      periodTo={periodTo}
                      onSaveVoucher={async (v) => {
                        await handleSaveVoucher(v);
                      }}
                      onLogBackup={async (fileName) => {
                        await handleSaveMaster(
                          'backups',
                          {
                            fileName,
                            timestampIso: new Date().toISOString(),
                            ledgerCount: dataset.ledgers.length,
                            voucherCount: dataset.vouchers.length,
                          },
                          fileName
                        );
                      }}
                      onNotify={showToast}
                      onBack={() => closeTab(tab.id)}
                    />
                  )}

                  {tab.screen === 'payroll_entry' && activeCompany && (
                    <TallyPayrollScreen
                      key={activeCompany.id}
                      isActive={isTabActive}
                      company={activeCompany}
                      dataset={dataset}
                      onSavePayroll={handleSavePayroll}
                      onSaveMaster={handleSaveMaster}
                      onDeleteMaster={handleDeleteMaster}
                      onSaveVoucher={handleSaveVoucher}
                      onDeleteVoucher={handleDeleteVoucher}
                      onNavigate={navigate}
                      onBack={() => closeTab(tab.id)}
                    />
                  )}

                  {tab.screen === 'import_export' && activeCompany && (
                    <ImportExportScreen
                      key={activeCompany.id}
                      isActive={isTabActive}
                      company={activeCompany}
                      dataset={dataset}
                      demoRestricted={isFreeWorkspace}
                      onSaveMaster={handleSaveMaster}
                      onBack={() => closeTab(tab.id)}
                    />
                  )}

                  {tab.screen === 'backup_restore' && activeCompany && (
                    <BackupRestoreScreen
                      key={activeCompany.id}
                      isActive={isTabActive}
                      company={activeCompany}
                      dataset={dataset}
                      demoRestricted={isFreeWorkspace}
                      onLogBackup={async (fileName) => {
                        await handleSaveMaster('backups', {
                          fileName,
                          timestampIso: new Date().toISOString(),
                          ledgerCount: dataset.ledgers.length,
                          voucherCount: dataset.vouchers.length,
                        }, fileName);
                      }}
                      onRestoreBackup={async (payload) => {
                        if (isLocalBooksMode) {
                          showToast(
                            offlineLicenseMode
                              ? 'Cloud backup restore requires an online license session.'
                              : 'Activate a license to restore full cloud backups.'
                          );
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
                      key={activeCompany.id}
                      isActive={isTabActive}
                      company={activeCompany}
                      dataset={dataset}
                      onBack={() => closeTab(tab.id)}
                    />
                  )}

                  {tab.screen === 'exception_audit' && activeCompany && (
                    <ExceptionAuditScreen
                      key={activeCompany.id}
                      company={activeCompany}
                      dataset={dataset}
                      fromDate={periodFrom}
                      toDate={periodTo}
                      onNavigate={navigate}
                      onOpenVoucher={(v) =>
                        navigate('voucher_entry', { voucherType: v.voucherType, voucher: v, forceNewTab: true })
                      }
                      onBack={() => closeTab(tab.id)}
                    />
                  )}

                  {tab.screen === 'advanced_inventory' && activeCompany && (
                    <AdvancedInventoryScreen
                      key={activeCompany.id}
                      company={activeCompany}
                      dataset={dataset}
                      fromDate={periodFrom}
                      toDate={periodTo}
                      onNavigate={navigate}
                      onOpenVoucher={(v) =>
                        navigate('voucher_entry', { voucherType: v.voucherType, voucher: v, forceNewTab: true })
                      }
                      onBack={() => closeTab(tab.id)}
                    />
                  )}

                  {tab.screen === 'power_reports' && activeCompany && (
                    <PowerReportsScreen
                      key={activeCompany.id}
                      company={activeCompany}
                      dataset={dataset}
                      companies={companies}
                      fromDate={periodFrom}
                      toDate={periodTo}
                      onLoadCompanyDataset={async (companyId) => {
                        if (!auth.currentUser && isLocalBooksMode) {
                          return getFreeDataset(loadFreeWorkspace(), companyId);
                        }
                        return loadCompanyDataset(companyId);
                      }}
                      onBack={() => closeTab(tab.id)}
                    />
                  )}

                  {tab.screen === 'statutory_utilities' && activeCompany && (
                    <StatutoryUtilitiesScreen
                      key={activeCompany.id}
                      company={activeCompany}
                      dataset={dataset}
                      fromDate={periodFrom}
                      toDate={periodTo}
                      onOpenVoucher={(v) =>
                        navigate('voucher_entry', { voucherType: v.voucherType, voucher: v, forceNewTab: true })
                      }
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
                        if (isLocalBooksMode) {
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
                      onBack={() => closeTab(tab.id)}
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
              ? `Demo Mode · 1/2/31 Dates · ${dataset.vouchers.length}/${FREE_DEMO_MAX_VOUCHERS} Vouchers`
              : offlineLicenseMode && activeLicense
                ? `Offline License (${activeLicense.planName})`
                : activeLicense
                  ? `Cloud Sync (${activeLicense.planName})`
                  : isOnline
                    ? 'Firebase Synced'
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
          educationalModeOnly={isFreeWorkspace}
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
            setFreeWorkspaceMode(false);
            setOfflineLicenseMode(false);
            resetLocalWorkspaceScope();
            setActiveLicense(null);
            try {
              sessionStorage.removeItem('sa_admin_workspace_mode');
            } catch {
              // ignore
            }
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
        demoWatermark={isFreeWorkspace}
      />

      <CalculatorPanel
        open={showCalculator}
        onClose={() => setShowCalculator(false)}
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
