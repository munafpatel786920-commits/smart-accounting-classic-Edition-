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
    shortcut: 'F5',
    section: 'Transactions',
    keywords: 'payment voucher entry transaction cash bank expense bill',
    run: (cb) => cb.onOpenVoucher('Payment'),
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
    subtitle: 'Auto BRS, Cheque Register, Cheque Print, Deposit Slip, PDC',
    children: [
      { id: 'bk_brs', label: 'Bank Reconciliation (Auto BRS)', hotkey: 'r', shortcut: 'Ctrl+B', section: 'Reconciliation', keywords: 'brs reconcile auto statement csv excel import', run: (cb) => cb.onNavigate('bank_reconciliation') },
      { id: 'bk_chq_reg', label: 'Cheque Register & Cheque Books', hotkey: 'g', section: 'Cheques & Print', keywords: 'cheque register book range series available issued cancelled leaf', run: (cb) => cb.onNavigate('banking_cheques', { reportTab: 'cheque_register' }) },
      { id: 'bk_chq', label: 'Cheque Print, Deposit Slip & Advice', hotkey: 'p', section: 'Cheques & Print', keywords: 'cheque print deposit slip payment advice pdc post dated hdfc sbi icici axis', run: (cb) => cb.onNavigate('banking_cheques') },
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

// Keep individual voucher types discoverable when typing in the inline '/' menu filter.
const EXTRA_SEARCH_LEAVES: MenuLeaf[] = [
  { id: 'v_sales', label: 'Sales Invoice', hotkey: 's', shortcut: 'F8', section: 'Vouchers', keywords: 'bill gst invoice sell', run: (cb) => cb.onOpenVoucher('Sales') },
  { id: 'v_purchase', label: 'Purchase Invoice', hotkey: 'p', shortcut: 'F9', section: 'Vouchers', keywords: 'buy supplier bill', run: (cb) => cb.onOpenVoucher('Purchase') },
  { id: 'v_payment', label: 'Payment Entry', hotkey: 'y', shortcut: 'F5', section: 'Vouchers', keywords: 'pay cash bank expense', run: (cb) => cb.onOpenVoucher('Payment') },
  { id: 'v_receipt', label: 'Receipt Entry', hotkey: 'r', shortcut: 'F6', section: 'Vouchers', keywords: 'receive collection income', run: (cb) => cb.onOpenVoucher('Receipt') },
  { id: 'v_journal', label: 'Journal Entry', hotkey: 'j', shortcut: 'F7', section: 'Vouchers', keywords: 'adjustment jv', run: (cb) => cb.onOpenVoucher('Journal') },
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

const EMBEDDED_COLUMNS: { title: string; subtitle: string; ids: string[] }[] = [
  {
    title: 'Vouchers & Masters',
    subtitle: 'Daily entries & setup',
    ids: ['vouchers', 'day_book', 'create_master', 'alter_master'],
  },
  {
    title: 'Banking, Payroll & Tax',
    subtitle: 'Accounts, TDS, GST & ageing',
    ids: ['banking', 'payroll_entry', 'taxation', 'outstandings'],
  },
  {
    title: 'Financial Reports',
    subtitle: 'Live statements & inventory',
    ids: ['dashboard_overview', 'bs', 'pnl', 'tb', 'stock_sum'],
  },
  {
    title: 'Analysis & System',
    subtitle: 'Ratios, registers & tools',
    ids: ['ratios', 'more_reports', 'company', 'utilities'],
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
  const [selIdx, setSelIdx] = useState(0);
  const [rootLastIdx, setRootLastIdx] = useState(0);
  const [query, setQuery] = useState('');
  const [showFilter, setShowFilter] = useState(variant === 'drawer');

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
    const cols: { title: string; subtitle: string; items: { node: MenuNode; flatIdx: number }[] }[] = [];
    let idx = 0;
    for (const def of EMBEDDED_COLUMNS) {
      const items: { node: MenuNode; flatIdx: number }[] = [];
      for (const id of def.ids) {
        const node = byId.get(id);
        if (node) {
          items.push({ node, flatIdx: idx });
          idx += 1;
        }
      }
      cols.push({ title: def.title, subtitle: def.subtitle, items });
    }
    return cols;
  }, []);

  const currentNodes: MenuNode[] = useMemo(() => {
    if (activeGroup) return activeGroup.children;
    const flat: MenuNode[] = [];
    for (const col of orderedColumns) {
      for (const item of col.items) flat.push(item.node);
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

  const jumpColumn = (dir: 1 | -1): boolean => {
    if (activeGroup || isSearching) return false;
    let colIdx = -1;
    let rowIdx = 0;
    for (let c = 0; c < orderedColumns.length; c++) {
      const r = orderedColumns[c].items.findIndex((it) => it.flatIdx === selIdx);
      if (r !== -1) {
        colIdx = c;
        rowIdx = r;
        break;
      }
    }
    if (colIdx === -1) return false;
    const nextColIdx = (colIdx + dir + orderedColumns.length) % orderedColumns.length;
    const nextItems = orderedColumns[nextColIdx].items;
    if (nextItems.length === 0) return false;
    setSelIdx(nextItems[Math.min(rowIdx, nextItems.length - 1)].flatIdx);
    return true;
  };

  // Capture-phase keyboard handler: Arrows (2D across columns at root), Home/End, Enter, Esc, '/' filter, single-letter hotkeys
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
        if (variant === 'embedded') {
          const node = currentNodes[selIdx];
          if (node && isMenuGroup(node)) {
            e.preventDefault();
            e.stopPropagation();
            activateNode(node, selIdx);
          }
          return;
        }
        if (!activeGroup) {
          if (jumpColumn(1)) {
            e.preventDefault();
            e.stopPropagation();
          }
          return;
        }
        const node = currentNodes[selIdx];
        if (node && isMenuGroup(node)) {
          e.preventDefault();
          e.stopPropagation();
          activateNode(node, selIdx);
        }
        return;
      }
      if (e.key === 'ArrowLeft' && !isSearching && !inOurFilter) {
        if (activeGroup) {
          e.preventDefault();
          e.stopPropagation();
          stepBack();
        } else if (variant !== 'embedded' && jumpColumn(-1)) {
          e.preventDefault();
          e.stopPropagation();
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
        className={`w-full rounded-[3px] flex items-center justify-between gap-2 text-left cursor-pointer transition-colors duration-150 ${
          compact ? 'sa-desk-cmd-row' : 'px-3 py-2'
        } ${
          selected
            ? 'bg-[#0d6e66] dark:bg-[#0f766e] text-white'
            : 'text-[var(--sa-text)] hover:bg-[var(--sa-surface-hover)]'
        }`}
      >
        <div className="min-w-0">
          <div className={`${compact ? 'text-[13px] leading-snug' : 'text-[13.5px] leading-snug'} truncate ${selected ? 'font-semibold' : 'font-medium'}`}>
            {renderMnemonic(node.label, node.hotkey, selected)}
          </div>
          {showDesc && group && node.subtitle && (
            <div className={`${compact ? 'sa-desk-cmd-sub ' : ''}text-[11px] truncate mt-0.5 ${selected ? 'text-teal-100/90' : 'text-[var(--sa-muted)]'}`}>
              {node.subtitle}
            </div>
          )}
        </div>
        <span className="flex items-center gap-1.5 shrink-0">
          {!group && node.shortcut && (
            <span className={`font-mono text-[11px] ${selected ? 'text-teal-100' : 'text-[var(--sa-muted)]'}`}>
              {node.shortcut}
            </span>
          )}
          {group && (
            <ChevronRight className={`w-3.5 h-3.5 ${selected ? 'text-teal-100' : 'text-[var(--sa-muted)]'}`} />
          )}
        </span>
      </button>
    );
  };

  const renderSearchGrid = (colsClass: string) =>
    searchHits.length === 0 ? (
      <div className="px-4 py-10 text-center text-[13px] text-[var(--sa-muted)]">
        No command matches &ldquo;{query}&rdquo;.
      </div>
    ) : (
      <div className={`grid ${colsClass} gap-1.5`}>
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
              className={`w-full px-3 py-2 rounded-[3px] flex items-center justify-between gap-2 text-left cursor-pointer transition-colors duration-150 ${
                selected
                  ? 'bg-[#0d6e66] dark:bg-[#0f766e] text-white'
                  : 'text-[var(--sa-text)] hover:bg-[var(--sa-surface-hover)] border border-transparent'
              }`}
            >
              <div className="min-w-0">
                <div className={`text-[13.5px] truncate ${selected ? 'font-semibold' : 'font-medium'}`}>
                  {hit.label}
                </div>
                <div className={`text-[11px] truncate ${selected ? 'text-teal-100' : 'text-[var(--sa-muted)]'}`}>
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
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[var(--sa-border)]">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={stepBack}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[3px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface-alt)] hover:bg-[var(--sa-surface-hover)] text-[12px] font-semibold text-[var(--sa-text)] cursor-pointer whitespace-nowrap shrink-0"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>All Menus</span>
            </button>
            <div className="min-w-0">
              <h2 className="font-display text-[16px] font-bold text-[var(--sa-text)] truncate">
                {activeGroup.label}
              </h2>
              {activeGroup.subtitle && (
                <p className="text-[11.5px] text-[var(--sa-muted)] truncate">{activeGroup.subtitle}</p>
              )}
            </div>
          </div>
          <span className="font-mono text-[11px] text-[var(--sa-muted)] whitespace-nowrap shrink-0">
            Esc or ← Back
          </span>
        </div>

        <div className={`grid ${colsClass} gap-x-6 gap-y-4`}>
          {grouped.map((g) => (
            <div key={g.section} className="min-w-0">
              <div className="px-3 pb-1.5 mb-1 border-b border-[var(--sa-border)] text-[11px] font-bold tracking-[0.04em] text-[var(--sa-accent-text)]">
                {g.section}
              </div>
              <div className="space-y-0.5">
                {g.items.map(({ node, idx }) => renderCommandRow(node, idx, false))}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  };

  // DRAWER VARIANT: Wide Horizontal Spotlight Command Sheet (Alt+Q anywhere)
  if (variant === 'drawer') {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command Navigator"
        className="fixed inset-0 z-50 bg-slate-950/50 flex items-start justify-center pt-[8vh] px-4 pb-6 no-print"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) onClose?.();
        }}
      >
        <div className="w-full max-w-[820px] flex flex-col bg-[var(--sa-surface)] border border-[var(--sa-border-strong)] border-t-[3px] border-t-[var(--sa-navy)] rounded-[4px] shadow-[0_20px_50px_rgba(15,23,42,0.28)] overflow-hidden max-h-[82vh]">
          {/* Integrated Search Header */}
          <div className="px-4 py-3 bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border)] flex items-center gap-3 shrink-0">
            <Search className="w-4 h-4 text-[var(--sa-accent-text)] shrink-0" />
            <input
              ref={filterRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`Jump to any voucher, master, or report${companyName ? ` in ${companyName}` : ''}…`}
              className="w-full bg-transparent text-[14.5px] font-medium text-[var(--sa-text)] placeholder:text-[var(--sa-muted)] focus:outline-none"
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
                <X className="w-4 h-4" />
              </button>
            )}
            <span className="hidden sm:inline font-mono text-[11px] text-[var(--sa-muted)] whitespace-nowrap shrink-0">
              Alt+Q
            </span>
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                title="Close (Esc)"
                className="h-7 w-7 rounded-[3px] hover:bg-[var(--sa-surface-hover)] text-[var(--sa-muted)] hover:text-[var(--sa-text)] inline-flex items-center justify-center cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Wide 2-Column Command Body */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-5" role="menu" aria-label="Command Navigator">
            {isSearching ? (
              renderSearchGrid('grid-cols-1 sm:grid-cols-2')
            ) : activeGroup ? (
              renderSubmenuPanel('grid-cols-1 sm:grid-cols-2')
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-5">
                {orderedColumns.map((col) => (
                  <div key={col.title} className="min-w-0">
                    <div className="px-3 pb-1.5 mb-1 border-b border-[var(--sa-border)] flex items-baseline justify-between gap-2">
                      <span className="text-[12px] font-bold text-[var(--sa-navy)] dark:text-[var(--sa-accent-text)]">
                        {col.title}
                      </span>
                      <span className="text-[11px] text-[var(--sa-muted)] truncate">{col.subtitle}</span>
                    </div>
                    <div className="space-y-0.5">
                      {col.items.map(({ node, flatIdx }) => renderCommandRow(node, flatIdx, false))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="px-4 py-2 bg-[var(--sa-surface-alt)] border-t border-[var(--sa-border)] text-[11px] font-mono text-[var(--sa-muted)] flex flex-wrap items-center justify-between gap-2 shrink-0">
            <span>↑↓ Move · ←→ Columns · Underlined letter jumps</span>
            <span className="inline-flex items-center gap-3">
              <span className="inline-flex items-center gap-1">
                <CornerDownLeft className="w-3 h-3" />
                <span>Open</span>
              </span>
              <span>Esc Back / Close</span>
            </span>
          </div>
        </div>
      </div>
    );
  }

  // EMBEDDED VARIANT: Full-Height Vertical Right-Side Command Board
  return (
    <div
      className="w-full h-full min-h-0 flex flex-col bg-[var(--sa-surface)] border border-[var(--sa-border-strong)] border-t-[3px] border-t-[var(--sa-navy)] rounded-[4px] shadow-[0_1px_4px_rgba(15,31,53,0.06)] overflow-hidden"
      role="menu"
      aria-label="Smart Desk Command Board"
    >
      {/* Navy-Accented Command Board Header + Filter */}
      <div className="px-3 py-2 bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] space-y-1.5 shrink-0">
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            {activeGroup && !isSearching && (
              <button
                type="button"
                onClick={stepBack}
                className="inline-flex items-center justify-center h-6 w-6 rounded-[2px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] hover:bg-[var(--sa-surface-hover)] text-[var(--sa-text)] cursor-pointer shrink-0"
                title="Back to Command Board (Esc)"
                aria-label="Back to Command Board"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
            )}
            <h2 className="font-display text-[13.5px] font-bold text-[var(--sa-navy)] dark:text-[var(--sa-accent-text)] truncate">
              {isSearching
                ? `Matches (${searchHits.length})`
                : activeGroup
                ? activeGroup.label
                : 'Command Board'}
            </h2>
          </div>
          <span className="font-mono text-[10px] font-semibold text-[var(--sa-muted)] uppercase tracking-wider shrink-0">
            {activeGroup && !isSearching ? 'Esc Back' : 'Alt+Q'}
          </span>
        </div>

        <div className="w-full flex items-center gap-1.5 px-2 py-1 rounded-[3px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] focus-within:border-[var(--sa-accent)] transition-colors">
          <Search className="w-3.5 h-3.5 text-[var(--sa-muted)] shrink-0" />
          <input
            ref={filterRef}
            type="text"
            value={query}
            onFocus={() => setShowFilter(true)}
            onBlur={() => {
              if (!query) setShowFilter(false);
            }}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find voucher, ledger, report… (/)"
            className="w-full bg-transparent text-[12px] text-[var(--sa-text)] placeholder:text-[var(--sa-muted)] focus:outline-none"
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
      </div>

      {/* Vertical Menu Body (Stretches Full Height) */}
      <div className="flex-1 min-h-0 overflow-y-auto px-2 py-1.5 flex flex-col">
        {isSearching ? (
          renderSearchGrid('grid-cols-1')
        ) : activeGroup ? (
          renderSubmenuPanel('grid-cols-1')
        ) : (
          <div className="flex-1 flex flex-col justify-between gap-1.5">
            {orderedColumns.map((col) => (
              <div key={col.title} className="min-w-0">
                <div className="px-2 py-0.5 mb-0.5 rounded-[2px] bg-[var(--sa-surface-alt)] border-l-2 border-l-[var(--sa-accent)] flex items-baseline justify-between gap-2">
                  <div className="font-display text-[11px] font-bold uppercase tracking-[0.04em] text-[var(--sa-navy)] dark:text-[var(--sa-accent-text)] truncate">
                    {col.title}
                  </div>
                </div>
                <div className="space-y-px">
                  {col.items.map(({ node, flatIdx }) => renderCommandRow(node, flatIdx, false, true))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="sa-desk-cmd-footer px-2.5 py-1.5 bg-[var(--sa-surface-alt)] border-t border-[var(--sa-border)] flex items-center justify-between gap-2 text-[10.5px] font-mono text-[var(--sa-muted)] shrink-0">
        <span className="truncate">↑↓ Move · → Open · Letter Jump</span>
        <span className="whitespace-nowrap">/ Search</span>
      </div>
    </div>
  );
}
