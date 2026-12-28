import { useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import {
  BarChart3,
  ChevronLeft,
  ChevronRight,
  Clock,
  CornerDownLeft,
  Landmark,
  Layers,
  ReceiptText,
  Search,
  X,
} from 'lucide-react';
import type { ScreenId, VoucherKind } from '../types/accounting';
import type { NavOptions } from '../types/workspace';
import { matchesCharKey } from '../utils/keyboard';
import { loadRecentReports } from './DesktopControls';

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
      { id: 'cm_multi_ledger', label: 'Multi-Create Ledgers', hotkey: 'm', shortcut: 'Alt+M', section: 'Accounting', keywords: 'bulk batch multiple ledgers excel import tally', run: (cb) => cb.onNavigate('masters_create', { masterTab: 'ledgers', multiLedgerMode: 'create' }) },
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
      { id: 'am_multi_ledger', label: 'Multi-Alter Ledgers', hotkey: 'm', section: 'Accounting', keywords: 'bulk edit multiple ledgers opening balance group', run: (cb) => cb.onNavigate('masters_create', { masterTab: 'ledgers', multiLedgerMode: 'alter' }) },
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
  {
    id: 'coa_root',
    label: 'Chart of Accounts',
    hotkey: 'h',
    section: 'Masters',
    keywords: 'hierarchy tree coa accounts groups ledgers',
    run: (cb) => cb.onNavigate('chart_of_accounts'),
  },
  {
    id: 'multi_ledger_root',
    label: 'Multi-Create Ledgers',
    hotkey: 'k',
    shortcut: 'Alt+M',
    section: 'Masters',
    keywords: 'bulk batch multiple ledgers excel import tally',
    run: (cb) => cb.onNavigate('masters_create', { masterTab: 'ledgers', multiLedgerMode: 'create' }),
  },

  // TRANSACTIONS
  {
    id: 'v_sales_root',
    label: 'Sales Invoice',
    hotkey: '1',
    shortcut: 'F8',
    section: 'Transactions',
    keywords: 'bill gst invoice sell',
    run: (cb) => cb.onOpenVoucher('Sales'),
  },
  {
    id: 'v_purchase_root',
    label: 'Purchase Invoice',
    hotkey: '2',
    shortcut: 'F9',
    section: 'Transactions',
    keywords: 'buy supplier bill',
    run: (cb) => cb.onOpenVoucher('Purchase'),
  },
  {
    id: 'vouchers',
    label: 'Payment Entry',
    hotkey: 'v',
    shortcut: 'F5',
    section: 'Transactions',
    keywords: 'payment voucher entry transaction cash bank expense bill',
    run: (cb) => cb.onOpenVoucher('Payment'),
  },
  {
    id: 'v_receipt_root',
    label: 'Receipt Entry',
    hotkey: '3',
    shortcut: 'F6',
    section: 'Transactions',
    keywords: 'receive collection income',
    run: (cb) => cb.onOpenVoucher('Receipt'),
  },
  {
    id: 'v_journal_root',
    label: 'Journal Entry',
    hotkey: 'j',
    shortcut: 'F7',
    section: 'Transactions',
    keywords: 'adjustment jv',
    run: (cb) => cb.onOpenVoucher('Journal'),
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
    id: 'payroll_entry',
    label: 'Payroll Entry',
    hotkey: 'l',
    section: 'Transactions',
    keywords: 'salary attendance wages',
    run: (cb) => cb.onNavigate('payroll_entry'),
  },
  {
    id: 'banking',
    label: 'Banking & Cheques',
    hotkey: 'n',
    section: 'Utilities',
    subtitle: 'Cheque Register, Cheque Print, Deposit Slip, Bank/Cash Book',
    children: [
      { id: 'bk_brs', label: 'Bank Reconciliation (Auto BRS)', hotkey: 'r', shortcut: 'Ctrl+B', section: 'Reconciliation', keywords: 'brs reconcile auto statement csv excel import', run: (cb) => cb.onNavigate('bank_reconciliation') },
      { id: 'bk_chq_reg', label: 'Cheque Register & Cheque Books', hotkey: 'g', section: 'Cheques & Print', keywords: 'cheque register book range series available issued cancelled leaf', run: (cb) => cb.onNavigate('banking_cheques', { reportTab: 'cheque_register' }) },
      { id: 'bk_chq', label: 'Cheque Print, Deposit Slip & Advice', hotkey: 'p', section: 'Cheques & Print', keywords: 'cheque print deposit slip payment advice pdc post dated hdfc sbi icici axis', run: (cb) => cb.onNavigate('banking_cheques') },
      { id: 'bk_bank', label: 'Bank Book', hotkey: 'b', section: 'Books & Registers', run: (cb) => cb.onNavigate('report_cash_bank', { reportTab: 'bank' }) },
      { id: 'bk_cash', label: 'Cash Book', hotkey: 'c', section: 'Books & Registers', run: (cb) => cb.onNavigate('report_cash_bank', { reportTab: 'cash' }) },
    ],
  },
  {
    id: 'brs_root',
    label: 'Bank Reconciliation (BRS)',
    hotkey: 'q',
    shortcut: 'Ctrl+B',
    section: 'Utilities',
    keywords: 'brs reconcile auto statement csv excel import',
    run: (cb) => cb.onNavigate('bank_reconciliation'),
  },
  {
    id: 'features_root',
    label: 'Feature Controls',
    hotkey: 'x',
    shortcut: 'F11',
    section: 'System',
    keywords: 'gst stock inventory payroll bill wise cost centre features',
    run: (cb) => cb.onNavigate('company_features'),
  },
  {
    id: 'settings_root',
    label: 'Settings & Shortcuts',
    hotkey: 'w',
    shortcut: 'F12',
    section: 'System',
    keywords: 'theme dark light keys preferences configure',
    run: (cb) => cb.onNavigate('settings'),
  },

  // REPORTS
  {
    id: 'dashboard_overview',
    label: 'Dashboard Overview',
    hotkey: 'i',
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
    id: 'ledger_stmt_root',
    label: 'Ledger Statement',
    hotkey: 'e',
    section: 'Reports',
    keywords: 'party ledger account statement passbook balance',
    run: (cb) => cb.onNavigate('report_ledger'),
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
    subtitle: 'Receivables, Payables, Reminders & Interest',
    children: [
      { id: 'os_rec', label: 'Receivables & Ageing', hotkey: 'r', section: 'Pending Bills', keywords: 'debtors pending customer', run: (cb) => cb.onNavigate('report_outstanding', { reportTab: 'receivables' }) },
      { id: 'os_pay', label: 'Payables & Ageing', hotkey: 'p', section: 'Pending Bills', keywords: 'creditors pending supplier', run: (cb) => cb.onNavigate('report_outstanding', { reportTab: 'payables' }) },
      { id: 'os_rem', label: 'Reminders, Interest & Credit', hotkey: 'm', section: 'Cashflow & Share', keywords: 'whatsapp email reminder interest credit limit overdue', run: (cb) => cb.onNavigate('party_cashflow') },
    ],
  },
  {
    id: 'taxation',
    label: 'GST & Taxation',
    hotkey: 'g',
    section: 'Reports',
    subtitle: 'GSTR-1/3B, 2A/2B Recon, E-Invoice, E-Way, TDS',
    children: [
      { id: 'tx_gst', label: 'GST Reports (GSTR-3B / GSTR-1)', hotkey: 'g', section: 'Statutory', keywords: 'cgst sgst igst hsn tax', run: (cb) => cb.onNavigate('report_gst') },
      { id: 'tx_g9', label: 'GSTR-9, CMP-08 & GSTR-4', hotkey: '9', section: 'Statutory', keywords: 'gstr9 gstr-9 annual cmp08 cmp-08 gstr4 gstr-4 composition return', run: (cb) => cb.onNavigate('statutory_utilities') },
      { id: 'tx_g2b', label: 'GSTR-2A / 2B Reconciliation', hotkey: '2', section: 'Statutory', keywords: 'gstr2b 2a reconcile match supplier itc', run: (cb) => cb.onNavigate('report_gstr2b') },
      { id: 'tx_einv', label: 'E-Invoice, E-Way & UPI QR', hotkey: 'i', section: 'Statutory', keywords: 'einvoice irn eway e-way bill json upi qr thermal pos', run: (cb) => cb.onNavigate('einvoice_eway') },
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
      { id: 'mr_alerts', label: 'Alerts, Serial/IMEI & Assets', hotkey: 'x', section: 'Inventory Books', keywords: 'low stock reorder expiry serial imei warranty fixed assets depreciation wdv slm', run: (cb) => cb.onNavigate('inventory_assets') },
      { id: 'mr_advinv', label: 'Stock Ageing, Movement & Orders', hotkey: 'g', section: 'Inventory Books', keywords: 'stock ageing dead slow moving movement analysis party item effective rate pending sales purchase order job costing godown batch transfer', run: (cb) => cb.onNavigate('advanced_inventory') },
      { id: 'mr_so_reg', label: 'Sales Order Register', hotkey: '1', section: 'Inventory Books', run: (cb) => cb.onNavigate('report_register', { registerType: 'Sales Order' }) },
      { id: 'mr_po_reg', label: 'Purchase Order Register', hotkey: '2', section: 'Inventory Books', run: (cb) => cb.onNavigate('report_register', { registerType: 'Purchase Order' }) },
      { id: 'mr_sj_reg', label: 'Stock Journal Register', hotkey: '3', section: 'Inventory Books', run: (cb) => cb.onNavigate('report_register', { registerType: 'Stock Journal' }) },
      { id: 'mr_ps_reg', label: 'Physical Stock Register', hotkey: '4', section: 'Inventory Books', run: (cb) => cb.onNavigate('report_register', { registerType: 'Physical Stock' }) },
      { id: 'mr_cflow', label: 'Cash Flow Statement', hotkey: 'c', section: 'Analysis', run: (cb) => cb.onNavigate('report_cash_flow') },
      { id: 'mr_fflow', label: 'Funds Flow Statement', hotkey: 'f', section: 'Analysis', run: (cb) => cb.onNavigate('report_funds_flow') },
      { id: 'mr_cc', label: 'Cost Centre Report', hotkey: 'o', section: 'Analysis', run: (cb) => cb.onNavigate('report_cost_centre') },
      { id: 'mr_bud', label: 'Budget Variance Report', hotkey: 'b', section: 'Analysis', run: (cb) => cb.onNavigate('report_budget') },
      { id: 'mr_sal', label: 'Salary Register (Payroll)', hotkey: 'y', section: 'Analysis', run: (cb) => cb.onNavigate('report_payroll') },
      { id: 'mr_exc', label: 'Exception Reports & MSME 43B(h)', hotkey: 'e', section: 'Audit Control', keywords: 'negative stock negative ledger optional memorandum cancelled edit log diff msme 43bh overdue exception', run: (cb) => cb.onNavigate('exception_audit') },
      { id: 'mr_pwr', label: 'Scenario, Confirm Letter & Group Co.', hotkey: 'n', section: 'Audit Control', keywords: 'scenario reversing journal what-if confirmation of accounts audit letter group company multi company consolidation calculator', run: (cb) => cb.onNavigate('power_reports') },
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
      { id: 'ut_auto', label: 'Recurring, Forex & Year-End', hotkey: 'r', section: 'Automation', keywords: 'recurring multi currency forex split company year end closing auto backup', run: (cb) => cb.onNavigate('automation_tools') },
      { id: 'ut_exc', label: 'Exceptions, Edit Log & MSME 43B(h)', hotkey: 'e', section: 'Audit Control', keywords: 'negative stock negative ledger optional memorandum cancelled deleted edit log before after diff msme 43bh', run: (cb) => cb.onNavigate('exception_audit') },
      { id: 'ut_stat', label: 'PF ECR, ESI, Form 16 & Bill Attachments', hotkey: 'p', section: 'Statutory', keywords: 'pf ecr epfo esi return payslip form 16 payroll statutory voucher bill receipt attachment pdf photo gstr9 cmp08 gstr4', run: (cb) => cb.onNavigate('statutory_utilities') },
      { id: 'ut_aud', label: 'Audit Trail', hotkey: 'a', section: 'Data', keywords: 'history log changes', run: (cb) => cb.onNavigate('audit_logs') },
      { id: 'ut_set', label: 'Settings & Shortcuts', hotkey: 's', shortcut: 'F12', section: 'Preferences', keywords: 'theme dark light keys', run: (cb) => cb.onNavigate('settings') },
      { id: 'ut_hlp', label: 'Keyboard Help Guide', hotkey: 'h', shortcut: 'F1', section: 'Preferences', run: (cb) => cb.onOpenHelp() },
    ],
  },
];

// Keep secondary voucher types discoverable when typing in the inline '/' menu filter.
const EXTRA_SEARCH_LEAVES: MenuLeaf[] = [
  { id: 'v_contra', label: 'Contra Entry', hotkey: 'c', shortcut: 'F4', section: 'Vouchers', keywords: 'transfer deposit withdraw', run: (cb) => cb.onOpenVoucher('Contra') },
  { id: 'v_cn', label: 'Credit Note', hotkey: 'n', section: 'Vouchers', keywords: 'sales return', run: (cb) => cb.onOpenVoucher('Credit Note') },
  { id: 'v_dn', label: 'Debit Note', hotkey: 'e', section: 'Vouchers', keywords: 'purchase return', run: (cb) => cb.onOpenVoucher('Debit Note') },
  { id: 'v_stkj', label: 'Stock Journal', hotkey: 't', shortcut: 'Alt+F7', section: 'Vouchers', keywords: 'transfer manufacturing bom', run: (cb) => cb.onOpenVoucher('Stock Journal') },
  { id: 'v_phst', label: 'Physical Stock', hotkey: 'h', section: 'Vouchers', keywords: 'verification audit', run: (cb) => cb.onOpenVoucher('Physical Stock') },
  { id: 'v_so', label: 'Sales Order', hotkey: 'o', section: 'Vouchers', keywords: 'order', run: (cb) => cb.onOpenVoucher('Sales Order') },
  { id: 'v_po', label: 'Purchase Order', hotkey: 'u', section: 'Vouchers', keywords: 'order', run: (cb) => cb.onOpenVoucher('Purchase Order') },
  { id: 'v_deln', label: 'Delivery Note (Challan)', hotkey: 'd', section: 'Vouchers', keywords: 'challan dispatch', run: (cb) => cb.onOpenVoucher('Delivery Note') },
  { id: 'v_rcptn', label: 'Receipt Note (GRN)', hotkey: 'g', section: 'Vouchers', keywords: 'grn goods receipt', run: (cb) => cb.onOpenVoucher('Receipt Note') },
  { id: 'v_matout', label: 'Material Out', hotkey: 'm', section: 'Vouchers', keywords: 'job work', run: (cb) => cb.onOpenVoucher('Material Out') },
  { id: 'v_matin', label: 'Material In', hotkey: 'i', section: 'Vouchers', keywords: 'job work', run: (cb) => cb.onOpenVoucher('Material In') },
  { id: 'v_rejin', label: 'Rejections In', hotkey: 'j', section: 'Vouchers', keywords: 'rejection customer return inward challan', run: (cb) => cb.onOpenVoucher('Rejections In') },
  { id: 'v_rejout', label: 'Rejections Out', hotkey: 'k', section: 'Vouchers', keywords: 'rejection supplier return outward challan', run: (cb) => cb.onOpenVoucher('Rejections Out') },
  { id: 'v_other', label: 'Other Voucher Options...', hotkey: 'x', shortcut: 'F10', section: 'Vouchers', keywords: 'more types', run: (cb) => cb.onOpenOtherVouchers() },
];

function renderMnemonic(label: string, hotkey: string, selected: boolean) {
  const idx = label.toLowerCase().indexOf(hotkey.toLowerCase());
  const accentCls = selected
    ? 'font-bold underline decoration-[1.5px] underline-offset-[3px] text-[#5eead4]'
    : 'font-bold underline decoration-[1.5px] underline-offset-[3px] text-[#095e54] dark:text-[#5eead4]';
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

interface ColumnGroupDef {
  subTitle?: string;
  ids: string[];
}

const EMBEDDED_COLUMNS: {
  title: string;
  subtitle: string;
  icon: ComponentType<{ className?: string }>;
  fullSpan?: boolean;
  groups: ColumnGroupDef[];
}[] = [
  {
    title: 'Masters & Accounts',
    subtitle: 'Chart of accounts & ledger setup',
    icon: Layers,
    groups: [
      { ids: ['create_master', 'alter_master', 'coa_root', 'multi_ledger_root'] },
    ],
  },
  {
    title: 'Transactions & Vouchers',
    subtitle: 'Daily billing, entries & payroll',
    icon: ReceiptText,
    groups: [
      { ids: ['v_sales_root', 'v_purchase_root', 'vouchers', 'v_receipt_root', 'v_journal_root', 'day_book', 'payroll_entry'] },
    ],
  },
  {
    title: 'Banking, Company & Utilities',
    subtitle: 'BRS, company controls & data tools',
    icon: Landmark,
    groups: [
      { ids: ['banking', 'brs_root', 'company', 'features_root', 'settings_root', 'utilities'] },
    ],
  },
  {
    title: 'Reports & Statutory Compliance',
    subtitle: 'Financial statements, books, GST & analysis',
    icon: BarChart3,
    fullSpan: true,
    groups: [
      { subTitle: 'Final Accounts', ids: ['bs', 'pnl', 'tb'] },
      { subTitle: 'Books & Inventory', ids: ['ledger_stmt_root', 'stock_sum', 'outstandings'] },
      { subTitle: 'Taxation & Analytics', ids: ['taxation', 'ratios', 'more_reports', 'dashboard_overview'] },
    ],
  },
];

export function ClassicControlMenu({
  variant,
  companyName,
  activeCompanyId,
  isActive = true,
  onClose,
  callbacks,
}: ClassicControlMenuProps) {
  const [groupId, setGroupId] = useState<string | null>(null);
  const [selIdx, setSelIdx] = useState(variant === 'embedded' ? 4 : 0);
  const [rootLastIdx, setRootLastIdx] = useState(variant === 'embedded' ? 4 : 0);
  const [query, setQuery] = useState('');
  const [showFilter, setShowFilter] = useState(variant === 'drawer');
  const recentScreens = useMemo(
    () => (variant === 'embedded' ? loadRecentReports().slice(0, 5) : []),
    [variant, isActive]
  );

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

  // Ordered flat list matches visual column order at root so keyboard arrows move naturally.
  const orderedColumns = useMemo(() => {
    const byId = new Map<string, MenuNode>(CONTROL_MENU_TREE.map((n) => [n.id, n]));
    const cols: {
      title: string;
      subtitle: string;
      fullSpan?: boolean;
      icon: ComponentType<{ className?: string }>;
      groups: { subTitle?: string; items: { node: MenuNode; flatIdx: number }[] }[];
    }[] = [];
    let idx = 0;
    for (const def of EMBEDDED_COLUMNS) {
      const groups: { subTitle?: string; items: { node: MenuNode; flatIdx: number }[] }[] = [];
      for (const grp of def.groups) {
        const items: { node: MenuNode; flatIdx: number }[] = [];
        for (const id of grp.ids) {
          const node = byId.get(id);
          if (node) {
            items.push({ node, flatIdx: idx });
            idx += 1;
          }
        }
        groups.push({ subTitle: grp.subTitle, items });
      }
      cols.push({
        title: def.title,
        subtitle: def.subtitle,
        fullSpan: def.fullSpan,
        icon: def.icon,
        groups,
      });
    }
    return cols;
  }, []);

  const currentNodes: MenuNode[] = useMemo(() => {
    if (activeGroup) return activeGroup.children;
    const flat: MenuNode[] = [];
    for (const col of orderedColumns) {
      for (const grp of col.groups) {
        for (const item of grp.items) flat.push(item.node);
      }
    }
    return flat;
  }, [activeGroup, orderedColumns]);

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
    for (const leaf of EXTRA_SEARCH_LEAVES) {
      const hay = `${leaf.label} ${leaf.section || ''} ${leaf.keywords || ''}`.toLowerCase();
      if (hay.includes(q)) {
        hits.push({
          id: leaf.id,
          label: leaf.label,
          groupLabel: leaf.section || 'Vouchers',
          shortcut: leaf.shortcut,
          leaf,
        });
      }
    }
    return hits;
  }, [query]);

  const isSearching = query.trim().length > 0;
  const visibleCount = isSearching ? searchHits.length : currentNodes.length;

  useEffect(() => {
    setSelIdx(query.trim().length > 0 ? 0 : variant === 'embedded' && !groupId ? 4 : 0);
  }, [query, variant, groupId]);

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
    if (isSearching) {
      setQuery('');
      return;
    }
    if (activeGroup) {
      setGroupId(null);
      setSelIdx(rootLastIdx);
      if (variant === 'embedded' && showFilter) {
        setShowFilter(false);
        filterRef.current?.blur();
      }
      return;
    }
    if (variant === 'embedded' && showFilter) {
      setShowFilter(false);
      filterRef.current?.blur();
      return;
    }
    onClose?.();
  };

  const moveSpatial = (dir: 'up' | 'down' | 'left' | 'right'): boolean => {
    if (visibleCount <= 1) return false;
    const currEl = rowRefs.current[selIdx];
    if (!currEl) return false;
    const curr = currEl.getBoundingClientRect();
    const currMidX = curr.left + curr.width / 2;
    const currMidY = curr.top + curr.height / 2;

    const candidates: { idx: number; rect: DOMRect; cx: number; cy: number }[] = [];
    for (let i = 0; i < visibleCount; i++) {
      if (i === selIdx) continue;
      const el = rowRefs.current[i];
      if (!el || el.offsetParent === null) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      candidates.push({
        idx: i,
        rect,
        cx: rect.left + rect.width / 2,
        cy: rect.top + rect.height / 2,
      });
    }
    if (candidates.length === 0) return false;

    const horizOverlap = (a: DOMRect, b: DOMRect) =>
      Math.min(a.right, b.right) - Math.max(a.left, b.left) > 8;

    if (dir === 'down' || dir === 'up') {
      const sign = dir === 'down' ? 1 : -1;
      const directional = candidates.filter((c) => (c.cy - currMidY) * sign > 4);
      const sameCol = directional.filter((c) => horizOverlap(curr, c.rect));
      if (sameCol.length > 0) {
        sameCol.sort((a, b) => Math.abs(a.cy - currMidY) - Math.abs(b.cy - currMidY));
        setSelIdx(sameCol[0].idx);
        return true;
      }
      if (directional.length > 0) {
        directional.sort((a, b) => {
          const dyA = Math.abs(a.cy - currMidY);
          const dyB = Math.abs(b.cy - currMidY);
          const dxA = Math.abs(a.cx - currMidX);
          const dxB = Math.abs(b.cx - currMidX);
          return dyA * 2 + dxA - (dyB * 2 + dxB);
        });
        setSelIdx(directional[0].idx);
        return true;
      }
      // Wrap within the same horizontal column first, otherwise closest column at opposite edge.
      const colAll = candidates.filter((c) => horizOverlap(curr, c.rect));
      const pool = colAll.length > 0 ? colAll : candidates;
      pool.sort((a, b) =>
        dir === 'down'
          ? a.cy - b.cy || Math.abs(a.cx - currMidX) - Math.abs(b.cx - currMidX)
          : b.cy - a.cy || Math.abs(a.cx - currMidX) - Math.abs(b.cx - currMidX)
      );
      setSelIdx(pool[0].idx);
      return true;
    }

    // Left / Right (with wrap-around to opposite edge column)
    const sign = dir === 'right' ? 1 : -1;
    const directional = candidates.filter((c) => (c.cx - currMidX) * sign > 8);
    if (directional.length === 0) {
      // Only wrap horizontally at root/search (inside submenu, ArrowLeft steps back when at edge)
      if (activeGroup && dir === 'left') return false;
      const nonSameCol = candidates.filter((c) => !horizOverlap(curr, c.rect));
      if (nonSameCol.length === 0) return false;
      nonSameCol.sort((a, b) => {
        const dyA = Math.abs(a.cy - currMidY);
        const dyB = Math.abs(b.cy - currMidY);
        return (
          (dir === 'right' ? a.cx - b.cx : b.cx - a.cx) * 0.25 +
          (dyA - dyB)
        );
      });
      // Pick closest vertically among candidates in the farthest opposite column
      const extremeX = dir === 'right'
        ? Math.min(...nonSameCol.map((c) => c.cx))
        : Math.max(...nonSameCol.map((c) => c.cx));
      const edgePool = nonSameCol.filter((c) => Math.abs(c.cx - extremeX) < 40);
      edgePool.sort((a, b) => Math.abs(a.cy - currMidY) - Math.abs(b.cy - currMidY));
      setSelIdx((edgePool[0] || nonSameCol[0]).idx);
      return true;
    }

    const sameRow = directional.filter(
      (c) => Math.abs(c.cy - currMidY) <= Math.max(curr.height, c.rect.height) * 0.85
    );
    if (sameRow.length > 0) {
      sameRow.sort(
        (a, b) =>
          Math.abs(a.cx - currMidX) - Math.abs(b.cx - currMidX) ||
          Math.abs(a.cy - currMidY) - Math.abs(b.cy - currMidY)
      );
      setSelIdx(sameRow[0].idx);
      return true;
    }

    // Nearest adjacent column when row heights differ slightly across grid sections.
    const nextCol = directional.filter((c) => !horizOverlap(curr, c.rect));
    const pool = nextCol.length > 0 ? nextCol : directional;
    pool.sort((a, b) => {
      const dxA = Math.abs(a.cx - currMidX);
      const dxB = Math.abs(b.cx - currMidX);
      const dyA = Math.abs(a.cy - currMidY);
      const dyB = Math.abs(b.cy - currMidY);
      return dyA * 2.5 + dxA - (dyB * 2.5 + dxB);
    });
    setSelIdx(pool[0].idx);
    return true;
  };

  // Capture-phase keyboard handler: True 2D spatial arrows, Home/End, Enter, Esc, '/' filter, single-letter hotkeys
  useEffect(() => {
    if (!isActive) return;
    const onKey = (e: KeyboardEvent) => {
      if (
        variant === 'embedded' &&
        document.querySelector('[role="dialog"], [aria-modal="true"], [data-sa-top-dropdown="true"]')
      ) {
        return;
      }
      if (e.ctrlKey || e.altKey || e.metaKey) return;

      const target = e.target as HTMLElement | null;
      const inOurFilter = target === filterRef.current;
      const tag = target?.tagName;

      if (e.key === 'Escape') {
        if (isSearching || activeGroup || variant === 'drawer' || (variant === 'embedded' && (showFilter || inOurFilter))) {
          e.preventDefault();
          e.stopPropagation();
          stepBack();
        }
        return;
      }

      if (!inOurFilter && (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA')) return;

      const allowSpatialLR = !inOurFilter || query.length === 0;

      if (e.key === 'ArrowDown') {
        if (visibleCount === 0) return;
        e.preventDefault();
        e.stopPropagation();
        if (!moveSpatial('down')) {
          setSelIdx((i) => (i + 1) % visibleCount);
        }
        return;
      }
      if (e.key === 'ArrowUp') {
        if (visibleCount === 0) return;
        e.preventDefault();
        e.stopPropagation();
        if (!moveSpatial('up')) {
          setSelIdx((i) => (i - 1 + visibleCount) % visibleCount);
        }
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
      if (e.key === 'ArrowRight' && allowSpatialLR) {
        e.preventDefault();
        e.stopPropagation();
        if (!moveSpatial('right') && !isSearching) {
          const node = currentNodes[selIdx];
          if (node && isMenuGroup(node)) {
            activateNode(node, selIdx);
          }
        }
        return;
      }
      if (e.key === 'ArrowLeft' && allowSpatialLR) {
        e.preventDefault();
        e.stopPropagation();
        if (!moveSpatial('left') && activeGroup && !isSearching) {
          stepBack();
        }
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

    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  useEffect(() => {
    if (variant === 'drawer') {
      setGroupId(null);
      setSelIdx(0);
      setQuery('');
      setShowFilter(true);
      setTimeout(() => filterRef.current?.focus(), 20);
    }
  }, [variant]);

  const renderCommandRow = (node: MenuNode, flatIdx: number, showDesc = false, compact = false) => {
    const selected = flatIdx === selIdx;
    const group = isMenuGroup(node);

    return (
      <button
        key={node.id}
        ref={(el) => {
          rowRefs.current[flatIdx] = el;
        }}
        type="button"
        data-sa-menu-row="1"
        role="menuitem"
        title={group && node.subtitle ? node.subtitle : undefined}
        onMouseEnter={() => setSelIdx(flatIdx)}
        onClick={() => activateNode(node, flatIdx)}
        className={`w-full rounded-none flex items-center justify-between gap-3 text-left cursor-pointer transition-colors duration-75 ${
          compact ? 'sa-desk-cmd-row' : 'px-3.5 py-2'
        } ${
          selected
            ? 'bg-[#152c4e] dark:bg-[#0d7468] text-white'
            : 'text-[var(--sa-text)] hover:bg-[var(--sa-surface-alt)]'
        }`}
      >
        <div className="min-w-0">
          <div
            className={`${
              compact ? 'text-[12.5px] leading-tight' : 'text-[13.5px] leading-snug'
            } truncate ${selected ? 'font-semibold' : 'font-medium'}`}
          >
            {renderMnemonic(node.label, node.hotkey, selected)}
          </div>
          {showDesc && group && node.subtitle && (
            <div
              className={`text-[11px] truncate mt-0.5 ${
                selected ? 'text-white/80' : 'text-[var(--sa-muted)]'
              }`}
            >
              {node.subtitle}
            </div>
          )}
        </div>
        <span className="flex items-center gap-1.5 shrink-0">
          {!group && node.shortcut && (
            <span
              className={`font-mono text-[10.5px] font-semibold tracking-tight tabular-nums ${
                selected ? 'text-[#5eead4]' : 'text-[var(--sa-muted)]'
              }`}
            >
              {node.shortcut}
            </span>
          )}
          {group && (
            <ChevronRight
              className={`w-3.5 h-3.5 ${selected ? 'text-[#5eead4]' : 'text-[var(--sa-muted)]'}`}
            />
          )}
        </span>
      </button>
    );
  };

  const renderSearchGrid = (colsClass: string) =>
    searchHits.length === 0 ? (
      <div className="px-4 py-12 text-center text-[13px] text-[var(--sa-muted)]">
        No command matches &ldquo;{query}&rdquo;.
      </div>
    ) : (
      <div className={`grid ${colsClass} border border-[var(--sa-border)] divide-y sm:divide-y-0 divide-[var(--sa-border)]`}>
        {searchHits.map((hit, idx) => {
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
              className={`w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left cursor-pointer border-b border-r border-[var(--sa-border)] transition-colors duration-75 ${
                selected
                  ? 'bg-[#152c4e] dark:bg-[#0d7468] text-white'
                  : 'text-[var(--sa-text)] hover:bg-[var(--sa-surface-alt)]'
              }`}
            >
              <div className="min-w-0">
                <div className={`text-[13.5px] truncate ${selected ? 'font-semibold' : 'font-medium'}`}>
                  {hit.label}
                </div>
                <div
                  className={`text-[11px] truncate mt-0.5 ${
                    selected ? 'text-white/80' : 'text-[var(--sa-muted)]'
                  }`}
                >
                  {hit.groupLabel}
                </div>
              </div>
              {hit.shortcut && (
                <span
                  className={`font-mono text-[10.5px] font-semibold shrink-0 tabular-nums ${
                    selected ? 'text-[#5eead4]' : 'text-[var(--sa-muted)]'
                  }`}
                >
                  {hit.shortcut}
                </span>
              )}
            </button>
          );
        })}
      </div>
    );

  const renderSubmenuPanel = (colsClass: string) => {
    if (!activeGroup) return null;
    const grouped: { section: string; items: { node: MenuNode; idx: number }[] }[] = [];
    activeGroup.children.forEach((child, idx) => {
      const sec = child.section || 'Options';
      const existing = grouped.find((g) => g.section === sec);
      if (existing) existing.items.push({ node: child, idx });
      else grouped.push({ section: sec, items: [{ node: child, idx }] });
    });

    return (
      <div className="flex flex-col h-full min-h-0">
        <div className="px-4 py-2.5 bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={stepBack}
              className="sa-btn !rounded-[2px] !min-h-[28px] !px-2.5 !text-[11.5px]"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>All Menus</span>
            </button>
            <div className="min-w-0">
              <h2 className="font-display text-[15px] font-bold text-[#152c4e] dark:text-white truncate leading-tight">
                {activeGroup.label}
              </h2>
              {activeGroup.subtitle && (
                <p className="text-[11.5px] text-[var(--sa-muted)] truncate mt-0.5">
                  {activeGroup.subtitle}
                </p>
              )}
            </div>
          </div>
          <span className="font-mono text-[11px] text-[var(--sa-muted)] whitespace-nowrap shrink-0">
            Esc or ← Back
          </span>
        </div>

        <div className={`grid ${colsClass} divide-y sm:divide-y-0 sm:divide-x divide-[var(--sa-border)] border-b border-[var(--sa-border)]`}>
          {grouped.map((g) => (
            <div key={g.section} className="min-w-0">
              <div className="px-3.5 py-2 bg-[var(--sa-surface-alt)]/60 border-b border-[var(--sa-border)] text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#095e54] dark:text-[#5eead4]">
                {g.section}
              </div>
              <div className="divide-y divide-[var(--sa-border)]/70">
                {g.items.map(({ node, idx }) => renderCommandRow(node, idx, false))}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  };

  const renderNavigatorSurface = (isDrawer: boolean) => (
    <div
      className={`w-full h-full min-h-0 flex flex-col bg-[var(--sa-surface)] overflow-hidden ${
        isDrawer
          ? 'max-w-[1280px] mx-auto border border-[var(--sa-border-strong)] rounded-[2px] shadow-[0_24px_60px_rgba(15,23,42,0.38)]'
          : 'border border-[var(--sa-border-strong)] rounded-[2px] shadow-[0_6px_24px_-18px_rgba(15,23,42,0.28)]'
      }`}
    >
      {/* Authoritative Financial Navy ERP Window Title Bar */}
      <div className="h-8 px-3.5 bg-[#152c4e] dark:bg-[#132238] text-white border-b border-black/25 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-mono text-[10.5px] font-bold text-[#5eead4] uppercase tracking-wider shrink-0">
            {isDrawer ? 'CMD' : 'ERP'}
          </span>
          <span className="text-white/35" aria-hidden="true">|</span>
          <span className="text-[11.5px] font-bold uppercase tracking-[0.08em] truncate">
            {activeGroup
              ? `Gateway of ${companyName || 'Smart Accounting'} — ${activeGroup.label}`
              : `Gateway of ${companyName || 'Smart Accounting'}`}
          </span>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <span className="hidden sm:inline font-mono text-[10.5px] text-white/75 whitespace-nowrap">
            Press underlined key or / to search
          </span>
          {isDrawer && onClose && (
            <button
              type="button"
              onClick={onClose}
              title="Close (Esc)"
              aria-label="Close command menu"
              className="px-1.5 py-0.5 rounded-[2px] hover:bg-white/15 text-[11px] font-mono inline-flex items-center gap-1 cursor-pointer shrink-0"
            >
              <span>Esc</span>
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Crisp Ruled Search / Quick-Jump Bar */}
      <div
        className={`px-3.5 ${
          isDrawer ? 'py-2' : 'py-1'
        } bg-[var(--sa-surface)] border-b border-[var(--sa-border-strong)] flex items-center gap-2 shrink-0`}
      >
        <Search className="w-3.5 h-3.5 text-[var(--sa-accent-text)] shrink-0" />
        <input
          ref={filterRef}
          type="text"
          value={query}
          onFocus={() => setShowFilter(true)}
          onBlur={() => {
            if (!isDrawer && !query) setShowFilter(false);
          }}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={`Go to any voucher, master, ledger, or report${companyName ? ` in ${companyName}` : ''}…`}
          className="w-full bg-transparent text-[13px] font-medium text-[var(--sa-text)] placeholder:text-[var(--sa-muted)] focus:outline-none"
        />
        {query && (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              filterRef.current?.focus();
            }}
            className="text-[var(--sa-muted)] hover:text-[var(--sa-text)] cursor-pointer shrink-0"
            aria-label="Clear filter"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
        <span className="hidden sm:inline-flex items-center gap-1.5 font-mono text-[10.5px] text-[var(--sa-muted)] whitespace-nowrap shrink-0">
          {!isDrawer && <span>/</span>}
          {!isDrawer && <span aria-hidden="true">·</span>}
          <span>Alt+Q</span>
        </span>
      </div>

      {/* Recent Quick-Jump Strip (Embedded Smart Desk root only) */}
      {!isDrawer && !isSearching && !activeGroup && recentScreens.length > 0 && (
        <div className="px-3.5 py-0.5 bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border)] flex items-center gap-2 overflow-x-auto no-scrollbar shrink-0">
          <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-[0.06em] text-[var(--sa-muted)] shrink-0">
            <Clock className="w-3 h-3 text-[var(--sa-accent-text)]" />
            <span>Recent</span>
          </span>
          <div className="flex items-center divide-x divide-[var(--sa-border)]">
            {recentScreens.map((rec) => (
              <button
                key={rec.screen}
                type="button"
                onClick={() => patchedCallbacks.onNavigate(rec.screen)}
                className="px-2 py-0.5 text-[11px] font-medium text-[var(--sa-text-secondary)] hover:text-[#152c4e] dark:hover:text-[#5eead4] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                {rec.title}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Unified Hairline-Ruled Classic Accounting Menu Matrix */}
      <div
        className={`flex-1 min-h-0 flex flex-col ${
          isSearching || activeGroup ? 'overflow-y-auto' : 'overflow-y-auto lg:overflow-hidden'
        }`}
        role="menu"
        aria-label="Command Navigator"
      >
        {isSearching ? (
          <div className="p-4 flex-1">
            {renderSearchGrid('grid-cols-1 sm:grid-cols-2 lg:grid-cols-3')}
          </div>
        ) : activeGroup ? (
          <div className="flex-1 min-h-0 flex flex-col">
            {renderSubmenuPanel('grid-cols-1 sm:grid-cols-2 lg:grid-cols-3')}
          </div>
        ) : (
          <div className="flex-1 flex flex-col min-h-0">
            {/* Top 3-Column Ruled Ledger Section */}
            <div className="grid grid-cols-1 lg:grid-cols-3 lg:divide-x divide-[var(--sa-border-strong)] border-b border-[var(--sa-border-strong)] flex-1 min-h-0">
              {orderedColumns
                .filter((col) => !col.fullSpan)
                .map((col, colIdx) => {
                  const Icon = col.icon;
                  return (
                    <section
                      key={col.title}
                      className="min-w-0 flex flex-col border-b lg:border-b-0 border-[var(--sa-border-strong)] last:border-b-0"
                    >
                      <div className="px-3 py-1 bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] flex items-center justify-between gap-2 shrink-0">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-mono text-[10px] font-bold text-[var(--sa-accent-text)] tabular-nums">
                            0{colIdx + 1}
                          </span>
                          <Icon className="w-3.5 h-3.5 shrink-0 text-[#152c4e] dark:text-[#cbd8ea]" />
                          <span className="text-[10.5px] font-bold uppercase tracking-[0.07em] truncate text-[#152c4e] dark:text-[#eef4fb]">
                            {col.title}
                          </span>
                        </div>
                      </div>
                      <div className="flex-1 flex flex-col divide-y divide-[var(--sa-border)]/70">
                        {col.groups.map((grp, gIdx) => (
                          <div
                            key={grp.subTitle || gIdx}
                            className="flex-1 flex flex-col divide-y divide-[var(--sa-border)]/70"
                          >
                            {grp.items.map(({ node, flatIdx }) =>
                              renderCommandRow(node, flatIdx, false, !isDrawer)
                            )}
                          </div>
                        ))}
                      </div>
                    </section>
                  );
                })}
            </div>

            {/* Bottom Full-Width Reports & Statutory Band */}
            {orderedColumns
              .filter((col) => Boolean(col.fullSpan))
              .map((col) => {
                const Icon = col.icon;
                return (
                  <section key={col.title} className="min-w-0 flex flex-col shrink-0">
                    <div className="px-3 py-1 bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] flex items-center justify-between gap-2 shrink-0">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono text-[10px] font-bold text-[var(--sa-accent-text)] tabular-nums">
                          04
                        </span>
                        <Icon className="w-3.5 h-3.5 shrink-0 text-[#152c4e] dark:text-[#cbd8ea]" />
                        <span className="text-[10.5px] font-bold uppercase tracking-[0.07em] truncate text-[#152c4e] dark:text-[#eef4fb]">
                          {col.title}
                        </span>
                      </div>
                      <span className="hidden sm:inline text-[10.5px] text-[var(--sa-muted)] truncate">
                        {col.subtitle}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[var(--sa-border)]">
                      {col.groups.map((grp, gIdx) => (
                        <div key={grp.subTitle || gIdx} className="min-w-0 flex flex-col">
                          {grp.subTitle && (
                            <div className="px-3 py-1 bg-[var(--sa-surface-alt)]/50 border-b border-[var(--sa-border)] text-[9.5px] font-bold uppercase tracking-[0.08em] text-[#095e54] dark:text-[#5eead4]">
                              {grp.subTitle}
                            </div>
                          )}
                          <div className="divide-y divide-[var(--sa-border)]/70">
                            {grp.items.map(({ node, flatIdx }) =>
                              renderCommandRow(node, flatIdx, false, !isDrawer)
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                );
              })}
          </div>
        )}
      </div>

      {/* Classic ERP Keyboard Reference Footer Bar */}
      <div className="px-3.5 py-1 bg-[var(--sa-surface-alt)] border-t border-[var(--sa-border-strong)] text-[10.5px] text-[var(--sa-muted)] flex flex-wrap items-center justify-between gap-2 shrink-0">
        <span className="inline-flex items-center gap-3 flex-wrap">
          <span className="inline-flex items-center gap-1">
            <span className="font-mono font-semibold text-[#152c4e] dark:text-[#5eead4]">↑ ↓</span>
            <span>Move</span>
          </span>
          <span className="text-[var(--sa-border-strong)]" aria-hidden="true">|</span>
          <span className="inline-flex items-center gap-1">
            <span className="font-mono font-semibold text-[#152c4e] dark:text-[#5eead4]">← →</span>
            <span>Columns</span>
          </span>
          <span className="text-[var(--sa-border-strong)]" aria-hidden="true">|</span>
          <span>Underlined letter jumps directly</span>
        </span>
        <span className="inline-flex items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <CornerDownLeft className="w-3 h-3 text-[var(--sa-accent-text)]" />
            <span className="font-medium text-[var(--sa-text)]">Open</span>
          </span>
          <span className="text-[var(--sa-border-strong)]" aria-hidden="true">|</span>
          {isDrawer ? (
            <span>
              <span className="font-mono font-semibold text-[#152c4e] dark:text-[#5eead4]">Esc</span>{' '}
              Back / Close
            </span>
          ) : activeGroup || isSearching ? (
            <span>
              <span className="font-mono font-semibold text-[#152c4e] dark:text-[#5eead4]">Esc</span>{' '}
              Back
            </span>
          ) : (
            <span>
              <span className="font-mono font-semibold text-[#152c4e] dark:text-[#5eead4]">/</span>{' '}
              Search
            </span>
          )}
        </span>
      </div>
    </div>
  );

  // DRAWER VARIANT: Full-Screen Command Navigator (Alt+Q anywhere)
  if (variant === 'drawer') {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command Navigator"
        className="fixed inset-0 z-50 bg-slate-950/55 flex p-2 sm:p-4 no-print"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) onClose?.();
        }}
      >
        {renderNavigatorSurface(true)}
      </div>
    );
  }

  // EMBEDDED VARIANT: Full-Screen Command Navigator on Smart Desk
  return renderNavigatorSurface(false);
}
