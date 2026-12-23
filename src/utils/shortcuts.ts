/**
 * Smart Classic Workspace Keyboard Shortcut Registry
 * Supports customizable ERP bindings stored in localStorage.
 */

export type ShortcutId =
  | 'commandPalette'
  | 'createNew'
  | 'saveRecord'
  | 'editRecord'
  | 'printView'
  | 'focusSearch'
  | 'exportExcel'
  | 'salesVoucher'
  | 'purchaseVoucher'
  | 'paymentVoucher'
  | 'receiptVoucher'
  | 'journalVoucher'
  | 'contraVoucher'
  | 'openLedgers'
  | 'openReports'
  | 'selectCompany'
  | 'changeDate'
  | 'changePeriod'
  | 'openBanking'
  | 'openInventory'
  | 'navOverview'
  | 'navAccounting'
  | 'navSales'
  | 'navPurchases'
  | 'navBanking'
  | 'navInventory'
  | 'navReports';

export type ShortcutMap = Record<ShortcutId, string>;

export const SHORTCUT_STORAGE_KEY = 'sa_shortcuts_v2';

export const DEFAULT_SHORTCUTS: ShortcutMap = {
  commandPalette: 'Ctrl+K',
  createNew: 'Ctrl+N',
  saveRecord: 'Ctrl+S',
  editRecord: 'Ctrl+E',
  printView: 'Ctrl+P',
  focusSearch: 'Ctrl+F',
  exportExcel: 'Ctrl+Shift+E',
  salesVoucher: 'Alt+S',
  purchaseVoucher: 'Alt+P',
  paymentVoucher: 'Alt+Y',
  receiptVoucher: 'Alt+R',
  journalVoucher: 'Alt+J',
  contraVoucher: 'Alt+T',
  openLedgers: 'Alt+L',
  openReports: 'Alt+O',
  selectCompany: 'Alt+C',
  changeDate: 'Alt+D',
  changePeriod: 'Alt+M',
  openBanking: 'Ctrl+B',
  openInventory: 'Ctrl+I',
  navOverview: 'Alt+1',
  navAccounting: 'Alt+2',
  navSales: 'Alt+3',
  navPurchases: 'Alt+4',
  navBanking: 'Alt+5',
  navInventory: 'Alt+6',
  navReports: 'Alt+7',
};

export const SHORTCUT_META: {
  id: ShortcutId;
  label: string;
  category: 'Workspace' | 'Transactions' | 'Masters & Company' | 'Navigation';
}[] = [
  { id: 'commandPalette', label: 'Open Global Command Search', category: 'Workspace' },
  { id: 'createNew', label: 'Create New Record (Context-Aware)', category: 'Workspace' },
  { id: 'saveRecord', label: 'Save Active Form / Voucher', category: 'Workspace' },
  { id: 'editRecord', label: 'Edit Selected Record', category: 'Workspace' },
  { id: 'focusSearch', label: 'Search / Filter Current Screen', category: 'Workspace' },
  { id: 'printView', label: 'Print / Formal Document Preview', category: 'Workspace' },
  { id: 'exportExcel', label: 'Export Current View to Excel', category: 'Workspace' },
  { id: 'salesVoucher', label: 'Sales Invoice Entry', category: 'Transactions' },
  { id: 'purchaseVoucher', label: 'Purchase Invoice Entry', category: 'Transactions' },
  { id: 'paymentVoucher', label: 'Payment Entry', category: 'Transactions' },
  { id: 'receiptVoucher', label: 'Receipt Entry', category: 'Transactions' },
  { id: 'journalVoucher', label: 'Journal Entry', category: 'Transactions' },
  { id: 'contraVoucher', label: 'Contra Entry', category: 'Transactions' },
  { id: 'openLedgers', label: 'Open Ledger Masters', category: 'Masters & Company' },
  { id: 'selectCompany', label: 'Select / Switch Company', category: 'Masters & Company' },
  { id: 'changeDate', label: 'Change Active Voucher Date', category: 'Masters & Company' },
  { id: 'changePeriod', label: 'Change Accounting Period', category: 'Masters & Company' },
  { id: 'openReports', label: 'Open Trial Balance / Reports', category: 'Navigation' },
  { id: 'openBanking', label: 'Open Banking Workspace', category: 'Navigation' },
  { id: 'openInventory', label: 'Open Stock Summary', category: 'Navigation' },
  { id: 'navOverview', label: 'Switch to Dashboard', category: 'Navigation' },
  { id: 'navAccounting', label: 'Switch to Day Book / Accounting', category: 'Navigation' },
  { id: 'navSales', label: 'Switch to Sales Register', category: 'Navigation' },
  { id: 'navPurchases', label: 'Switch to Purchase Register', category: 'Navigation' },
  { id: 'navBanking', label: 'Switch to Bank Reconciliation', category: 'Navigation' },
  { id: 'navInventory', label: 'Switch to Inventory Masters', category: 'Navigation' },
  { id: 'navReports', label: 'Switch to Reports Hub', category: 'Navigation' },
];

export function loadShortcuts(): ShortcutMap {
  try {
    const raw = localStorage.getItem(SHORTCUT_STORAGE_KEY) || localStorage.getItem('sa_shortcuts_v1');
    if (!raw) return { ...DEFAULT_SHORTCUTS };
    const parsed = JSON.parse(raw) as Partial<ShortcutMap>;
    return { ...DEFAULT_SHORTCUTS, ...parsed };
  } catch {
    return { ...DEFAULT_SHORTCUTS };
  }
}

export function saveShortcuts(map: ShortcutMap): void {
  try {
    localStorage.setItem(SHORTCUT_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage failures
  }
}

export function resetShortcuts(): ShortcutMap {
  try {
    localStorage.removeItem(SHORTCUT_STORAGE_KEY);
    localStorage.removeItem('sa_shortcuts_v1');
  } catch {
    // ignore
  }
  return { ...DEFAULT_SHORTCUTS };
}

function normalizeKeyLabel(key: string, code?: string): string {
  if (code && code.startsWith('Digit') && code.length === 6) return code.slice(5);
  if (code && code.startsWith('Key') && code.length === 4) return code.slice(3).toUpperCase();
  if (key === ' ') return 'Space';
  if (/^F([1-9]|1[0-2])$/i.test(key)) return key.toUpperCase();
  if (key.length === 1) return key.toUpperCase();
  return key;
}

export function eventToShortcutString(e: KeyboardEvent): string | null {
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return null;
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  const k = normalizeKeyLabel(e.key, e.code);
  const isFnKey = /^F([1-9]|1[0-2])$/.test(k);
  if (parts.length === 0 && !isFnKey) return null;
  parts.push(k);
  return parts.join('+');
}

export function matchesShortcut(e: KeyboardEvent, binding: string | undefined): boolean {
  if (!binding) return false;
  const tokens = binding.split('+').map((t) => t.trim().toLowerCase());
  const reqCtrl = tokens.includes('ctrl');
  const reqAlt = tokens.includes('alt');
  const reqShift = tokens.includes('shift');
  const mainKey = tokens.find((t) => t !== 'ctrl' && t !== 'alt' && t !== 'shift');
  if (!mainKey) return false;

  const hasCtrl = e.ctrlKey || e.metaKey;
  if (hasCtrl !== reqCtrl) return false;
  if (e.altKey !== reqAlt) return false;
  if (e.shiftKey !== reqShift) return false;

  const pressed = normalizeKeyLabel(e.key, e.code).toLowerCase();
  return pressed === mainKey;
}
