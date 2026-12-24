import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, CornerDownLeft, Search, X } from 'lucide-react';
import type { ScreenId, VoucherKind } from '../types/accounting';
import type { NavOptions } from '../types/workspace';
import { matchesCharKey } from '../utils/keyboard';

export interface ControlMenuActionCallbacks {
  onNavigate: (screen: ScreenId, opts?: NavOptions) => void;
  onOpenVoucher: (kind: VoucherKind) => void;
  onOpenOtherVouchers: () => void;
  onOpenDateModal: () => void;
  onOpenPeriodModal: () => void;
  onOpenCommandPalette: () => void;
  onOpenHelp: () => void;
}

interface MenuLeaf {
  id: string;
  label: string;
  hotkey: string;
  shortcut?: string;
  section?: string;
  keywords?: string;
  run: (cb: ControlMenuActionCallbacks) => void;
}

interface MenuGroup {
  id: string;
  label: string;
  hotkey: string;
  section?: string;
  subtitle?: string;
  children: MenuLeaf[];
}

type MenuNode = MenuLeaf | MenuGroup;

function isMenuGroup(node: MenuNode): node is MenuGroup {
  return 'children' in node;
}

const CONTROL_MENU_TREE: MenuNode[] = [
  // MASTERS
  {
    id: 'create_master',
    label: 'Create Master',
    hotkey: 'c',
    section: 'Masters',
    subtitle: 'Ledgers, Groups, Stock, Units, Godowns, Employees',
    children: [
      { id: 'cm_ledger', label: 'Ledger', hotkey: 'l', section: 'Accounting', keywords: 'account party customer supplier bank cash', run: (cb) => cb.onNavigate('masters_create', { masterTab: 'ledgers', masterAutoNew: true }) },
      { id: 'cm_group', label: 'Account Group', hotkey: 'g', section: 'Accounting', keywords: 'ledger group parent', run: (cb) => cb.onNavigate('masters_create', { masterTab: 'groups', masterAutoNew: true }) },
      { id: 'cm_cc', label: 'Cost Centre', hotkey: 'c', section: 'Accounting', keywords: 'branch department project', run: (cb) => cb.onNavigate('masters_create', { masterTab: 'costCentres', masterAutoNew: true }) },
      { id: 'cm_budget', label: 'Budget', hotkey: 'b', section: 'Accounting', run: (cb) => cb.onNavigate('masters_create', { masterTab: 'budgets', masterAutoNew: true }) },
      { id: 'cm_vtype', label: 'Voucher Type', hotkey: 'v', section: 'Accounting', run: (cb) => cb.onNavigate('masters_create', { masterTab: 'voucherTypes', masterAutoNew: true }) },
      { id: 'cm_item', label: 'Stock Item', hotkey: 'i', section: 'Inventory', keywords: 'product sku barcode hsn', run: (cb) => cb.onNavigate('masters_create', { masterTab: 'stockItems', masterAutoNew: true }) },
      { id: 'cm_sgroup', label: 'Stock Group', hotkey: 's', section: 'Inventory', run: (cb) => cb.onNavigate('masters_create', { masterTab: 'stockGroups', masterAutoNew: true }) },
      { id: 'cm_unit', label: 'Unit of Measure', hotkey: 'u', section: 'Inventory', keywords: 'pcs kg box qty', run: (cb) => cb.onNavigate('masters_create', { masterTab: 'units', masterAutoNew: true }) },
      { id: 'cm_godown', label: 'Godown / Warehouse', hotkey: 'w', section: 'Inventory', keywords: 'location store', run: (cb) => cb.onNavigate('masters_create', { masterTab: 'godowns', masterAutoNew: true }) },
      { id: 'cm_emp', label: 'Employee (Payroll)', hotkey: 'e', section: 'Payroll & Tax', run: (cb) => cb.onNavigate('masters_create', { masterTab: 'employees', masterAutoNew: true }) },
      { id: 'cm_payhead', label: 'Pay Head', hotkey: 'p', section: 'Payroll & Tax', run: (cb) => cb.onNavigate('masters_create', { masterTab: 'payHeads', masterAutoNew: true }) },
      { id: 'cm_tds', label: 'Tax / TDS Section', hotkey: 't', section: 'Payroll & Tax', run: (cb) => cb.onNavigate('masters_create', { masterTab: 'tdsSections', masterAutoNew: true }) },
    ],
  },
  {
    id: 'alter_master',
    label: 'Alter / View Masters',
    hotkey: 'a',
    section: 'Masters',
    subtitle: 'Chart of Accounts & edit existing records',
    children: [
      { id: 'am_coa', label: 'Chart of Accounts', hotkey: 'h', section: 'Overview', keywords: 'hierarchy tree coa', run: (cb) => cb.onNavigate('chart_of_accounts') },
      { id: 'am_ledger', label: 'Ledgers', hotkey: 'l', section: 'Accounting', keywords: 'account party edit', run: (cb) => cb.onNavigate('masters_create', { masterTab: 'ledgers' }) },
      { id: 'am_group', label: 'Account Groups', hotkey: 'g', section: 'Accounting', run: (cb) => cb.onNavigate('masters_create', { masterTab: 'groups' }) },
      { id: 'am_cc', label: 'Cost Centres', hotkey: 'c', section: 'Accounting', run: (cb) => cb.onNavigate('masters_create', { masterTab: 'costCentres' }) },
      { id: 'am_budget', label: 'Budgets', hotkey: 'b', section: 'Accounting', run: (cb) => cb.onNavigate('masters_create', { masterTab: 'budgets' }) },
      { id: 'am_vtype', label: 'Voucher Types', hotkey: 'v', section: 'Accounting', run: (cb) => cb.onNavigate('masters_create', { masterTab: 'voucherTypes' }) },
      { id: 'am_item', label: 'Stock Items', hotkey: 'i', section: 'Inventory', keywords: 'products barcode sku', run: (cb) => cb.onNavigate('masters_create', { masterTab: 'stockItems' }) },
      { id: 'am_sgroup', label: 'Stock Groups', hotkey: 's', section: 'Inventory', run: (cb) => cb.onNavigate('masters_create', { masterTab: 'stockGroups' }) },
      { id: 'am_unit', label: 'Units of Measure', hotkey: 'u', section: 'Inventory', run: (cb) => cb.onNavigate('masters_create', { masterTab: 'units' }) },
      { id: 'am_godown', label: 'Godowns / Warehouses', hotkey: 'w', section: 'Inventory', run: (cb) => cb.onNavigate('masters_create', { masterTab: 'godowns' }) },
      { id: 'am_emp', label: 'Employees (Payroll)', hotkey: 'e', section: 'Payroll & Tax', run: (cb) => cb.onNavigate('masters_create', { masterTab: 'employees' }) },
      { id: 'am_payhead', label: 'Pay Heads', hotkey: 'p', section: 'Payroll & Tax', run: (cb) => cb.onNavigate('masters_create', { masterTab: 'payHeads' }) },
      { id: 'am_tds', label: 'Tax / TDS Sections', hotkey: 't', section: 'Payroll & Tax', run: (cb) => cb.onNavigate('masters_create', { masterTab: 'tdsSections' }) },
    ],
  },

  // TRANSACTIONS
  {
    id: 'vouchers',
    label: 'Vouchers',
    hotkey: 'v',
    section: 'Transactions',
    subtitle: 'Sales, Purchase, Payment, Receipt, Contra, Stock',
    children: [
      { id: 'v_sales', label: 'Sales Invoice', hotkey: 's', shortcut: 'F8', section: 'Core Vouchers', keywords: 'bill gst invoice sell', run: (cb) => cb.onOpenVoucher('Sales') },
      { id: 'v_purchase', label: 'Purchase Invoice', hotkey: 'p', shortcut: 'F9', section: 'Core Vouchers', keywords: 'buy supplier bill', run: (cb) => cb.onOpenVoucher('Purchase') },
      { id: 'v_payment', label: 'Payment Entry', hotkey: 'y', shortcut: 'F5', section: 'Core Vouchers', keywords: 'pay cash bank expense', run: (cb) => cb.onOpenVoucher('Payment') },
      { id: 'v_receipt', label: 'Receipt Entry', hotkey: 'r', shortcut: 'F6', section: 'Core Vouchers', keywords: 'receive collection income', run: (cb) => cb.onOpenVoucher('Receipt') },
      { id: 'v_journal', label: 'Journal Entry', hotkey: 'j', shortcut: 'F7', section: 'Core Vouchers', keywords: 'adjustment jv', run: (cb) => cb.onOpenVoucher('Journal') },
      { id: 'v_contra', label: 'Contra Entry', hotkey: 'c', shortcut: 'F4', section: 'Core Vouchers', keywords: 'transfer deposit withdraw', run: (cb) => cb.onOpenVoucher('Contra') },
      { id: 'v_cn', label: 'Credit Note', hotkey: 'n', section: 'Adjustment Notes', keywords: 'sales return', run: (cb) => cb.onOpenVoucher('Credit Note') },
      { id: 'v_dn', label: 'Debit Note', hotkey: 'e', section: 'Adjustment Notes', keywords: 'purchase return', run: (cb) => cb.onOpenVoucher('Debit Note') },
      { id: 'v_stkj', label: 'Stock Journal', hotkey: 't', shortcut: 'Alt+F7', section: 'Inventory & Orders', keywords: 'transfer manufacturing bom', run: (cb) => cb.onOpenVoucher('Stock Journal') },
      { id: 'v_phst', label: 'Physical Stock', hotkey: 'h', section: 'Inventory & Orders', keywords: 'verification audit', run: (cb) => cb.onOpenVoucher('Physical Stock') },
      { id: 'v_so', label: 'Sales Order', hotkey: 'o', section: 'Inventory & Orders', run: (cb) => cb.onOpenVoucher('Sales Order') },
      { id: 'v_po', label: 'Purchase Order', hotkey: 'u', section: 'Inventory & Orders', run: (cb) => cb.onOpenVoucher('Purchase Order') },
      { id: 'v_deln', label: 'Delivery Note (Challan)', hotkey: 'd', section: 'Inventory & Orders', run: (cb) => cb.onOpenVoucher('Delivery Note') },
      { id: 'v_rcptn', label: 'Receipt Note (GRN)', hotkey: 'g', section: 'Inventory & Orders', run: (cb) => cb.onOpenVoucher('Receipt Note') },
      { id: 'v_matout', label: 'Material Out', hotkey: 'm', section: 'Inventory & Orders', run: (cb) => cb.onOpenVoucher('Material Out') },
      { id: 'v_matin', label: 'Material In', hotkey: 'i', section: 'Inventory & Orders', run: (cb) => cb.onOpenVoucher('Material In') },
      { id: 'v_other', label: 'Other Voucher Options...', hotkey: 'x', shortcut: 'F10', section: 'More', run: (cb) => cb.onOpenOtherVouchers() },
    ],
  },
  {
    id: 'day_book',
    label: 'Day Book',
    hotkey: 'd',
    section: 'Transactions',
    keywords: 'register entries list transactions',
    run: (cb) => cb.onNavigate('day_book'),
  },
  {
    id: 'banking',
    label: 'Banking',
    hotkey: 'k',
    section: 'Transactions',
    subtitle: 'Reconciliation, Bank Book & Cash Book',
    children: [
      { id: 'bk_brs', label: 'Bank Reconciliation', hotkey: 'r', shortcut: 'Ctrl+B', section: 'Reconciliation', keywords: 'brs reconcile', run: (cb) => cb.onNavigate('bank_reconciliation') },
      { id: 'bk_bank', label: 'Bank Book', hotkey: 'b', section: 'Books & Registers', run: (cb) => cb.onNavigate('report_cash_bank', { reportTab: 'bank' }) },
      { id: 'bk_cash', label: 'Cash Book', hotkey: 'c', section: 'Books & Registers', run: (cb) => cb.onNavigate('report_cash_bank', { reportTab: 'cash' }) },
    ],
  },
  {
    id: 'payroll_entry',
    label: 'Payroll Entry',
    hotkey: 'l',
    section: 'Transactions',
    keywords: 'salary attendance wages',
    run: (cb) => cb.onNavigate('payroll_entry'),
  },

  // REPORTS
  {
    id: 'dashboard_overview',
    label: 'Dashboard Overview',
    hotkey: 'h',
    section: 'Reports',
    keywords: 'charts kpi analytics sales purchase summary',
    run: (cb) => {
      try {
        localStorage.setItem('sa_home_view_v1', 'overview');
      } catch {
        // ignore
      }
      cb.onNavigate('dashboard');
      window.setTimeout(() => window.dispatchEvent(new CustomEvent('sa-open-dashboard-view')), 0);
    },
  },
  {
    id: 'bs',
    label: 'Balance Sheet',
    hotkey: 'b',
    section: 'Reports',
    keywords: 'assets liabilities capital',
    run: (cb) => cb.onNavigate('report_balance_sheet'),
  },
  {
    id: 'pnl',
    label: 'Profit & Loss Statement',
    hotkey: 'p',
    section: 'Reports',
    keywords: 'income expense trading gross net',
    run: (cb) => cb.onNavigate('report_pnl'),
  },
  {
    id: 'tb',
    label: 'Trial Balance',
    hotkey: 't',
    section: 'Reports',
    keywords: 'debit credit summary',
    run: (cb) => cb.onNavigate('report_trial_balance'),
  },
  {
    id: 'stock_sum',
    label: 'Stock Summary',
    hotkey: 's',
    section: 'Reports',
    keywords: 'inventory valuation closing qty',
    run: (cb) => cb.onNavigate('report_stock_summary'),
  },
  {
    id: 'ratios',
    label: 'Financial Ratios',
    hotkey: 'r',
    section: 'Reports',
    keywords: 'margin liquidity current quick',
    run: (cb) => cb.onNavigate('report_ratio'),
  },
  {
    id: 'outstandings',
    label: 'Outstandings',
    hotkey: 'o',
    section: 'Reports',
    subtitle: 'Receivables & Payables Ageing',
    children: [
      { id: 'os_rec', label: 'Receivables & Ageing', hotkey: 'r', section: 'Pending Bills', keywords: 'debtors pending customer', run: (cb) => cb.onNavigate('report_outstanding', { reportTab: 'receivables' }) },
      { id: 'os_pay', label: 'Payables & Ageing', hotkey: 'p', section: 'Pending Bills', keywords: 'creditors pending supplier', run: (cb) => cb.onNavigate('report_outstanding', { reportTab: 'payables' }) },
    ],
  },
  {
    id: 'taxation',
    label: 'GST & Taxation',
    hotkey: 'g',
    section: 'Reports',
    subtitle: 'GSTR-1/3B, TDS, VAT, Excise, Service Tax',
    children: [
      { id: 'tx_gst', label: 'GST Reports (GSTR-3B / GSTR-1)', hotkey: 'g', section: 'Statutory', keywords: 'cgst sgst igst hsn tax', run: (cb) => cb.onNavigate('report_gst') },
      { id: 'tx_tds', label: 'TDS / TCS Summary', hotkey: 't', section: 'Statutory', run: (cb) => cb.onNavigate('report_tds') },
      { id: 'tx_vat', label: 'VAT Reports', hotkey: 'v', section: 'Other Taxes', run: (cb) => cb.onNavigate('report_vat') },
      { id: 'tx_exc', label: 'Excise Duty', hotkey: 'e', section: 'Other Taxes', run: (cb) => cb.onNavigate('report_excise') },
      { id: 'tx_stx', label: 'Service Tax', hotkey: 's', section: 'Other Taxes', run: (cb) => cb.onNavigate('report_service_tax') },
      { id: 'tx_mst', label: 'Tax / TDS Masters', hotkey: 'm', section: 'Setup', run: (cb) => cb.onNavigate('masters_create', { masterTab: 'tdsSections' }) },
    ],
  },
  {
    id: 'more_reports',
    label: 'More Reports',
    hotkey: 'm',
    section: 'Reports',
    subtitle: 'Registers, Ledger, Cash/Fund Flow, Cost Centres',
    children: [
      { id: 'mr_ledger', label: 'Ledger Account Statement', hotkey: 'l', section: 'Account Books', keywords: 'party statement passbook', run: (cb) => cb.onNavigate('report_ledger') },
      { id: 'mr_sales', label: 'Sales Register', hotkey: 's', section: 'Account Books', run: (cb) => cb.onNavigate('report_register', { registerType: 'Sales' }) },
      { id: 'mr_purc', label: 'Purchase Register', hotkey: 'p', section: 'Account Books', run: (cb) => cb.onNavigate('report_register', { registerType: 'Purchase' }) },
      { id: 'mr_iledger', label: 'Stock Item Ledger', hotkey: 'i', section: 'Inventory Books', run: (cb) => cb.onNavigate('report_stock_ledger') },
      { id: 'mr_ssum', label: 'Stock Summary', hotkey: 'k', section: 'Inventory Books', run: (cb) => cb.onNavigate('report_stock_summary') },
      { id: 'mr_so_reg', label: 'Sales Order Register', hotkey: '1', section: 'Inventory Books', run: (cb) => cb.onNavigate('report_register', { registerType: 'Sales Order' }) },
      { id: 'mr_po_reg', label: 'Purchase Order Register', hotkey: '2', section: 'Inventory Books', run: (cb) => cb.onNavigate('report_register', { registerType: 'Purchase Order' }) },
      { id: 'mr_sj_reg', label: 'Stock Journal Register', hotkey: '3', section: 'Inventory Books', run: (cb) => cb.onNavigate('report_register', { registerType: 'Stock Journal' }) },
      { id: 'mr_ps_reg', label: 'Physical Stock Register', hotkey: '4', section: 'Inventory Books', run: (cb) => cb.onNavigate('report_register', { registerType: 'Physical Stock' }) },
      { id: 'mr_cflow', label: 'Cash Flow Statement', hotkey: 'c', section: 'Analysis', run: (cb) => cb.onNavigate('report_cash_flow') },
      { id: 'mr_fflow', label: 'Funds Flow Statement', hotkey: 'f', section: 'Analysis', run: (cb) => cb.onNavigate('report_funds_flow') },
      { id: 'mr_cc', label: 'Cost Centre Report', hotkey: 'o', section: 'Analysis', run: (cb) => cb.onNavigate('report_cost_centre') },
      { id: 'mr_bud', label: 'Budget Variance Report', hotkey: 'b', section: 'Analysis', run: (cb) => cb.onNavigate('report_budget') },
      { id: 'mr_sal', label: 'Salary Register (Payroll)', hotkey: 'y', section: 'Analysis', run: (cb) => cb.onNavigate('report_payroll') },
      { id: 'mr_all', label: 'All Reports Directory', hotkey: 'a', section: 'Directory', run: (cb) => cb.onNavigate('reports_hub') },
    ],
  },

  // COMPANY & TOOLS
  {
    id: 'company',
    label: 'Company & Period',
    hotkey: 'y',
    section: 'System',
    subtitle: 'Switch, Create, Features (F11), Date & Period',
    children: [
      { id: 'co_sel', label: 'Select / Switch Company', hotkey: 's', shortcut: 'F3', section: 'Company', run: (cb) => cb.onNavigate('companies') },
      { id: 'co_new', label: 'Create New Company', hotkey: 'n', section: 'Company', run: (cb) => cb.onNavigate('company_form', { companyEditId: null, forceNewTab: true }) },
      { id: 'co_edit', label: 'Edit Active Company', hotkey: 'e', section: 'Company', run: (cb) => cb.onNavigate('company_form') },
      { id: 'co_feat', label: 'Feature Controls', hotkey: 'f', shortcut: 'F11', section: 'Configuration', run: (cb) => cb.onNavigate('company_features') },
      { id: 'co_usr', label: 'Users & Permissions', hotkey: 'u', section: 'Configuration', run: (cb) => cb.onNavigate('company_users') },
      { id: 'co_per', label: 'Change Accounting Period', hotkey: 'p', shortcut: 'Alt+F2', section: 'Dates', run: (cb) => cb.onOpenPeriodModal() },
      { id: 'co_dt', label: 'Change Active Voucher Date', hotkey: 'd', shortcut: 'F2', section: 'Dates', run: (cb) => cb.onOpenDateModal() },
    ],
  },
  {
    id: 'utilities',
    label: 'Utilities & Data',
    hotkey: 'u',
    section: 'System',
    subtitle: 'Search, Excel Import/Export, Backup, Shortcuts',
    children: [
      { id: 'ut_cmd', label: 'Command Search', hotkey: 'c', shortcut: 'Ctrl+K', section: 'Quick Tools', keywords: 'find jump quick', run: (cb) => cb.onOpenCommandPalette() },
      { id: 'ut_imp', label: 'Import / Export Excel', hotkey: 'i', section: 'Data', keywords: 'csv xlsx migration', run: (cb) => cb.onNavigate('import_export') },
      { id: 'ut_bak', label: 'Backup & Restore', hotkey: 'b', section: 'Data', keywords: 'json snapshot safe', run: (cb) => cb.onNavigate('backup_restore') },
      { id: 'ut_aud', label: 'Audit Trail', hotkey: 'a', section: 'Data', keywords: 'history log changes', run: (cb) => cb.onNavigate('audit_logs') },
      { id: 'ut_set', label: 'Settings & Shortcuts', hotkey: 's', shortcut: 'F12', section: 'Preferences', keywords: 'theme dark light keys', run: (cb) => cb.onNavigate('settings') },
      { id: 'ut_hlp', label: 'Keyboard Help Guide', hotkey: 'h', shortcut: 'F1', section: 'Preferences', run: (cb) => cb.onOpenHelp() },
    ],
  },
];

function renderMnemonic(label: string, hotkey: string, selected: boolean) {
  const idx = label.toLowerCase().indexOf(hotkey.toLowerCase());
  const accentCls = selected
    ? 'font-extrabold underline decoration-2 underline-offset-[3px] text-teal-100'
    : 'font-extrabold underline decoration-2 underline-offset-[3px] text-[var(--sa-accent-text)]';
  if (idx === -1) {
    return (
      <span>
        {label}
        <span className={`ml-1.5 font-mono text-[11px] ${accentCls}`}>
          ({hotkey.toUpperCase()})
        </span>
      </span>
    );
  }
  return (
    <span>
      {label.slice(0, idx)}
      <span className={accentCls}>{label.slice(idx, idx + 1)}</span>
      {label.slice(idx + 1)}
    </span>
  );
}

interface SearchHit {
  id: string;
  label: string;
  groupLabel: string;
  shortcut?: string;
  leaf: MenuLeaf;
}

interface ClassicControlMenuProps {
  variant: 'embedded' | 'drawer';
  companyName?: string;
  activeCompanyId?: string;
  isActive?: boolean;
  onClose?: () => void;
  callbacks: ControlMenuActionCallbacks;
}

export function ClassicControlMenu({
  variant,
  activeCompanyId,
  isActive = true,
  onClose,
  callbacks,
}: ClassicControlMenuProps) {
  const [groupId, setGroupId] = useState<string | null>(null);
  const [selIdx, setSelIdx] = useState(0);
  const [rootLastIdx, setRootLastIdx] = useState(0);
  const [query, setQuery] = useState('');
  const [showFilter, setShowFilter] = useState(false);

  const filterRef = useRef<HTMLInputElement>(null);
  const rowRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const patchedCallbacks = useMemo<ControlMenuActionCallbacks>(
    () => ({
      ...callbacks,
      onNavigate: (screen, opts) => {
        if (screen === 'company_form' && !opts?.companyEditId && opts?.companyEditId !== null && activeCompanyId) {
          callbacks.onNavigate(screen, { companyEditId: activeCompanyId });
        } else {
          callbacks.onNavigate(screen, opts);
        }
      },
    }),
    [activeCompanyId, callbacks]
  );

  const activeGroup = useMemo(
    () => (groupId ? CONTROL_MENU_TREE.find((n): n is MenuGroup => isMenuGroup(n) && n.id === groupId) || null : null),
    [groupId]
  );

  const currentNodes: MenuNode[] = activeGroup ? activeGroup.children : CONTROL_MENU_TREE;

  const searchHits = useMemo<SearchHit[]>(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const hits: SearchHit[] = [];
    for (const node of CONTROL_MENU_TREE) {
      if (isMenuGroup(node)) {
        for (const child of node.children) {
          const hay = `${child.label} ${node.label} ${child.section || ''} ${child.keywords || ''}`.toLowerCase();
          if (hay.includes(q)) {
            hits.push({
              id: child.id,
              label: child.label,
              groupLabel: node.label,
              shortcut: child.shortcut,
              leaf: child,
            });
          }
        }
      } else {
        const hay = `${node.label} ${node.section || ''} ${node.keywords || ''}`.toLowerCase();
        if (hay.includes(q)) {
          hits.push({
            id: node.id,
            label: node.label,
            groupLabel: node.section || 'Smart Desk',
            shortcut: node.shortcut,
            leaf: node,
          });
        }
      }
    }
    return hits;
  }, [query]);

  const isSearching = query.trim().length > 0;
  const visibleCount = isSearching ? searchHits.length : currentNodes.length;

  useEffect(() => {
    setSelIdx(0);
  }, [query]);

  useEffect(() => {
    if (!isActive) return;
    if (selIdx >= visibleCount) setSelIdx(Math.max(0, visibleCount - 1));
  }, [isActive, selIdx, visibleCount]);

  useEffect(() => {
    rowRefs.current[selIdx]?.scrollIntoView({ block: 'nearest' });
  }, [selIdx, groupId, isSearching]);

  const runLeaf = (leaf: MenuLeaf) => {
    onClose?.();
    leaf.run(patchedCallbacks);
  };

  const activateNode = (node: MenuNode, idx: number) => {
    if (isMenuGroup(node)) {
      if (!activeGroup) setRootLastIdx(idx);
      setGroupId(node.id);
      setSelIdx(0);
    } else {
      runLeaf(node);
    }
  };

  const stepBack = () => {
    if (isSearching || showFilter) {
      setQuery('');
      setShowFilter(false);
      filterRef.current?.blur();
      return;
    }
    if (activeGroup) {
      setGroupId(null);
      setSelIdx(rootLastIdx);
      return;
    }
    onClose?.();
  };

  // Capture-phase keyboard handler: Arrows, Home/End, Enter, ArrowLeft/Right, Esc, '/' filter, and single-letter hotkeys
  useEffect(() => {
    if (!isActive) return;
    const onKey = (e: KeyboardEvent) => {
      if (variant === 'embedded' && document.querySelector('[role="dialog"], [aria-modal="true"]')) return;
      if (e.ctrlKey || e.altKey || e.metaKey) return;

      const target = e.target as HTMLElement | null;
      const inOurFilter = target === filterRef.current;
      const tag = target?.tagName;
      if (!inOurFilter && (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA')) return;

      if (e.key === 'Escape') {
        if (isSearching || showFilter || activeGroup || variant === 'drawer') {
          e.preventDefault();
          e.stopPropagation();
          stepBack();
        }
        return;
      }

      if (e.key === 'ArrowDown') {
        if (visibleCount === 0) return;
        e.preventDefault();
        e.stopPropagation();
        setSelIdx((i) => (i + 1) % visibleCount);
        return;
      }
      if (e.key === 'ArrowUp') {
        if (visibleCount === 0) return;
        e.preventDefault();
        e.stopPropagation();
        setSelIdx((i) => (i - 1 + visibleCount) % visibleCount);
        return;
      }
      if (e.key === 'Home' && visibleCount > 0 && !inOurFilter) {
        e.preventDefault();
        e.stopPropagation();
        setSelIdx(0);
        return;
      }
      if (e.key === 'End' && visibleCount > 0 && !inOurFilter) {
        e.preventDefault();
        e.stopPropagation();
        setSelIdx(visibleCount - 1);
        return;
      }
      if (e.key === 'ArrowRight' && !isSearching && !inOurFilter) {
        const node = currentNodes[selIdx];
        if (node && isMenuGroup(node)) {
          e.preventDefault();
          e.stopPropagation();
          activateNode(node, selIdx);
        }
        return;
      }
      if (e.key === 'ArrowLeft' && !isSearching && !inOurFilter && activeGroup) {
        e.preventDefault();
        e.stopPropagation();
        stepBack();
        return;
      }
      if (e.key === 'Enter') {
        if (isSearching) {
          const hit = searchHits[selIdx];
          if (hit) {
            e.preventDefault();
            e.stopPropagation();
            runLeaf(hit.leaf);
          }
          return;
        }
        const node = currentNodes[selIdx];
        if (node && (inOurFilter || tag !== 'BUTTON' || target?.getAttribute('data-sa-menu-row') === '1')) {
          e.preventDefault();
          e.stopPropagation();
          activateNode(node, selIdx);
        } else if (node && tag === 'BUTTON' && !inOurFilter && variant === 'drawer') {
          e.preventDefault();
          e.stopPropagation();
          activateNode(node, selIdx);
        }
        return;
      }

      if (e.key === '/' && !inOurFilter) {
        e.preventDefault();
        e.stopPropagation();
        setShowFilter(true);
        setTimeout(() => filterRef.current?.focus(), 0);
        return;
      }

      if (!inOurFilter && !isSearching && e.key.length === 1) {
        const hitIdx = currentNodes.findIndex((n) => matchesCharKey(e, n.hotkey));
        if (hitIdx !== -1) {
          e.preventDefault();
          e.stopPropagation();
          activateNode(currentNodes[hitIdx], hitIdx);
        }
      }
    };

    window.addEventListener('keydown', onKey, variant === 'drawer');
    return () => window.removeEventListener('keydown', onKey, variant === 'drawer');
  });

  useEffect(() => {
    if (variant === 'drawer') {
      setGroupId(null);
      setSelIdx(0);
      setQuery('');
      setShowFilter(false);
    }
  }, [variant]);

  let lastSection = '';

  const menuCard = (
    <div className="w-full max-w-[348px] flex flex-col">
      {/* Subtle Breadcrumb above the floating card when drilled down */}
      <div className="px-1 pb-1 min-h-[20px] flex items-center justify-between text-[12px] text-[var(--sa-muted)]">
        {activeGroup ? (
          <button
            type="button"
            onClick={stepBack}
            className="inline-flex items-center gap-0.5 italic hover:text-[var(--sa-text)] hover:underline cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span>Smart Desk</span>
          </button>
        ) : (
          <span className="font-mono text-[11px] uppercase tracking-[0.06em] opacity-80">
            Smart Accounting · Classic
          </span>
        )}
        <span className="font-mono text-[10.5px] opacity-80">
          {variant === 'drawer' ? 'Alt+Q' : '/ Filter'}
        </span>
      </div>

      {/* Original Floating Clean Card (Navy header + Soft surface + Deep Teal active bar) */}
      <div className="flex flex-col bg-[var(--sa-surface)] border border-[var(--sa-border-strong)] rounded-[3px] shadow-[0_12px_30px_rgba(15,23,42,0.11)] dark:shadow-[0_16px_38px_rgba(0,0,0,0.45)] overflow-hidden max-h-[calc(100vh-148px)]">
        {/* Header Bar */}
        <div className="bg-[var(--sa-navy)] text-white px-4 py-2 flex items-center justify-between gap-2 shrink-0 border-b-2 border-[var(--sa-accent)]">
          <h2 className="font-display text-[14.5px] font-bold tracking-wide truncate">
            {isSearching
              ? `Search (${searchHits.length})`
              : activeGroup
              ? activeGroup.label
              : 'Smart Desk'}
          </h2>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => {
                setShowFilter((s) => !s);
                setTimeout(() => filterRef.current?.focus(), 0);
              }}
              title="Filter menu (/)"
              className="h-6 px-1.5 rounded-[2px] hover:bg-white/15 text-white/90 inline-flex items-center gap-1 text-[11px] font-mono cursor-pointer"
            >
              <Search className="w-3.5 h-3.5" />
            </button>
            {variant === 'drawer' && onClose && (
              <button
                type="button"
                onClick={onClose}
                title="Close (Esc)"
                className="h-6 w-6 rounded-[2px] hover:bg-white/15 text-white inline-flex items-center justify-center cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Inline search bar (appears on '/' or search icon) */}
        {(showFilter || isSearching) && (
          <div className="px-3 py-1.5 bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border)] flex items-center gap-2 shrink-0">
            <Search className="w-3.5 h-3.5 text-[var(--sa-muted)] shrink-0" />
            <input
              ref={filterRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Type voucher, master, report..."
              className="w-full bg-transparent text-[13px] text-[var(--sa-text)] placeholder:text-[var(--sa-muted)] focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  filterRef.current?.focus();
                }}
                className="text-[var(--sa-muted)] hover:text-[var(--sa-text)] cursor-pointer"
                aria-label="Clear filter"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}

        {/* Calm, spacious vertical command list */}
        <div
          className="flex-1 overflow-y-auto py-2 px-1.5"
          role="menu"
          aria-label="Smart Desk Menu"
        >
          {isSearching ? (
            searchHits.length === 0 ? (
              <div className="px-4 py-8 text-center text-[13px] text-[var(--sa-muted)]">
                No menu item matches &ldquo;{query}&rdquo;.
              </div>
            ) : (
              searchHits.map((hit, idx) => {
                const selected = idx === selIdx;
                return (
                  <button
                    key={hit.id}
                    ref={(el) => {
                      rowRefs.current[idx] = el;
                    }}
                    type="button"
                    data-sa-menu-row="1"
                    role="menuitem"
                    onMouseEnter={() => setSelIdx(idx)}
                    onClick={() => runLeaf(hit.leaf)}
                    className={`w-full px-3.5 py-1.5 rounded-[2px] flex items-center justify-between gap-2 text-left text-[13.5px] cursor-pointer transition-colors ${
                      selected
                        ? 'bg-[#0d6e66] dark:bg-[#0f766e] text-white font-semibold'
                        : 'text-[var(--sa-text)] hover:bg-[var(--sa-surface-hover)]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="truncate">{hit.label}</div>
                      <div className={`text-[10.5px] truncate ${selected ? 'text-teal-100' : 'text-[var(--sa-muted)]'}`}>
                        {hit.groupLabel}
                      </div>
                    </div>
                    {hit.shortcut && (
                      <span className={`font-mono text-[11px] shrink-0 ${selected ? 'text-teal-100' : 'text-[var(--sa-muted)]'}`}>
                        {hit.shortcut}
                      </span>
                    )}
                  </button>
                );
              })
            )
          ) : (
            currentNodes.map((node, idx) => {
              const selected = idx === selIdx;
              const showSection = node.section && node.section !== lastSection;
              if (node.section) lastSection = node.section;
              const group = isMenuGroup(node);

              return (
                <div key={node.id}>
                  {showSection && (
                    <div
                      className={`px-3.5 text-[10px] font-bold uppercase tracking-[0.09em] text-[var(--sa-accent-text)]/85 select-none ${
                        idx === 0 ? 'pt-1 pb-1' : 'pt-3 pb-1'
                      }`}
                    >
                      {node.section}
                    </div>
                  )}
                  <button
                    ref={(el) => {
                      rowRefs.current[idx] = el;
                    }}
                    type="button"
                    data-sa-menu-row="1"
                    role="menuitem"
                    onMouseEnter={() => setSelIdx(idx)}
                    onClick={() => activateNode(node, idx)}
                    className={`w-full px-3.5 py-[5px] rounded-[2px] flex items-center justify-between gap-2 text-left text-[14px] leading-snug cursor-pointer transition-colors ${
                      selected
                        ? 'bg-[#0d6e66] dark:bg-[#0f766e] text-white font-semibold'
                        : 'text-[var(--sa-text)] hover:bg-[var(--sa-surface-hover)] font-medium'
                    }`}
                  >
                    <span className="truncate">{renderMnemonic(node.label, node.hotkey, selected)}</span>
                    <span className="flex items-center gap-1.5 shrink-0">
                      {!group && node.shortcut && (
                        <span className={`font-mono text-[11px] ${selected ? 'text-teal-100' : 'text-[var(--sa-muted)]'}`}>
                          {node.shortcut}
                        </span>
                      )}
                      {group && (
                        <ChevronRight
                          className={`w-3.5 h-3.5 ${selected ? 'text-teal-100' : 'text-[var(--sa-muted)]'}`}
                        />
                      )}
                    </span>
                  </button>
                </div>
              );
            })
          )}

          {/* Back / Close row inside the calm card */}
          {(activeGroup || variant === 'drawer') && !isSearching && (
            <div className="mt-2 pt-2 border-t border-[var(--sa-border)]/70">
              <button
                type="button"
                onClick={stepBack}
                className="w-full px-3.5 py-[5px] rounded-[2px] flex items-center justify-between text-left text-[13.5px] font-medium text-[var(--sa-muted)] hover:bg-[var(--sa-surface-hover)] hover:text-[var(--sa-text)] cursor-pointer"
              >
                <span className="inline-flex items-center gap-1.5">
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>{activeGroup ? 'Back to Smart Desk' : 'Close Menu'}</span>
                </span>
                <span className="font-mono text-[10.5px]">Esc</span>
              </button>
            </div>
          )}
        </div>

        {/* Minimal Footer Hint */}
        <div className="px-3.5 py-1.5 bg-[var(--sa-surface-alt)] border-t border-[var(--sa-border)] text-[10.5px] font-mono text-[var(--sa-muted)] flex items-center justify-between gap-2 shrink-0">
          <span>↑↓ Move · Letter Jump</span>
          <span className="inline-flex items-center gap-1">
            <CornerDownLeft className="w-3 h-3" />
            <span>Open</span>
          </span>
        </div>
      </div>
    </div>
  );

  if (variant === 'drawer') {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Smart Desk Menu"
        className="fixed inset-0 z-50 bg-slate-950/45 flex items-center justify-center p-4 no-print"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) onClose?.();
        }}
      >
        {menuCard}
      </div>
    );
  }

  return menuCard;
}
