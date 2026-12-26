import type { ScreenId, Voucher, VoucherKind } from './accounting';

export interface WorkspaceTab {
  id: string;
  screen: ScreenId;
  title: string;
  subtitle?: string;
  voucherType?: VoucherKind;
  voucher?: Voucher | null;
  reportTab?: string;
  registerType?: VoucherKind;
  ledgerId?: string;
  masterTab?: string;
  masterAutoNew?: boolean;
  multiLedgerMode?: 'create' | 'alter';
  companyEditId?: string | null;
  dirty?: boolean;
}

export interface VoucherInspectorContext {
  tabId: string;
  voucherType: VoucherKind;
  mode: 'accounting' | 'inventory';
  partyLedgerId?: string;
  selectedStockItemId?: string;
  lineCount: number;
  debitTotalPaise: number;
  creditTotalPaise: number;
  taxableTotalPaise: number;
  taxTotalPaise: number;
  netTotalPaise: number;
  isBalanced: boolean;
}

export interface NavOptions {
  voucherType?: VoucherKind;
  voucher?: Voucher | null;
  reportTab?: string;
  registerType?: VoucherKind;
  ledgerId?: string;
  masterTab?: string;
  masterAutoNew?: boolean;
  multiLedgerMode?: 'create' | 'alter';
  companyEditId?: string | null;
  forceNewTab?: boolean;
}
