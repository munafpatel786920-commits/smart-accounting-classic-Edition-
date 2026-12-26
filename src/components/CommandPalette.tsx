import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  FilePlus2,
  BookOpen,
  BarChart3,
  Landmark,
  Boxes,
  FileText,
  ArrowRight,
  Sun,
  Moon,
  Settings,
} from 'lucide-react';
import type { Company, CompanyDataset, ScreenId } from '../types/accounting';
import type { NavOptions } from '../types/workspace';
import { formatDateDisplay, formatMoney } from '../utils/money';
import type { ShortcutMap } from '../utils/shortcuts';

interface CommandItem {
  id: string;
  group: 'Quick Actions' | 'Workspaces & Reports' | 'Ledgers' | 'Stock Items' | 'Recent Vouchers';
  label: string;
  subtitle: string;
  shortcut?: string;
  icon: 'action' | 'report' | 'ledger' | 'stock' | 'voucher' | 'bank' | 'theme' | 'settings';
  run: () => void;
}

export function CommandPalette({
  open,
  onClose,
  company,
  dataset,
  shortcuts,
  theme,
  onToggleTheme,
  onNavigate,
}: {
  open: boolean;
  onClose: () => void;
  company: Company | null;
  dataset: CompanyDataset;
  shortcuts: ShortcutMap;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onNavigate: (screen: ScreenId, opts?: NavOptions) => void;
}) {
  const [query, setQuery] = useState('');
  const [selIdx, setSelIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelIdx(0);
      window.setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [open]);

  const items = useMemo<CommandItem[]>(() => {
    const list: CommandItem[] = [];
    const sym = company?.currencySymbol || '₹';
    const dec = company?.decimalPlaces ?? 2;

    if (company) {
      list.push(
        {
          id: 'act_sales',
          group: 'Quick Actions',
          label: 'Sales Invoice Entry',
          subtitle: 'Create a new Sales Invoice document',
          shortcut: shortcuts.salesVoucher,
          icon: 'action',
          run: () => onNavigate('voucher_entry', { voucherType: 'Sales', voucher: null, forceNewTab: true }),
        },
        {
          id: 'act_purchase',
          group: 'Quick Actions',
          label: 'Purchase Invoice Entry',
          subtitle: 'Create a new Purchase Bill document',
          shortcut: shortcuts.purchaseVoucher,
          icon: 'action',
          run: () => onNavigate('voucher_entry', { voucherType: 'Purchase', voucher: null, forceNewTab: true }),
        },
        {
          id: 'act_payment',
          group: 'Quick Actions',
          label: 'Payment Entry',
          subtitle: 'Record supplier, expense, or cash/bank payment',
          shortcut: shortcuts.paymentVoucher,
          icon: 'action',
          run: () => onNavigate('voucher_entry', { voucherType: 'Payment', voucher: null, forceNewTab: true }),
        },
        {
          id: 'act_receipt',
          group: 'Quick Actions',
          label: 'Receipt Entry',
          subtitle: 'Record customer payment or income receipt',
          shortcut: shortcuts.receiptVoucher,
          icon: 'action',
          run: () => onNavigate('voucher_entry', { voucherType: 'Receipt', voucher: null, forceNewTab: true }),
        },
        {
          id: 'act_journal',
          group: 'Quick Actions',
          label: 'Journal Entry',
          subtitle: 'Adjustment, depreciation, or accrual voucher',
          shortcut: shortcuts.journalVoucher,
          icon: 'action',
          run: () => onNavigate('voucher_entry', { voucherType: 'Journal', voucher: null, forceNewTab: true }),
        },
        {
          id: 'act_contra',
          group: 'Quick Actions',
          label: 'Contra Entry',
          subtitle: 'Cash and bank fund transfer',
          shortcut: shortcuts.contraVoucher,
          icon: 'action',
          run: () => onNavigate('voucher_entry', { voucherType: 'Contra', voucher: null, forceNewTab: true }),
        },
        {
          id: 'act_credit_note',
          group: 'Quick Actions',
          label: 'Credit Note',
          subtitle: 'Sales return or customer credit adjustment',
          icon: 'action',
          run: () => onNavigate('voucher_entry', { voucherType: 'Credit Note', voucher: null, forceNewTab: true }),
        },
        {
          id: 'act_debit_note',
          group: 'Quick Actions',
          label: 'Debit Note',
          subtitle: 'Purchase return or supplier debit adjustment',
          icon: 'action',
          run: () => onNavigate('voucher_entry', { voucherType: 'Debit Note', voucher: null, forceNewTab: true }),
        },
        {
          id: 'act_sales_order',
          group: 'Quick Actions',
          label: 'Sales Order',
          subtitle: 'Order processing — record customer order (no stock/ledger impact)',
          icon: 'stock',
          run: () => onNavigate('voucher_entry', { voucherType: 'Sales Order', voucher: null, forceNewTab: true }),
        },
        {
          id: 'act_purchase_order',
          group: 'Quick Actions',
          label: 'Purchase Order',
          subtitle: 'Order processing — issue supplier purchase order',
          icon: 'stock',
          run: () => onNavigate('voucher_entry', { voucherType: 'Purchase Order', voucher: null, forceNewTab: true }),
        },
        {
          id: 'act_delivery_note',
          group: 'Quick Actions',
          label: 'Delivery Note (Challan)',
          subtitle: 'Outward dispatch goods challan (updates stock)',
          icon: 'stock',
          run: () => onNavigate('voucher_entry', { voucherType: 'Delivery Note', voucher: null, forceNewTab: true }),
        },
        {
          id: 'act_receipt_note',
          group: 'Quick Actions',
          label: 'Receipt Note (GRN)',
          subtitle: 'Inward goods receipt note (updates stock)',
          icon: 'stock',
          run: () => onNavigate('voucher_entry', { voucherType: 'Receipt Note', voucher: null, forceNewTab: true }),
        },
        {
          id: 'act_stock_journal',
          group: 'Quick Actions',
          label: 'Stock Journal (Transfer / Manufacturing)',
          subtitle: 'Godown transfer, consumption (OUT) & production (IN)',
          shortcut: 'Alt+F7',
          icon: 'stock',
          run: () => onNavigate('voucher_entry', { voucherType: 'Stock Journal', voucher: null, forceNewTab: true }),
        },
        {
          id: 'act_physical_stock',
          group: 'Quick Actions',
          label: 'Physical Stock Verification',
          subtitle: 'Count actual stock & auto-adjust book variance',
          icon: 'stock',
          run: () => onNavigate('voucher_entry', { voucherType: 'Physical Stock', voucher: null, forceNewTab: true }),
        },
        {
          id: 'act_material_out',
          group: 'Quick Actions',
          label: 'Material Out Voucher',
          subtitle: 'Issue stock out for job work or internal use',
          icon: 'stock',
          run: () => onNavigate('voucher_entry', { voucherType: 'Material Out', voucher: null, forceNewTab: true }),
        },
        {
          id: 'act_material_in',
          group: 'Quick Actions',
          label: 'Material In Voucher',
          subtitle: 'Receive stock back from job work or internal return',
          icon: 'stock',
          run: () => onNavigate('voucher_entry', { voucherType: 'Material In', voucher: null, forceNewTab: true }),
        },
        {
          id: 'act_rejections_in',
          group: 'Quick Actions',
          label: 'Rejections In Voucher',
          subtitle: 'Record customer rejected/returned goods',
          icon: 'stock',
          run: () => onNavigate('voucher_entry', { voucherType: 'Rejections In', voucher: null, forceNewTab: true }),
        },
        {
          id: 'act_rejections_out',
          group: 'Quick Actions',
          label: 'Rejections Out Voucher',
          subtitle: 'Record rejected goods returned to supplier',
          icon: 'stock',
          run: () => onNavigate('voucher_entry', { voucherType: 'Rejections Out', voucher: null, forceNewTab: true }),
        },
        {
          id: 'act_ledger',
          group: 'Quick Actions',
          label: 'Create / Manage Ledgers',
          subtitle: 'Add customer, supplier, bank, or expense account',
          shortcut: shortcuts.openLedgers,
          icon: 'ledger',
          run: () => onNavigate('masters_create', { masterTab: 'ledgers', masterAutoNew: true }),
        },
        {
          id: 'act_item',
          group: 'Quick Actions',
          label: 'Create Stock Item',
          subtitle: 'Add inventory SKU with GST & opening stock',
          icon: 'stock',
          run: () => onNavigate('masters_create', { masterTab: 'stockItems', masterAutoNew: true }),
        },
        {
          id: 'act_cheque_register',
          group: 'Workspaces & Reports',
          label: 'Cheque Register & Cheque Books',
          subtitle: 'Manage cheque ranges & track Available / Issued / Cancelled leaves',
          icon: 'report',
          run: () => onNavigate('banking_cheques', { reportTab: 'cheque_register' }),
        },
        {
          id: 'rep_tb',
          group: 'Workspaces & Reports',
          label: 'Trial Balance',
          subtitle: 'Group & ledger debit/credit closing balances',
          shortcut: shortcuts.openReports,
          icon: 'report',
          run: () => onNavigate('report_trial_balance'),
        },
        {
          id: 'rep_bs',
          group: 'Workspaces & Reports',
          label: 'Balance Sheet',
          subtitle: 'Assets, liabilities, and capital position',
          icon: 'report',
          run: () => onNavigate('report_balance_sheet'),
        },
        {
          id: 'rep_pnl',
          group: 'Workspaces & Reports',
          label: 'Profit & Loss Statement',
          subtitle: 'Trading revenue, cost of goods, and net margin',
          icon: 'report',
          run: () => onNavigate('report_pnl'),
        },
        {
          id: 'rep_rec',
          group: 'Workspaces & Reports',
          label: 'Customer Outstanding (Receivables)',
          subtitle: 'Bill-wise pending invoices & ageing',
          icon: 'report',
          run: () => onNavigate('report_outstanding', { reportTab: 'receivables' }),
        },
        {
          id: 'rep_pay',
          group: 'Workspaces & Reports',
          label: 'Vendor Outstanding (Payables)',
          subtitle: 'Pending supplier bills & due schedule',
          icon: 'report',
          run: () => onNavigate('report_outstanding', { reportTab: 'payables' }),
        },
        {
          id: 'rep_daybook',
          group: 'Workspaces & Reports',
          label: 'Day Book & Transaction Register',
          subtitle: 'Chronological voucher register with filters',
          shortcut: shortcuts.navAccounting,
          icon: 'voucher',
          run: () => onNavigate('day_book'),
        },
        {
          id: 'rep_brs',
          group: 'Workspaces & Reports',
          label: 'Bank Reconciliation & Bank Book',
          subtitle: 'Match cheque clearing and bank statement dates',
          shortcut: shortcuts.openBanking,
          icon: 'bank',
          run: () => onNavigate('bank_reconciliation'),
        },
        {
          id: 'rep_stock',
          group: 'Workspaces & Reports',
          label: 'Stock Summary',
          subtitle: 'Closing inventory valuation and low stock alerts',
          shortcut: shortcuts.openInventory,
          icon: 'stock',
          run: () => onNavigate('report_stock_summary'),
        },
        {
          id: 'rep_gst',
          group: 'Workspaces & Reports',
          label: 'GST Reports (GSTR-3B / GSTR-1 / HSN)',
          subtitle: 'Output liability, eligible ITC, and HSN breakdown',
          icon: 'report',
          run: () => onNavigate('report_gst'),
        },
        {
          id: 'rep_vat',
          group: 'Workspaces & Reports',
          label: 'VAT Reports (VAT / CST)',
          subtitle: 'Output VAT, input VAT credit, net payable & transaction register',
          icon: 'report',
          run: () => onNavigate('report_vat'),
        },
        {
          id: 'rep_excise',
          group: 'Workspaces & Reports',
          label: 'Excise Duty (Central Excise / CENVAT)',
          subtitle: 'Excise duty payable, CENVAT credit & transaction register',
          icon: 'report',
          run: () => onNavigate('report_excise'),
        },
        {
          id: 'rep_service_tax',
          group: 'Workspaces & Reports',
          label: 'Service Tax (ST / SBC / KKC)',
          subtitle: 'Service tax collected, input credit, net payable & register',
          icon: 'report',
          run: () => onNavigate('report_service_tax'),
        },
        {
          id: 'rep_cash_flow',
          group: 'Workspaces & Reports',
          label: 'Cash Flow Statement',
          subtitle: 'Inflows, outflows & net cash movement',
          icon: 'report',
          run: () => onNavigate('report_cash_flow'),
        },
        {
          id: 'rep_funds_flow',
          group: 'Workspaces & Reports',
          label: 'Funds Flow Statement',
          subtitle: 'Working capital sources and applications',
          icon: 'report',
          run: () => onNavigate('report_funds_flow'),
        },
        {
          id: 'rep_cost_centre',
          group: 'Workspaces & Reports',
          label: 'Cost Centre Report',
          subtitle: 'Department & project debit/credit allocations',
          icon: 'report',
          run: () => onNavigate('report_cost_centre'),
        },
        {
          id: 'rep_budget',
          group: 'Workspaces & Reports',
          label: 'Budget Variance Report',
          subtitle: 'Actual spend vs budgeted limits',
          icon: 'report',
          run: () => onNavigate('report_budget'),
        },
        {
          id: 'rep_coa',
          group: 'Workspaces & Reports',
          label: 'Chart of Accounts',
          subtitle: 'Hierarchical groups and account ledgers',
          icon: 'ledger',
          run: () => onNavigate('chart_of_accounts'),
        }
      );

      for (const l of dataset.ledgers) {
        list.push({
          id: `led_${l.id}`,
          group: 'Ledgers',
          label: l.name,
          subtitle: `${l.underGroupName}${l.gstin ? ` · GSTIN ${l.gstin}` : ''}`,
          icon: 'ledger',
          run: () => onNavigate('report_ledger', { ledgerId: l.id }),
        });
      }

      for (const item of dataset.stockItems) {
        const codeTag = [item.sku ? `SKU ${item.sku}` : '', item.barcode ? `BC ${item.barcode}` : '']
          .filter(Boolean)
          .join(' · ');
        list.push({
          id: `itm_${item.id}`,
          group: 'Stock Items',
          label: item.name,
          subtitle: `${item.stockGroupName || 'Stock'} · Unit ${item.unitSymbol} · GST ${item.gstRate}%${codeTag ? ` · ${codeTag}` : ''}`,
          icon: 'stock',
          run: () => onNavigate('report_stock_ledger', { reportTab: item.id }),
        });
      }

      const recent = [...dataset.vouchers]
        .sort((a, b) => (a.date === b.date ? b.voucherNo.localeCompare(a.voucherNo) : b.date.localeCompare(a.date)))
        .slice(0, 40);
      for (const v of recent) {
        list.push({
          id: `vch_${v.id}`,
          group: 'Recent Vouchers',
          label: `${v.voucherType} #${v.voucherNo}`,
          subtitle: `${formatDateDisplay(v.date, company.dateFormat)} · ${v.partyLedgerName || v.entries[0]?.ledgerName || v.narration || 'Voucher'} · ${formatMoney(v.totalDebitPaise || v.totalCreditPaise, { symbol: sym, decimals: dec, showZero: true })}`,
          icon: 'voucher',
          run: () => onNavigate('voucher_entry', { voucherType: v.voucherType, voucher: v, forceNewTab: true }),
        });
      }
    }

    list.push(
      {
        id: 'ws_companies',
        group: 'Workspaces & Reports',
        label: 'Select / Manage Companies',
        subtitle: 'Create, edit, or switch active company',
        shortcut: shortcuts.selectCompany,
        icon: 'settings',
        run: () => onNavigate('companies'),
      },
      {
        id: 'ws_settings',
        group: 'Workspaces & Reports',
        label: 'Workspace Settings & Shortcuts',
        subtitle: 'Theme, currency, formatting, and keyboard bindings',
        shortcut: 'F12',
        icon: 'settings',
        run: () => onNavigate('settings'),
      },
      {
        id: 'ws_theme',
        group: 'Quick Actions',
        label: theme === 'dark' ? 'Switch to Light Theme' : 'Switch to Dark Theme',
        subtitle: 'Toggle Smart Classic appearance',
        icon: 'theme',
        run: onToggleTheme,
      }
    );

    return list;
  }, [company, dataset.ledgers, dataset.stockItems, dataset.vouchers, onNavigate, onToggleTheme, shortcuts, theme]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      return items.slice(0, 18);
    }
    return items
      .filter((it) => `${it.label} ${it.subtitle} ${it.group}`.toLowerCase().includes(q))
      .slice(0, 28);
  }, [items, query]);

  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        setSelIdx((i) => Math.min(Math.max(0, filtered.length - 1), i + 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        setSelIdx((i) => Math.max(0, i - 1));
      } else if (e.key === 'Enter' && filtered[selIdx]) {
        e.preventDefault();
        e.stopPropagation();
        filtered[selIdx].run();
        onClose();
      }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [filtered, onClose, open, selIdx]);

  if (!open) return null;

  const renderIcon = (kind: CommandItem['icon']) => {
    const cls = 'w-4 h-4 shrink-0';
    switch (kind) {
      case 'action':
        return <FilePlus2 className={cls} />;
      case 'report':
        return <BarChart3 className={cls} />;
      case 'ledger':
        return <BookOpen className={cls} />;
      case 'stock':
        return <Boxes className={cls} />;
      case 'bank':
        return <Landmark className={cls} />;
      case 'theme':
        return theme === 'dark' ? <Sun className={cls} /> : <Moon className={cls} />;
      case 'settings':
        return <Settings className={cls} />;
      default:
        return <FileText className={cls} />;
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[9vh] bg-slate-950/50 p-4 no-print"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Global Command Search"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl rounded-[3px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] shadow-xl overflow-hidden"
      >
        <div className="flex items-center gap-2.5 px-3.5 py-2.5 border-b border-[var(--sa-border)] bg-[var(--sa-surface-alt)]">
          <Search className="w-4 h-4 text-[var(--sa-muted)] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelIdx(0);
            }}
            placeholder="Type command, voucher #, ledger, stock item, or report..."
            className="w-full bg-transparent text-[15px] text-[var(--sa-text)] placeholder:text-[var(--sa-muted)] focus:outline-none"
          />
          <span className="sa-kbd shrink-0">Esc</span>
        </div>

        <div className="max-h-[430px] overflow-y-auto py-1">
          {filtered.length === 0 ? (
            <div className="px-4 py-8 text-center text-sm text-[var(--sa-muted)]">
              No matching commands, ledgers, stock items, or vouchers found.
            </div>
          ) : (
            filtered.map((item, idx) => {
              const active = idx === selIdx;
              const prevGroup = idx > 0 ? filtered[idx - 1].group : null;
              const showGroup = item.group !== prevGroup;
              return (
                <div key={item.id}>
                  {showGroup && (
                    <div className="px-3.5 pt-2.5 pb-1 text-[11.5px] font-bold uppercase tracking-wider text-[var(--sa-muted)]">
                      {item.group}
                    </div>
                  )}
                  <button
                    type="button"
                    onMouseEnter={() => setSelIdx(idx)}
                    onClick={() => {
                      item.run();
                      onClose();
                    }}
                    className={`w-full px-3.5 py-2 flex items-center justify-between gap-3 text-left cursor-pointer ${
                      active
                        ? 'bg-[var(--sa-select-bg)] text-[var(--sa-select-text)]'
                        : 'text-[var(--sa-text)] hover:bg-[var(--sa-surface-hover)]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className={active ? 'text-[var(--sa-select-border)]' : 'text-[var(--sa-muted)]'}>
                        {renderIcon(item.icon)}
                      </span>
                      <div className="min-w-0">
                        <div className="text-[14.5px] font-semibold truncate">{item.label}</div>
                        <div className="text-[12.5px] text-[var(--sa-muted)] truncate">{item.subtitle}</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {item.shortcut && <span className="sa-kbd">{item.shortcut}</span>}
                      {active && <ArrowRight className="w-4 h-4 text-[var(--sa-select-border)]" />}
                    </div>
                  </button>
                </div>
              );
            })
          )}
        </div>

        <div className="px-3.5 py-2 border-t border-[var(--sa-border)] bg-[var(--sa-surface-alt)] flex items-center justify-between text-[12.5px] text-[var(--sa-muted)]">
          <span>Up/Down to select · Enter to execute</span>
          <span>{shortcuts.commandPalette} anywhere</span>
        </div>
      </div>
    </div>
  );
}
