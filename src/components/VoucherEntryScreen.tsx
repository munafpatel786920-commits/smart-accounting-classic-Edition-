import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bookmark,
  Calendar,
  CheckCircle2,
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  Copy,
  FilePlus2,
  Mail,
  MessageCircle,
  MoreHorizontal,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  Plus,
  Printer,
  ReceiptText,
  RefreshCw,
  Save,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import type {
  BillRefType,
  Company,
  CompanyDataset,
  DrCr,
  EntryMode,
  Godown,
  InventoryLine,
  InvoiceMode,
  Ledger,
  PriceList,
  StockItem,
  SupplyType,
  Voucher,
  VoucherEntryLine,
  VoucherKind,
} from '../types/accounting';
import type { VoucherInspectorContext } from '../types/workspace';
import { getNextVoucherPreview } from '../services/firestoreService';
import {
  computeGodownStockMap,
  computeLedgerBalances,
  computeOutstandings,
  computeStockSummary,
  type OutstandingRow,
} from '../utils/accountingEngine';
import { DEFAULT_GST_RATES, isGroupDescendant, VOUCHER_TYPES_META } from '../utils/constants';
import {
  calcDiscountedTaxableMinor,
  formatDateDisplay,
  formatMoney,
  fromMinor,
  makeSafeId,
  numberToWordsCurrency,
  numberToWordsINR,
  toMinor,
} from '../utils/money';
import { focusNextFieldFrom, matchesCharKey, moveFocusNextOnEnter } from '../utils/keyboard';
import {
  fetchLiveForexRates,
  getCurrencyOptions,
  getCurrencySymbol,
  inferBaseCurrencyCode,
  loadForexRates,
  saveForexRates,
  upsertVoucherForexEntry,
} from '../utils/forex';
import { evaluateBillTds } from '../utils/tdsEngine';
import {
  getEffectiveItemCost,
  getEffectiveItemSellingPrice,
  ZERO_VALUE_REASONS,
} from '../utils/stockPriceHistory';
import { downloadPrintableHtml, printElementHtml } from '../utils/exportUtils';
import { isEducationalDateAllowed } from '../utils/freeWorkspace';
import { getChequeNoStatus, getNextAvailableChequeNo } from '../utils/chequeLayouts';
import {
  buildUpiUri,
  generateQrDataUrl,
  loadCompliancePrefs,
} from '../utils/gstCompliance';
import {
  buildInvoiceShareMessage,
  buildMailtoUrl,
  buildWhatsAppUrl,
  checkPartyCreditLimit,
  loadCashflowSettings,
} from '../utils/partyCashflow';
import {
  AutocompleteSelect,
  DesktopContextMenu,
  type AutocompleteOption,
  type ContextMenuItem,
} from './DesktopControls';
import { BrandMark } from './BrandMark';
import { LedgerPickerModal } from './LedgerPickerModal';
import { PendingBillsModal, type SelectedBillAllocation } from './PendingBillsModal';
import { SmartConfirmDialog } from './SmartDialogs';
import { LedgerForm, StockItemForm } from './MastersManager';
import { isSafeLogoDataUrl } from '../utils/companySecurity';

function formatIndianAmountBlur(val: string, decimals = 2): string {
  const cleaned = String(val || '').replace(/,/g, '').trim();
  if (!cleaned) return '';
  const n = Number(cleaned);
  if (!Number.isFinite(n)) return val;
  return n.toLocaleString('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function stripAmountCommas(val: string): string {
  return String(val || '').replace(/,/g, '');
}

function resolvePriceListPricing(
  priceLists: PriceList[],
  levelName: string,
  stockItemId: string,
  qty: number,
  voucherDate: string
): { ratePaise: number; discountPercent: number; slabLabel: string } | null {
  const targetLevel = levelName.trim().toLowerCase();
  if (!targetLevel || !stockItemId) return null;
  const candidates = priceLists.filter(
    (p) => (p.name || '').trim().toLowerCase() === targetLevel && p.stockItemId === stockItemId
  );
  if (candidates.length === 0) return null;

  const sortedByDate = [...candidates].sort((a, b) =>
    (b.effectiveFrom || '').localeCompare(a.effectiveFrom || '')
  );
  const chosen =
    (voucherDate
      ? sortedByDate.find((p) => !p.effectiveFrom || p.effectiveFrom <= voucherDate)
      : undefined) || sortedByDate[0];
  if (!chosen) return null;

  if (Array.isArray(chosen.slabs) && chosen.slabs.length > 0) {
    const sortedSlabs = [...chosen.slabs].sort((a, b) => a.fromQty - b.fromQty);
    const q = Number.isFinite(qty) && qty >= 0 ? qty : 0;
    let matched = sortedSlabs.find(
      (s) => q >= s.fromQty && (s.toQty === null || s.toQty === undefined || q < s.toQty)
    );
    if (!matched) {
      const below = sortedSlabs.filter((s) => s.fromQty <= q);
      matched = below.length > 0 ? below[below.length - 1] : sortedSlabs[0];
    }
    const rangeTag =
      matched.toQty !== null && matched.toQty !== undefined
        ? `${matched.fromQty}–<${matched.toQty}`
        : matched.fromQty > 0
          ? `${matched.fromQty}+`
          : '';
    return {
      ratePaise: matched.ratePaise || 0,
      discountPercent: matched.discountPercent || 0,
      slabLabel: rangeTag ? `${chosen.name} (${rangeTag})` : chosen.name,
    };
  }

  return {
    ratePaise: chosen.ratePaise || 0,
    discountPercent: chosen.discountPercent || 0,
    slabLabel: chosen.name,
  };
}

interface EntryDraft {
  ledgerId: string;
  drCr: DrCr;
  amount: string;
  costCentreId: string;
  billRefType: BillRefType;
  billRefName: string;
  chequeNo: string;
  tdsSectionId: string;
  narration: string;
}

interface InvDraft {
  stockItemId: string;
  godownId: string;
  batchNo: string;
  qty: string;
  rate: string;
  discount: string;
  gstRate: string;
  gstInclusive: boolean;
  cessRate: string;
  direction?: 'in' | 'out';
}

const INVOICE_CAPABLE = new Set<VoucherKind>([
  'Sales',
  'Purchase',
  'Credit Note',
  'Debit Note',
  'Sales Order',
  'Purchase Order',
  'Delivery Note',
  'Receipt Note',
  'Stock Journal',
  'Physical Stock',
  'Material In',
  'Material Out',
  'Rejections In',
  'Rejections Out',
]);

const NON_ACCOUNTING_VCH = new Set<VoucherKind>([
  'Sales Order',
  'Purchase Order',
  'Delivery Note',
  'Receipt Note',
  'Stock Journal',
  'Physical Stock',
  'Material In',
  'Material Out',
  'Rejections In',
  'Rejections Out',
  'Memorandum',
  'Optional',
]);

const SINGLE_ENTRY_VCH = new Set<VoucherKind>(['Contra', 'Payment', 'Receipt']);

function getSingleHeaderSide(vt: VoucherKind): DrCr {
  return vt === 'Payment' || vt === 'Purchase' || vt === 'Credit Note' ? 'Cr' : 'Dr';
}

function makeDefaultDoubleEntries(vt: VoucherKind): EntryDraft[] {
  const firstSide: DrCr =
    vt === 'Receipt' || vt === 'Purchase' || vt === 'Credit Note' ? 'Cr' : 'Dr';
  const secondSide: DrCr = firstSide === 'Dr' ? 'Cr' : 'Dr';
  return [
    {
      ledgerId: '',
      drCr: firstSide,
      amount: '',
      costCentreId: '',
      billRefType: 'New Ref',
      billRefName: '',
      chequeNo: '',
      tdsSectionId: '',
      narration: '',
    },
    {
      ledgerId: '',
      drCr: secondSide,
      amount: '',
      costCentreId: '',
      billRefType: 'On Account',
      billRefName: '',
      chequeNo: '',
      tdsSectionId: '',
      narration: '',
    },
  ];
}

function makeDefaultSingleLines(vt: VoucherKind): EntryDraft[] {
  const lineSide: DrCr = getSingleHeaderSide(vt) === 'Dr' ? 'Cr' : 'Dr';
  return [
    {
      ledgerId: '',
      drCr: lineSide,
      amount: '',
      costCentreId: '',
      billRefType: vt === 'Contra' ? 'On Account' : 'New Ref',
      billRefName: '',
      chequeNo: '',
      tdsSectionId: '',
      narration: '',
    },
  ];
}

interface VoucherEntryScreenProps {
  tabId?: string;
  isActive?: boolean;
  voucherType: VoucherKind;
  editingVoucher: Voucher | null;
  currentDate: string;
  company: Company;
  dataset: CompanyDataset;
  onChangeType: (vt: VoucherKind) => void;
  onOpenVoucher?: (v: Voucher) => void;
  onDirtyChange?: (dirty: boolean) => void;
  onSaveVoucher: (
    payload: Omit<Voucher, 'id' | 'companyId' | 'createdBy' | 'createdAt' | 'updatedAt'> & { id?: string },
    autoCfg?: { voucherTypeId: string; prefix: string; minNextNumber?: number }
  ) => Promise<Voucher>;
  onDeleteVoucher: (v: Voucher) => Promise<void>;
  onQuickSaveLedger: (data: Record<string, unknown>, label: string) => Promise<string>;
  onQuickSaveStockItem: (data: Record<string, unknown>, label: string) => Promise<string>;
  onQuickSaveMaster?: (subCol: string, data: Record<string, unknown>, label: string) => Promise<string>;
  onInspectorChange?: (ctx: VoucherInspectorContext) => void;
  onOpenCompanies?: () => void;
  onOpenOtherVouchers?: () => void;
  onOpenSettings?: () => void;
  onBack: () => void;
  restrictDateChange?: boolean;
  educationalDateOnly?: boolean;
  demoWatermark?: boolean;
  initialBankLedgerId?: string;
}

export function VoucherEntryScreen({
  tabId = 'voucher_active',
  isActive = true,
  voucherType,
  editingVoucher,
  currentDate,
  company,
  dataset,
  onChangeType,
  onOpenVoucher,
  onDirtyChange,
  onSaveVoucher,
  onDeleteVoucher,
  onQuickSaveLedger,
  onQuickSaveStockItem,
  onQuickSaveMaster,
  onInspectorChange,
  onOpenCompanies,
  onOpenOtherVouchers,
  onOpenSettings,
  onBack,
  restrictDateChange = false,
  educationalDateOnly = false,
  demoWatermark = false,
  initialBankLedgerId,
}: VoucherEntryScreenProps) {
  const preview = useMemo(
    () => getNextVoucherPreview(voucherType, dataset.voucherTypes, dataset.vouchers),
    [voucherType, dataset.voucherTypes, dataset.vouchers]
  );

  const [mode, setMode] = useState<InvoiceMode>(
    editingVoucher?.mode || (INVOICE_CAPABLE.has(voucherType) ? 'inventory' : 'accounting')
  );
  const [entryMode, setEntryMode] = useState<EntryMode>(() => {
    if (editingVoucher?.entryMode) return editingVoucher.entryMode;
    return SINGLE_ENTRY_VCH.has(voucherType) ? 'single' : 'double';
  });
  const [date, setDate] = useState(
    restrictDateChange ? currentDate : editingVoucher?.date || currentDate
  );
  const [voucherNo, setVoucherNo] = useState(editingVoucher?.voucherNo || preview.nextNo);
  const [referenceNo, setReferenceNo] = useState(editingVoucher?.referenceNo || '');
  const [orderReference, setOrderReference] = useState(editingVoucher?.orderReference || '');
  const [partyLedgerId, setPartyLedgerId] = useState(editingVoucher?.partyLedgerId || '');
  const [billingAddress, setBillingAddress] = useState(editingVoucher?.billingAddress || '');
  const [shippingAddress, setShippingAddress] = useState(editingVoucher?.shippingAddress || '');
  const [paymentTerms, setPaymentTerms] = useState(editingVoucher?.paymentTerms || '');
  const [supplyType, setSupplyType] = useState<SupplyType>(editingVoucher?.supplyType || 'Local');
  const [reverseCharge, setReverseCharge] = useState(editingVoucher?.reverseCharge ?? false);
  const [isOptional, setIsOptional] = useState(editingVoucher?.isOptional ?? voucherType === 'Optional');
  const [isZeroValue, setIsZeroValue] = useState(editingVoucher?.isZeroValue ?? false);
  const [zeroValueReason, setZeroValueReason] = useState(
    editingVoucher?.zeroValueReason || 'Free Sample'
  );
  const [narration, setNarration] = useState(editingVoucher?.narration || '');
  const [additionalCharges, setAdditionalCharges] = useState(
    editingVoucher?.additionalChargesPaise ? String(fromMinor(editingVoucher.additionalChargesPaise)) : '0'
  );
  const [autoRoundOff, setAutoRoundOff] = useState(true);

  const isCashOrBankLedger = (ledgerId: string) => {
    const l = dataset.ledgers.find((x) => x.id === ledgerId);
    if (!l) return false;
    return (
      isGroupDescendant(l.underGroupId, 'grp_cash', dataset.groups) ||
      isGroupDescendant(l.underGroupId, 'grp_bank', dataset.groups)
    );
  };

  const isBankAccountLedger = (ledgerId: string) => {
    const l = dataset.ledgers.find((x) => x.id === ledgerId);
    if (!l) return false;
    return isGroupDescendant(l.underGroupId, 'grp_bank', dataset.groups);
  };

  const [entries, setEntries] = useState<EntryDraft[]>(() => {
    if (editingVoucher?.entries?.length) {
      return editingVoucher.entries.map((e) => ({
        ledgerId: e.ledgerId,
        drCr: e.drCr,
        amount: formatIndianAmountBlur(String(fromMinor(e.amountPaise)), company.decimalPlaces ?? 2),
        costCentreId: e.costCentreId || '',
        billRefType: e.billRefType || 'New Ref',
        billRefName: e.billRefName || '',
        chequeNo: e.chequeNo || '',
        tdsSectionId: e.tdsSectionId || '',
        narration: e.narration || '',
      }));
    }
    return makeDefaultDoubleEntries(voucherType);
  });

  const initialSingleState = useMemo(() => {
    if (editingVoucher?.entries?.length && SINGLE_ENTRY_VCH.has(editingVoucher.voucherType)) {
      const headerSide = getSingleHeaderSide(editingVoucher.voucherType);
      const lineSide: DrCr = headerSide === 'Dr' ? 'Cr' : 'Dr';
      const headerIdx =
        editingVoucher.entries.findIndex((e) => e.drCr === headerSide && isCashOrBankLedger(e.ledgerId)) !== -1
          ? editingVoucher.entries.findIndex((e) => e.drCr === headerSide && isCashOrBankLedger(e.ledgerId))
          : editingVoucher.entries.findIndex((e) => e.drCr === headerSide);
      const headerEntry = headerIdx >= 0 ? editingVoucher.entries[headerIdx] : undefined;
      const detailRows = editingVoucher.entries
        .filter((_, idx) => idx !== headerIdx)
        .map((e) => ({
          ledgerId: e.ledgerId,
          drCr: e.drCr || lineSide,
          amount: formatIndianAmountBlur(String(fromMinor(e.amountPaise)), company.decimalPlaces ?? 2),
          costCentreId: e.costCentreId || '',
          billRefType: e.billRefType || 'New Ref',
          billRefName: e.billRefName || '',
          chequeNo: e.chequeNo || '',
          tdsSectionId: e.tdsSectionId || '',
          narration: e.narration || '',
        }));
      return {
        accId: headerEntry?.ledgerId || '',
        accRef: headerEntry?.chequeNo || headerEntry?.billRefName || '',
        lines: detailRows.length > 0 ? detailRows : makeDefaultSingleLines(editingVoucher.voucherType),
      };
    }
    if (
      editingVoucher?.entries?.length &&
      INVOICE_CAPABLE.has(editingVoucher.voucherType) &&
      !NON_ACCOUNTING_VCH.has(editingVoucher.voucherType) &&
      editingVoucher.mode === 'accounting' &&
      editingVoucher.entryMode === 'single'
    ) {
      const partySide: DrCr =
        editingVoucher.voucherType === 'Sales' || editingVoucher.voucherType === 'Debit Note' ? 'Dr' : 'Cr';
      const lineSide: DrCr = partySide === 'Dr' ? 'Cr' : 'Dr';
      const partyIdx = editingVoucher.partyLedgerId
        ? editingVoucher.entries.findIndex(
            (e) => e.ledgerId === editingVoucher.partyLedgerId && e.drCr === partySide
          )
        : editingVoucher.entries.findIndex((e) => e.drCr === partySide);
      const detailRows = editingVoucher.entries
        .filter((e, idx) => idx !== partyIdx && !(e.ledgerId === 'ldg_tds_payable' && e.tdsSectionId && (e.tdsAmountPaise || 0) > 0))
        .map((e) => ({
          ledgerId: e.ledgerId,
          drCr: e.drCr || lineSide,
          amount: formatIndianAmountBlur(String(fromMinor(e.amountPaise)), company.decimalPlaces ?? 2),
          costCentreId: e.costCentreId || '',
          billRefType: e.billRefType || 'New Ref',
          billRefName: e.billRefName || '',
          chequeNo: e.chequeNo || '',
          tdsSectionId: e.tdsSectionId || '',
          narration: e.narration || '',
        }));
      return {
        accId: '',
        accRef: '',
        lines: detailRows.length > 0 ? detailRows : makeDefaultSingleLines(editingVoucher.voucherType),
      };
    }
    return {
      accId: initialBankLedgerId && isCashOrBankLedger(initialBankLedgerId) ? initialBankLedgerId : '',
      accRef: '',
      lines: makeDefaultSingleLines(voucherType),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [singleAccountId, setSingleAccountId] = useState<string>(initialSingleState.accId);
  const [singleAccountRef, setSingleAccountRef] = useState<string>(initialSingleState.accRef);
  const [singleLines, setSingleLines] = useState<EntryDraft[]>(initialSingleState.lines);
  const [activeSingleIdx, setActiveSingleIdx] = useState(0);

  const [localGodowns, setLocalGodowns] = useState<Pick<Godown, 'id' | 'name' | 'address'>[]>([]);
  const availableGodowns = useMemo(() => {
    const map = new Map<string, { id: string; name: string; address?: string }>();
    for (const g of dataset.godowns) map.set(g.id, g);
    for (const g of localGodowns) if (!map.has(g.id)) map.set(g.id, g);
    return Array.from(map.values());
  }, [dataset.godowns, localGodowns]);

  const [selectedGodownId, setSelectedGodownId] = useState<string>(() => {
    return editingVoucher?.inventoryLines?.[0]?.godownId || dataset.godowns[0]?.id || '';
  });
  const [priceLevel, setPriceLevel] = useState<string>(() => editingVoucher?.priceLevel || '');
  const [voucherClass, setVoucherClass] = useState<
    '' | 'auto_gst_round' | 'cash_pos' | 'interstate_igst' | 'exempt'
  >('');
  // Live Multi-Currency billing state (synced with Automation Tools Forex Tracker)
  const fxCurrencyOptions = useMemo(
    () => getCurrencyOptions(dataset.currencies, company.currencySymbol),
    [dataset.currencies, company.currencySymbol]
  );
  const [fxRatesMap, setFxRatesMap] = useState<Record<string, number>>(() =>
    loadForexRates(company.id, dataset.currencies)
  );
  const [fxCode, setFxCode] = useState<string>(() => editingVoucher?.currencyCode || '');
  const [fxRateInput, setFxRateInput] = useState<string>(() =>
    editingVoucher?.exchangeRate ? String(editingVoucher.exchangeRate) : ''
  );
  const [fxAmountInput, setFxAmountInput] = useState<string>(() =>
    editingVoucher?.foreignAmount ? String(editingVoucher.foreignAmount) : ''
  );
  const [fxFetching, setFxFetching] = useState(false);
  const [fxStatusMsg, setFxStatusMsg] = useState('');
  const existingAutoTdsLine = editingVoucher?.entries?.find(
    (e) => e.ledgerId === 'ldg_tds_payable' && e.tdsSectionId && (e.tdsAmountPaise || 0) > 0
  );
  const [autoTdsEnabled, setAutoTdsEnabled] = useState<boolean>(() => Boolean(existingAutoTdsLine));
  const [autoTdsSectionId, setAutoTdsSectionId] = useState<string>(
    () => existingAutoTdsLine?.tdsSectionId || ''
  );
  const [autoTdsRateOverride, setAutoTdsRateOverride] = useState<string>(() =>
    existingAutoTdsLine?.tdsRate ? String(existingAutoTdsLine.tdsRate) : ''
  );
  const [autoTdsForceDeduct, setAutoTdsForceDeduct] = useState<boolean>(false);
  const fxSymbol = fxCode ? getCurrencySymbol(fxCode, dataset.currencies) : company.currencySymbol;
  const fxRateNum = Number(fxRateInput) || 0;
  const fxEligibleVch =
    voucherType === 'Sales' ||
    voucherType === 'Purchase' ||
    voucherType === 'Payment' ||
    voucherType === 'Receipt' ||
    voucherType === 'Journal' ||
    voucherType === 'Contra' ||
    voucherType === 'Credit Note' ||
    voucherType === 'Debit Note' ||
    voucherType === 'Sales Order' ||
    voucherType === 'Purchase Order';
  const isFxActive = fxEligibleVch && Boolean(fxCode && fxRateNum > 0);
  const displayCurrencySymbol = isFxActive ? fxSymbol : company.currencySymbol;
  const fxScale = isFxActive ? fxRateNum : 1;
  const baseMinorToDraftRate = (baseMinor: number) =>
    isFxActive ? (baseMinor / 100 / fxScale).toFixed(2) : String(fromMinor(baseMinor));
  const availablePriceLevels = useMemo(() => {
    const seen = new Map<string, string>();
    for (const p of dataset.priceLists || []) {
      const trimmed = (p.name || '').trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (!seen.has(key)) seen.set(key, trimmed);
    }
    return Array.from(seen.values()).sort((a, b) => a.localeCompare(b));
  }, [dataset.priceLists]);
  const [quickGodownModal, setQuickGodownModal] = useState(false);
  const [showBomPanel, setShowBomPanel] = useState(false);
  const [bomItemId, setBomItemId] = useState('');
  const [bomProduceQty, setBomProduceQty] = useState('1');
  const [bomSrcGodownId, setBomSrcGodownId] = useState('');
  const [bomDestGodownId, setBomDestGodownId] = useState('');
  const [bomExtraCost, setBomExtraCost] = useState('0');

  const makeBlankInvRow = (direction?: 'in' | 'out'): InvDraft => ({
    stockItemId: '',
    godownId: selectedGodownId || availableGodowns[0]?.id || '',
    batchNo: '',
    qty: '1',
    rate: '',
    discount: '0',
    gstRate: voucherType === 'Stock Journal' || voucherType === 'Physical Stock' ? '0' : '18',
    gstInclusive: false,
    cessRate: '0',
    direction: direction || (voucherType === 'Stock Journal' ? 'in' : undefined),
  });

  const [invLines, setInvLines] = useState<InvDraft[]>(() => {
    if (editingVoucher?.inventoryLines?.length) {
      const editRate =
        editingVoucher.currencyCode && editingVoucher.exchangeRate && editingVoucher.exchangeRate > 0
          ? editingVoucher.exchangeRate
          : 1;
      return editingVoucher.inventoryLines.map((l) => ({
        stockItemId: l.stockItemId,
        godownId: l.godownId || '',
        batchNo: l.batchNo || '',
        qty: String(
          editingVoucher.voucherType === 'Physical Stock' && l.physicalQty !== undefined
            ? l.physicalQty
            : l.quantity
        ),
        rate: editRate !== 1 ? (l.ratePaise / 100 / editRate).toFixed(2) : String(fromMinor(l.ratePaise)),
        discount: String(l.discountPercent || 0),
        gstRate: String(l.gstRate || 0),
        gstInclusive: Boolean(l.gstInclusive),
        cessRate: '0',
        direction: l.direction,
      }));
    }
    if (voucherType === 'Stock Journal') {
      return [makeBlankInvRow('out'), makeBlankInvRow('in')];
    }
    return [makeBlankInvRow()];
  });

  const [invRevLedgerId, setInvRevLedgerId] = useState<string>(() => {
    if (editingVoucher?.entries?.length) {
      const found = editingVoucher.entries.find((e) => {
        const l = dataset.ledgers.find((x) => x.id === e.ledgerId);
        return l && (l.underGroupId === 'grp_purchase' || l.underGroupId === 'grp_sales');
      });
      if (found) return found.ledgerId;
    }
    return '';
  });

  const [activeEntryIdx, setActiveEntryIdx] = useState(0);
  const [activeInvIdx, setActiveInvIdx] = useState(0);
  const [activeSection, setActiveSection] = useState<'party' | 'inventory' | 'accounting'>(() => {
    const initMode = editingVoucher?.mode || (INVOICE_CAPABLE.has(voucherType) ? 'inventory' : 'accounting');
    if (initMode === 'inventory') return 'inventory';
    const initEntryMode = editingVoucher?.entryMode || (SINGLE_ENTRY_VCH.has(voucherType) ? 'single' : 'double');
    return initEntryMode === 'single' ? 'party' : 'accounting';
  });
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [showMoreDetails, setShowMoreDetails] = useState(false);
  const [showExtraCols, setShowExtraCols] = useState(false);
  const [quickLedgerModal, setQuickLedgerModal] = useState<Partial<Ledger> | null>(null);
  const [ledgerPicker, setLedgerPicker] = useState<{
    target: 'party' | 'singleHeader' | 'singleRow' | 'doubleRow';
    rowIdx?: number;
  } | null>(null);
  const [billPicker, setBillPicker] = useState<{
    table: 'single' | 'double';
    rowIdx: number;
    ledgerId: string;
  } | null>(null);
  const [quickStockItemModal, setQuickStockItemModal] = useState<{ item: Partial<StockItem>; rowIndex: number } | null>(
    null
  );
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [savedNotice, setSavedNotice] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [showPrintModal, setShowPrintModal] = useState(false);
  const [rowMenu, setRowMenu] = useState<{ x: number; y: number; rowIdx: number; kind: 'inv' | 'single' | 'double' } | null>(
    null
  );
  const [railCollapsed, setRailCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('sa_vch_rail_collapsed_v1') === '1';
    } catch {
      return false;
    }
  });
  const toggleVoucherRail = () => {
    setRailCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('sa_vch_rail_collapsed_v1', next ? '1' : '0');
      } catch {
        // ignore storage error
      }
      return next;
    });
  };

  const [printFormat, setPrintFormat] = useState<'simple' | 'professional' | 'thermal80' | 'thermal58'>(() => {
    try {
      const saved = localStorage.getItem('ca_print_format');
      if (saved === 'simple' || saved === 'thermal80' || saved === 'thermal58') return saved;
      return 'professional';
    } catch {
      return 'professional';
    }
  });
  const changePrintFormat = (fmt: 'simple' | 'professional' | 'thermal80' | 'thermal58') => {
    setPrintFormat(fmt);
    try {
      localStorage.setItem('ca_print_format', fmt);
    } catch {
      // ignore storage errors
    }
  };
  const [upiQrUrl, setUpiQrUrl] = useState('');
  const [irnQrUrl, setIrnQrUrl] = useState('');
  const compliancePrefs = useMemo(() => loadCompliancePrefs(company), [company, showPrintModal]);

  const printSheetRef = useRef<HTMLDivElement>(null);
  const voucherRootRef = useRef<HTMLDivElement>(null);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const narrationInputRef = useRef<HTMLInputElement | HTMLTextAreaElement>(null);
  const saveButtonRef = useRef<HTMLButtonElement>(null);
  const dateInputRef = useRef<HTMLInputElement>(null);
  const barcodeInputRef = useRef<HTMLInputElement>(null);
  const pendingFocusSelectorRef = useRef<string | null>(null);
  const quickLedgerTargetRef = useRef<{
    kind: 'party' | 'singleHeader' | 'singleRow' | 'doubleRow';
    rowIdx?: number;
  }>({ kind: 'party' });
  const [pendingFocusTick, setPendingFocusTick] = useState(0);
  const [barcodeInput, setBarcodeInput] = useState('');
  const [barcodeNotice, setBarcodeNotice] = useState<{ text: string; isError?: boolean } | null>(null);

  const scheduleVoucherFocus = (selector: string) => {
    pendingFocusSelectorRef.current = selector;
    setPendingFocusTick((t) => t + 1);
  };

  const flashBarcodeNotice = (text: string, isError = false) => {
    setBarcodeNotice({ text, isError });
    window.setTimeout(() => {
      setBarcodeNotice((prev) => (prev?.text === text ? null : prev));
    }, 2800);
  };

  const voucherDateDisplay = useMemo(() => {
    if (!date) return { short: '', weekday: '' };
    const parts = date.split('-').map(Number);
    if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
      return { short: date, weekday: '' };
    }
    const dt = new Date(parts[0], parts[1] - 1, parts[2]);
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    return {
      short: `${parts[2]}-${months[parts[1] - 1] || ''}-${String(parts[0]).slice(-2)}`,
      weekday: days[dt.getDay()] || '',
    };
  }, [date]);

  // Dirty-state snapshot tracking so tabs & Cancel guard protect unsaved work
  const currentDraftSnapshot = useMemo(
    () =>
      JSON.stringify({
        voucherType,
        mode,
        entryMode,
        date,
        voucherNo,
        referenceNo,
        orderReference,
        partyLedgerId,
        billingAddress,
        shippingAddress,
        paymentTerms,
        supplyType,
        reverseCharge,
        priceLevel,
        isOptional,
        narration,
        additionalCharges,
        autoRoundOff,
        singleAccountId,
        singleAccountRef,
        singleLines,
        entries,
        invLines,
        invRevLedgerId,
      }),
    [
      voucherType,
      mode,
      entryMode,
      date,
      voucherNo,
      referenceNo,
      orderReference,
      partyLedgerId,
      billingAddress,
      shippingAddress,
      paymentTerms,
      supplyType,
      reverseCharge,
      priceLevel,
      isOptional,
      narration,
      additionalCharges,
      autoRoundOff,
      singleAccountId,
      singleAccountRef,
      singleLines,
      entries,
      invLines,
      invRevLedgerId,
    ]
  );

  const baselineSnapshotRef = useRef<string>(currentDraftSnapshot);
  const resetBaselineNextRenderRef = useRef(false);
  const onDirtyChangeRef = useRef(onDirtyChange);
  onDirtyChangeRef.current = onDirtyChange;
  const onInspectorChangeRef = useRef(onInspectorChange);
  onInspectorChangeRef.current = onInspectorChange;
  const lastReportedDirtyRef = useRef<boolean | null>(null);
  const lastInspectorJsonRef = useRef<string>('');

  useEffect(() => {
    if (resetBaselineNextRenderRef.current) {
      baselineSnapshotRef.current = currentDraftSnapshot;
      resetBaselineNextRenderRef.current = false;
    }
    const dirty = currentDraftSnapshot !== baselineSnapshotRef.current;
    if (lastReportedDirtyRef.current !== dirty) {
      lastReportedDirtyRef.current = dirty;
      onDirtyChangeRef.current?.(dirty);
    }
  }, [currentDraftSnapshot]);

  const isDirty = currentDraftSnapshot !== baselineSnapshotRef.current;

  useEffect(() => {
    if (!showMoreMenu) return;
    const onDocDown = (ev: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(ev.target as Node)) {
        setShowMoreMenu(false);
      }
    };
    window.addEventListener('mousedown', onDocDown);
    return () => window.removeEventListener('mousedown', onDocDown);
  }, [showMoreMenu]);

  useEffect(() => {
    const sel = pendingFocusSelectorRef.current;
    if (!sel) return;
    if (
      quickLedgerModal !== null ||
      quickStockItemModal !== null ||
      quickGodownModal ||
      ledgerPicker !== null ||
      billPicker !== null
    ) {
      return;
    }
    const raf = window.requestAnimationFrame(() => {
      const targetSel = pendingFocusSelectorRef.current;
      if (!targetSel) return;
      const el = voucherRootRef.current?.querySelector<HTMLElement>(targetSel);
      if (el) {
        pendingFocusSelectorRef.current = null;
        el.focus();
        if (el instanceof HTMLInputElement && el.type !== 'checkbox' && el.type !== 'radio' && el.type !== 'date') {
          el.select();
        }
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [
    invLines.length,
    singleLines.length,
    entries.length,
    pendingFocusTick,
    quickLedgerModal,
    quickStockItemModal,
    quickGodownModal,
    ledgerPicker,
  ]);

  const handlePrintVoucher = () => {
    const docNo = voucherNo || preview.nextNo;
    const thermalWidth =
      printFormat === 'thermal58' ? '58mm' : printFormat === 'thermal80' ? '80mm' : undefined;
    printElementHtml(printSheetRef.current, `${company.name} - ${voucherType} #${docNo}`, {
      thermalWidth,
    });
  };

  const isPurchaseSide =
    voucherType === 'Purchase' ||
    voucherType === 'Debit Note' ||
    voucherType === 'Purchase Order' ||
    voucherType === 'Receipt Note' ||
    voucherType === 'Material In' ||
    voucherType === 'Rejections Out';

  const isStockJournal = voucherType === 'Stock Journal';
  const isPhysicalStock = voucherType === 'Physical Stock';
  const isOrderVoucher = voucherType === 'Sales Order' || voucherType === 'Purchase Order';
  const isChallanVoucher =
    voucherType === 'Delivery Note' ||
    voucherType === 'Receipt Note' ||
    voucherType === 'Material In' ||
    voucherType === 'Material Out' ||
    voucherType === 'Rejections In' ||
    voucherType === 'Rejections Out';
  const isInternalStockVch = isStockJournal || isPhysicalStock;

  const navVouchers = useMemo(
    () =>
      dataset.vouchers
        .filter((v) => v.voucherType === voucherType)
        .sort((a, b) => a.date.localeCompare(b.date) || a.voucherNo.localeCompare(b.voucherNo, undefined, { numeric: true })),
    [dataset.vouchers, voucherType]
  );

  const navIndex = editingVoucher
    ? navVouchers.findIndex((v) => v.id === editingVoucher.id)
    : -1;

  const handleOpenNavVoucher = (target: Voucher | undefined) => {
    if (!target) return;
    if (onOpenVoucher) {
      onOpenVoucher(target);
    }
  };

  useEffect(() => {
    if (!editingVoucher) {
      setVoucherNo(preview.nextNo);
      const nextMode = INVOICE_CAPABLE.has(voucherType) ? 'inventory' : 'accounting';
      const nextEntryMode: EntryMode = SINGLE_ENTRY_VCH.has(voucherType) ? 'single' : 'double';
      setMode(nextMode);
      setEntryMode(nextEntryMode);
      setActiveSection(nextMode === 'inventory' ? 'inventory' : nextEntryMode === 'single' ? 'party' : 'accounting');
      setEntries((prev) => {
        const hasInput = prev.some((e) => e.ledgerId || toMinor(e.amount) > 0);
        return hasInput ? prev : makeDefaultDoubleEntries(voucherType);
      });
      setSingleLines((prev) => {
        const lineSide: DrCr = getSingleHeaderSide(voucherType) === 'Dr' ? 'Cr' : 'Dr';
        const hasInput = prev.some((e) => e.ledgerId || toMinor(e.amount) > 0);
        return hasInput
          ? prev.map((e) => ({ ...e, drCr: lineSide }))
          : makeDefaultSingleLines(voucherType);
      });
      if (voucherType === 'Stock Journal') {
        setInvLines((prev) => {
          const hasInput = prev.some((r) => r.stockItemId);
          return hasInput ? prev : [makeBlankInvRow('out'), makeBlankInvRow('in')];
        });
      }
      resetBaselineNextRenderRef.current = true;
    } else {
      if (editingVoucher.inventoryLines?.[0]?.godownId) {
        setSelectedGodownId(editingVoucher.inventoryLines[0].godownId);
      }
      setPriceLevel(editingVoucher.priceLevel || '');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voucherType, editingVoucher, preview.nextNo]);

  const stockSummary = useMemo(() => {
    if (isPhysicalStock && editingVoucher?.id) {
      const excludedDataset: CompanyDataset = {
        ...dataset,
        vouchers: dataset.vouchers.filter((v) => v.id !== editingVoucher.id),
      };
      return computeStockSummary(excludedDataset, company.fyStart, date || company.fyEnd);
    }
    return computeStockSummary(dataset, company.fyStart, date || company.fyEnd);
  }, [dataset, company.fyStart, company.fyEnd, date, isPhysicalStock, editingVoucher?.id]);

  const godownStockMap = useMemo(
    () => computeGodownStockMap(dataset, date || company.fyEnd, editingVoucher?.id),
    [dataset, company.fyEnd, date, editingVoucher?.id]
  );

  const pendingBillsByLedger = useMemo(() => {
    const baseDataset: CompanyDataset = editingVoucher?.id
      ? { ...dataset, vouchers: dataset.vouchers.filter((v) => v.id !== editingVoucher.id) }
      : dataset;
    const asOf = date || company.fyEnd;
    const map = new Map<string, OutstandingRow[]>();
    const all = [
      ...computeOutstandings(baseDataset, 'receivables', asOf),
      ...computeOutstandings(baseDataset, 'payables', asOf),
    ];
    for (const row of all) {
      const list = map.get(row.partyLedgerId);
      if (list) list.push(row);
      else map.set(row.partyLedgerId, [row]);
    }
    return map;
  }, [dataset, editingVoucher?.id, date, company.fyEnd]);

  const activeBillPickerRow = billPicker
    ? billPicker.table === 'single'
      ? singleLines[billPicker.rowIdx]
      : entries[billPicker.rowIdx]
    : undefined;

  const billPickerLedger = billPicker
    ? dataset.ledgers.find((l) => l.id === billPicker.ledgerId)
    : undefined;

  const billPickerAlreadyAllocated = useMemo(() => {
    if (!billPicker) return undefined;
    const rows = billPicker.table === 'single' ? singleLines : entries;
    const alloc: Record<string, number> = {};
    rows.forEach((r, i) => {
      if (i === billPicker.rowIdx) return;
      if (r.ledgerId !== billPicker.ledgerId) return;
      if (r.billRefType !== 'Agst Ref' || !r.billRefName) return;
      const amt = toMinor(r.amount);
      if (amt > 0) alloc[r.billRefName] = (alloc[r.billRefName] || 0) + amt;
    });
    return alloc;
  }, [billPicker, singleLines, entries]);

  const applySelectedBills = (selected: SelectedBillAllocation[]) => {
    if (!billPicker || selected.length === 0) {
      setBillPicker(null);
      return;
    }
    const { table, rowIdx, ledgerId } = billPicker;
    const dec = company.decimalPlaces ?? 2;
    const updater = (prev: EntryDraft[]) => {
      const baseRow = prev[rowIdx];
      if (!baseRow) return prev;
      const mappedRows: EntryDraft[] = selected.map((sel) => ({
        ...baseRow,
        ledgerId,
        billRefType: 'Agst Ref',
        billRefName: sel.billRef,
        amount: fromMinor(sel.amountPaise).toFixed(dec),
      }));
      return [...prev.slice(0, rowIdx), ...mappedRows, ...prev.slice(rowIdx + 1)];
    };
    if (table === 'single') {
      setSingleLines(updater);
      scheduleVoucherFocus(`[data-se-end="${rowIdx}"]`);
    } else {
      setEntries(updater);
      scheduleVoucherFocus(`[data-de-end="${rowIdx}"]`);
    }
    setBillPicker(null);
  };

  const getGodownQty = (itemId: string, godownId: string): number => {
    if (!itemId) return 0;
    const gMap = godownStockMap.get(itemId);
    if (!gMap) return 0;
    const key = godownId || availableGodowns[0]?.id || 'gdw_main';
    return gMap.get(key) || 0;
  };

  const applyHeaderGodown = (nextGodownId: string) => {
    setSelectedGodownId(nextGodownId);
    setInvLines((prev) => prev.map((r) => ({ ...r, godownId: nextGodownId })));
  };

  const bomItems = useMemo(
    () =>
      dataset.stockItems.filter(
        (it) => it.bomEnabled && Array.isArray(it.bomComponents) && it.bomComponents.length > 0
      ),
    [dataset.stockItems]
  );

  const selectedBomItem = useMemo(
    () => bomItems.find((it) => it.id === bomItemId) || bomItems[0] || null,
    [bomItems, bomItemId]
  );

  const applyBomToStockJournal = () => {
    if (!selectedBomItem || !selectedBomItem.bomComponents?.length) return;
    const produceQty = Number(bomProduceQty) || 0;
    if (produceQty <= 0) {
      setError('Quantity to manufacture must be greater than 0.');
      return;
    }
    const baseOut = selectedBomItem.bomOutputQty && selectedBomItem.bomOutputQty > 0 ? selectedBomItem.bomOutputQty : 1;
    const factor = produceQty / baseOut;
    const defaultGdw = selectedGodownId || availableGodowns[0]?.id || '';
    const destGdw = bomDestGodownId || defaultGdw;

    let totalRawCostPaise = 0;
    const outRows: InvDraft[] = selectedBomItem.bomComponents.map((comp) => {
      const compItem = dataset.stockItems.find((i) => i.id === comp.stockItemId);
      const reqQty = Number((comp.qty * factor).toFixed(4));
      const ratePaise =
        compItem?.purchaseRatePaise || compItem?.openingRatePaise || comp.ratePaise || compItem?.salesRatePaise || 0;
      totalRawCostPaise += Math.round(reqQty * ratePaise);
      const srcGdw = bomSrcGodownId || comp.godownId || defaultGdw;
      return {
        stockItemId: comp.stockItemId,
        godownId: srcGdw,
        batchNo: compItem?.batchNo || '',
        qty: String(reqQty),
        rate: String(fromMinor(ratePaise)),
        discount: '0',
        gstRate: '0',
        gstInclusive: false,
        cessRate: '0',
        direction: 'out',
      };
    });

    const extraPaise = toMinor(bomExtraCost);
    const totalMfgCost = totalRawCostPaise + extraPaise;
    const fgUnitRatePaise = Math.round(totalMfgCost / produceQty);

    const fgRow: InvDraft = {
      stockItemId: selectedBomItem.id,
      godownId: destGdw,
      batchNo: selectedBomItem.batchNo || '',
      qty: String(produceQty),
      rate: String(fromMinor(fgUnitRatePaise)),
      discount: '0',
      gstRate: '0',
      gstInclusive: false,
      cessRate: '0',
      direction: 'in',
    };

    setInvLines([...outRows, fgRow]);
    if (!narration.trim()) {
      setNarration(
        `Manufactured ${produceQty} ${selectedBomItem.unitSymbol} of ${selectedBomItem.name} using BOM "${
          selectedBomItem.bomName || 'Standard BOM'
        }"`
      );
    }
    setShowBomPanel(false);
    setError('');
    setSavedNotice(
      `Applied BOM for ${produceQty} ${selectedBomItem.unitSymbol} of ${selectedBomItem.name} (${outRows.length} OUT + 1 IN).`
    );
  };

  const ledgerBalanceMap = useMemo(() => {
    const rows = computeLedgerBalances(dataset, company.fyStart, date || company.fyEnd);
    const map = new Map<string, number>();
    for (const r of rows) map.set(r.ledger.id, r.closingSignedDr);
    return map;
  }, [dataset, company.fyStart, company.fyEnd, date]);

  const formatSignedBalance = (ledgerId: string): string => {
    if (!ledgerId) return '';
    const bal = ledgerBalanceMap.get(ledgerId) ?? 0;
    const absStr = formatMoney(Math.abs(bal), {
      symbol: company.currencySymbol,
      decimals: company.decimalPlaces ?? 2,
      showZero: true,
    });
    return `${absStr} ${bal >= 0 ? 'Dr' : 'Cr'}`;
  };

  const allLedgerOptions = useMemo<AutocompleteOption[]>(
    () =>
      dataset.ledgers.map((l) => ({
        value: l.id,
        label: l.name,
        sublabel: `${l.underGroupName}${l.gstin ? ` · ${l.gstin}` : ''}`,
        rightText: formatSignedBalance(l.id),
        keywords: `${l.alias || ''} ${l.gstin || ''} ${l.underGroupName}`,
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dataset.ledgers, ledgerBalanceMap, company.currencySymbol, company.decimalPlaces]
  );

  const cashBankLedgers = useMemo(
    () =>
      dataset.ledgers.filter(
        (l) =>
          isGroupDescendant(l.underGroupId, 'grp_cash', dataset.groups) ||
          isGroupDescendant(l.underGroupId, 'grp_bank', dataset.groups)
      ),
    [dataset.ledgers, dataset.groups]
  );

  const nonCashBankLedgers = useMemo(
    () =>
      dataset.ledgers.filter(
        (l) =>
          !isGroupDescendant(l.underGroupId, 'grp_cash', dataset.groups) &&
          !isGroupDescendant(l.underGroupId, 'grp_bank', dataset.groups)
      ),
    [dataset.ledgers, dataset.groups]
  );

  const singleAccountOptions = useMemo<AutocompleteOption[]>(
    () =>
      [...cashBankLedgers, ...nonCashBankLedgers].map((l) => ({
        value: l.id,
        label: l.name,
        sublabel: l.underGroupName,
        rightText: formatSignedBalance(l.id),
        keywords: `${l.alias || ''} ${l.underGroupName}`,
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cashBankLedgers, nonCashBankLedgers, ledgerBalanceMap]
  );

  const stockItemOptions = useMemo<AutocompleteOption[]>(
    () =>
      dataset.stockItems.map((it) => {
        const st = stockSummary.find((s) => s.item.id === it.id);
        const qty = st ? Number(st.closingQty.toFixed(3)) : 0;
        const unit = it.unitSymbol || '';
        const qtyStr = `${qty}${unit ? ` ${unit}` : ''}`;
        return {
          value: it.id,
          label: it.name,
          sublabel: `${it.hsnCode ? `HSN ${it.hsnCode} · ` : ''}GST ${it.gstRate}%`,
          rightText: qtyStr,
          rightTextTone: qty < 0 ? 'negative' : qty === 0 ? 'muted' : st?.isLowStock ? 'warning' : 'positive',
          keywords: `${it.sku || ''} ${it.barcode || ''} ${it.hsnCode || ''}`,
        };
      }),
    [dataset.stockItems, stockSummary]
  );

  const isSalesSide = voucherType === 'Sales' || voucherType === 'Credit Note';
  const isSalesPriceEligible =
    isSalesSide ||
    voucherType === 'Sales Order' ||
    voucherType === 'Delivery Note' ||
    voucherType === 'Material Out' ||
    voucherType === 'Rejections In';

  const showDiscountCol =
    !isInternalStockVch &&
    (showExtraCols ||
      (isSalesPriceEligible && Boolean(priceLevel)) ||
      invLines.some((r) => Number(r.discount) > 0));
  const showTaxCol = showExtraCols && !isInternalStockVch;

  const applyPriceLevel = (nextLevel: string) => {
    setPriceLevel(nextLevel);
    if (!isSalesPriceEligible || isInternalStockVch) return;
    setInvLines((prev) =>
      prev.map((r) => {
        if (!r.stockItemId) return r;
        const item = dataset.stockItems.find((i) => i.id === r.stockItemId);
        if (!item) return r;
        const qtyNum = Number(r.qty) || 0;
        if (nextLevel) {
          const matched = resolvePriceListPricing(
            dataset.priceLists || [],
            nextLevel,
            r.stockItemId,
            qtyNum > 0 ? qtyNum : 1,
            date
          );
          if (matched) {
            return {
              ...r,
              rate: baseMinorToDraftRate(matched.ratePaise),
              discount: String(matched.discountPercent),
            };
          }
        }
        const effPrice = getEffectiveItemSellingPrice(item, date).ratePaise;
        return {
          ...r,
          rate: isZeroValue ? '0' : effPrice ? baseMinorToDraftRate(effPrice) : '',
          discount: '0',
        };
      })
    );
  };
  const defaultInvRevLedgerId = useMemo(() => {
    if (isSalesSide) {
      return (
        dataset.ledgers.find((l) =>
          supplyType === 'Interstate' ? l.id === 'ldg_sales_inter' : l.id === 'ldg_sales_local'
        )?.id ||
        dataset.ledgers.find((l) => l.underGroupId === 'grp_sales')?.id ||
        ''
      );
    }
    return (
      dataset.ledgers.find((l) =>
        supplyType === 'Interstate' ? l.id === 'ldg_purchase_inter' : l.id === 'ldg_purchase_local'
      )?.id ||
      dataset.ledgers.find((l) => l.underGroupId === 'grp_purchase')?.id ||
      ''
    );
  }, [dataset.ledgers, isSalesSide, supplyType]);

  const activeInvRevLedgerId = invRevLedgerId || defaultInvRevLedgerId;
  const selectedParty = dataset.ledgers.find((l) => l.id === partyLedgerId);

  const handlePartyChange = (id: string) => {
    setPartyLedgerId(id);
    const l = dataset.ledgers.find((x) => x.id === id);
    if (l) {
      setBillingAddress(l.address || '');
      if (l.creditPeriodDays && !paymentTerms) {
        setPaymentTerms(`Net ${l.creditPeriodDays} Days`);
      }
      if (supplyType !== 'VAT' && supplyType !== 'Excise' && supplyType !== 'Service Tax') {
        if (company.state && l.state && l.state !== company.state) {
          setSupplyType('Interstate');
        } else {
          setSupplyType('Local');
        }
      }
      if (voucherType === 'Purchase') {
        if (l.tdsApplicable && l.tdsSectionId) {
          setAutoTdsEnabled(true);
          setAutoTdsSectionId(l.tdsSectionId);
          setAutoTdsRateOverride('');
          setAutoTdsForceDeduct(false);
        }
      }
    }
  };

  const applyVoucherClass = (
    cls: '' | 'auto_gst_round' | 'cash_pos' | 'interstate_igst' | 'exempt'
  ) => {
    setVoucherClass(cls);
    if (!cls) return;
    if (cls === 'exempt') {
      setSupplyType('Exempt');
      setAutoRoundOff(false);
      return;
    }
    setAutoRoundOff(true);
    if (cls === 'interstate_igst') {
      setSupplyType('Interstate');
      const interLdg = dataset.ledgers.find((l) =>
        isSalesSide ? l.id === 'ldg_sales_inter' : l.id === 'ldg_purchase_inter'
      );
      if (interLdg) setInvRevLedgerId(interLdg.id);
      return;
    }
    if (cls === 'cash_pos') {
      const cashLdg =
        dataset.ledgers.find((l) => l.id === 'ldg_cash') ||
        dataset.ledgers.find((l) => isGroupDescendant(l.underGroupId, 'grp_cash', dataset.groups));
      if (cashLdg) {
        setPartyLedgerId(cashLdg.id);
        setBillingAddress(cashLdg.address || '');
      }
      setSupplyType('Local');
      const localLdg = dataset.ledgers.find((l) =>
        isSalesSide ? l.id === 'ldg_sales_local' : l.id === 'ldg_purchase_local'
      );
      if (localLdg) setInvRevLedgerId(localLdg.id);
      return;
    }
    if (cls === 'auto_gst_round') {
      const p = dataset.ledgers.find((x) => x.id === partyLedgerId);
      const isInter = Boolean(company.state && p?.state && p.state !== company.state);
      setSupplyType(isInter ? 'Interstate' : 'Local');
      const revLdg = dataset.ledgers.find((l) =>
        isSalesSide
          ? l.id === (isInter ? 'ldg_sales_inter' : 'ldg_sales_local')
          : l.id === (isInter ? 'ldg_purchase_inter' : 'ldg_purchase_local')
      );
      if (revLdg) setInvRevLedgerId(revLdg.id);
    }
  };

  const computedInv = useMemo(() => {
    const defaultIsOut =
      voucherType === 'Sales' ||
      voucherType === 'Debit Note' ||
      voucherType === 'Delivery Note' ||
      voucherType === 'Sales Order' ||
      voucherType === 'Material Out' ||
      voucherType === 'Rejections Out';

    const lines: InventoryLine[] = [];
    const warnings: string[] = [];
    let taxableSum = 0;
    let cgstSum = 0;
    let sgstSum = 0;
    let igstSum = 0;
    let cessSum = 0;
    let vatSum = 0;
    let exciseSum = 0;
    let serviceTaxSum = 0;
    let stockOutQty = 0;
    let stockOutVal = 0;
    let stockInQty = 0;
    let stockInVal = 0;

    const isLegacyTax =
      supplyType === 'VAT' || supplyType === 'Excise' || supplyType === 'Service Tax';

    for (const d of invLines) {
      const item = dataset.stockItems.find((i) => i.id === d.stockItemId);
      if (!item) continue;
      const enteredQty = Number(d.qty) || 0;
      const fallbackRate = isZeroValue
        ? 0
        : isInternalStockVch ||
            voucherType === 'Purchase' ||
            voucherType === 'Purchase Order' ||
            voucherType === 'Debit Note'
          ? getEffectiveItemCost(item, date).ratePaise / 100
          : getEffectiveItemSellingPrice(item, date).ratePaise / 100;
      const enteredRateNum = d.rate.trim() !== '' ? Number(d.rate) : NaN;
      const rateMinor = isZeroValue
        ? 0
        : Number.isFinite(enteredRateNum)
          ? Math.round(enteredRateNum * fxScale * 100)
          : toMinor(fallbackRate);
      const disc = isInternalStockVch || isZeroValue ? 0 : Number(d.discount) || 0;
      const taxExemptSupply =
        supplyType === 'Exempt' || supplyType === 'Nil Rated' || supplyType === 'Zero Rated';
      const gstRate =
        isInternalStockVch || isZeroValue || taxExemptSupply || (!isLegacyTax && !company.gstEnabled)
          ? 0
          : Number(d.gstRate) || 0;
      const cessRate = isInternalStockVch || isZeroValue || isLegacyTax ? 0 : Number(d.cessRate) || 0;

      const stockInfo = stockSummary.find((s) => s.item.id === item.id);
      const bookQty = stockInfo ? stockInfo.closingQty : 0;

      let lineDirection: 'in' | 'out' = defaultIsOut ? 'out' : 'in';
      let effectiveQty = enteredQty;
      if (isStockJournal) {
        lineDirection = d.direction === 'out' ? 'out' : 'in';
      } else if (isPhysicalStock) {
        const variance = enteredQty - bookQty;
        lineDirection = variance >= 0 ? 'in' : 'out';
        effectiveQty = Math.abs(variance);
      }

      const calc = calcDiscountedTaxableMinor(effectiveQty, rateMinor, disc, gstRate, d.gstInclusive);
      const cessPaise = Math.round((calc.taxableMinor * cessRate) / 100);
      let cgst = 0;
      let sgst = 0;
      let igst = 0;
      let vatPaise = 0;
      let excisePaise = 0;
      let serviceTaxPaise = 0;
      if (!isInternalStockVch) {
        if (supplyType === 'Local') {
          cgst = Math.floor(calc.taxMinor / 2);
          sgst = calc.taxMinor - cgst;
        } else if (supplyType === 'Interstate' || supplyType === 'Export') {
          igst = calc.taxMinor;
        } else if (supplyType === 'VAT') {
          vatPaise = calc.taxMinor;
        } else if (supplyType === 'Excise') {
          excisePaise = calc.taxMinor;
        } else if (supplyType === 'Service Tax') {
          serviceTaxPaise = calc.taxMinor;
        }
      }
      const lineTotal = calc.taxableMinor + cgst + sgst + igst + cessPaise + vatPaise + excisePaise + serviceTaxPaise;

      if (lineDirection === 'out') {
        stockOutQty += effectiveQty;
        stockOutVal += calc.taxableMinor;
      } else {
        stockInQty += effectiveQty;
        stockInVal += calc.taxableMinor;
      }

      const effectiveGodownId = d.godownId || selectedGodownId || availableGodowns[0]?.id || '';
      if (!isPhysicalStock && !isOrderVoucher && lineDirection === 'out' && stockInfo) {
        if (availableGodowns.length > 1 && effectiveGodownId) {
          const gdwAvail = getGodownQty(item.id, effectiveGodownId);
          if (effectiveQty > gdwAvail) {
            const gdwLabel = availableGodowns.find((g) => g.id === effectiveGodownId)?.name || 'selected godown';
            warnings.push(
              `Low/Negative stock in ${gdwLabel}: "${item.name}" has ${Number(gdwAvail.toFixed(3))} ${item.unitSymbol} (Total: ${Number(stockInfo.closingQty.toFixed(3))}).`
            );
          }
        } else if (effectiveQty > stockInfo.closingQty) {
          warnings.push(`Low/Negative stock: "${item.name}" has ${stockInfo.closingQty} ${item.unitSymbol} on hand.`);
        }
      }

      const gdw = availableGodowns.find((g) => g.id === effectiveGodownId);
      lines.push({
        stockItemId: item.id,
        stockItemName: item.name,
        barcode: item.barcode || '',
        hsnSac: item.hsnCode || '',
        godownId: effectiveGodownId,
        godownName: gdw?.name || 'Main Location',
        batchNo: d.batchNo || item.batchNo || '',
        quantity: effectiveQty,
        unitSymbol: item.unitSymbol,
        ratePaise: rateMinor,
        discountPercent: disc,
        taxablePaise: calc.taxableMinor,
        gstRate,
        gstInclusive: d.gstInclusive,
        cgstPaise: cgst,
        sgstPaise: sgst,
        igstPaise: igst,
        cessPaise,
        ...(vatPaise > 0 ? { vatPaise } : {}),
        ...(excisePaise > 0 ? { excisePaise } : {}),
        ...(serviceTaxPaise > 0 ? { serviceTaxPaise } : {}),
        totalPaise: lineTotal,
        direction: lineDirection,
        ...(isPhysicalStock ? { bookQty, physicalQty: enteredQty } : {}),
      });
      taxableSum += calc.taxableMinor;
      cgstSum += cgst;
      sgstSum += sgst;
      igstSum += igst;
      cessSum += cessPaise;
      vatSum += vatPaise;
      exciseSum += excisePaise;
      serviceTaxSum += serviceTaxPaise;
    }

    const addCharges = isInternalStockVch || isZeroValue ? 0 : toMinor(additionalCharges);
    const subTotal = taxableSum + cgstSum + sgstSum + igstSum + cessSum + vatSum + exciseSum + serviceTaxSum + addCharges;
    const rounded = !isInternalStockVch && !isZeroValue && autoRoundOff ? Math.round(subTotal / 100) * 100 : subTotal;
    const roundOff = rounded - subTotal;

    return {
      lines,
      warnings,
      taxableSum,
      cgstSum,
      sgstSum,
      igstSum,
      cessSum,
      vatSum,
      exciseSum,
      serviceTaxSum,
      addCharges,
      roundOff,
      grandTotal: rounded,
      stockOutQty,
      stockOutVal,
      stockInQty,
      stockInVal,
    };
  }, [
    invLines,
    dataset.stockItems,
    availableGodowns,
    selectedGodownId,
    godownStockMap,
    voucherType,
    supplyType,
    company.gstEnabled,
    additionalCharges,
    autoRoundOff,
    stockSummary,
    isStockJournal,
    isPhysicalStock,
    isInternalStockVch,
    isOrderVoucher,
    fxScale,
    isZeroValue,
    date,
  ]);

  const isFinancialInvoiceVch =
    INVOICE_CAPABLE.has(voucherType) && !NON_ACCOUNTING_VCH.has(voucherType);
  const isSingleEntryActive =
    mode === 'accounting' && SINGLE_ENTRY_VCH.has(voucherType) && entryMode === 'single';
  const isAccountingInvoiceActive =
    mode === 'accounting' && isFinancialInvoiceVch && entryMode === 'single';
  const isFlatParticularsTable = isSingleEntryActive || isAccountingInvoiceActive;
  const isAsVoucherActive =
    mode === 'accounting' && INVOICE_CAPABLE.has(voucherType) && !isAccountingInvoiceActive;

  const isPurchaseAutoTdsActive =
    voucherType === 'Purchase' && (mode === 'inventory' || isAccountingInvoiceActive);

  const suggestedExpenseTdsSectionId = useMemo(() => {
    if (!isAccountingInvoiceActive) return '';
    for (const row of singleLines) {
      if (!row.ledgerId) continue;
      if (row.tdsSectionId) return row.tdsSectionId;
      const l = dataset.ledgers.find((x) => x.id === row.ledgerId);
      if (l?.tdsApplicable && l.tdsSectionId) return l.tdsSectionId;
    }
    return '';
  }, [isAccountingInvoiceActive, singleLines, dataset.ledgers]);

  const effectiveAutoTdsSectionId =
    autoTdsSectionId ||
    (selectedParty?.tdsApplicable ? selectedParty.tdsSectionId || '' : '') ||
    suggestedExpenseTdsSectionId;

  const autoTdsBillBasePaise = useMemo(() => {
    if (!isPurchaseAutoTdsActive) return 0;
    if (mode === 'inventory') {
      return Math.max(0, computedInv.taxableSum + computedInv.addCharges);
    }
    // Accounting Invoice: exclude Duties & Taxes (GST) lines from TDS base per CBDT Circular 23/2017
    return singleLines.reduce((sum, row) => {
      if (!row.ledgerId) return sum;
      const amt = toMinor(row.amount);
      if (amt <= 0) return sum;
      const ldg = dataset.ledgers.find((l) => l.id === row.ledgerId);
      if (ldg && isGroupDescendant(ldg.underGroupId, 'grp_duties', dataset.groups)) return sum;
      return sum + amt;
    }, 0);
  }, [isPurchaseAutoTdsActive, mode, computedInv.taxableSum, computedInv.addCharges, singleLines, dataset.ledgers, dataset.groups]);

  const autoTdsEval = useMemo(() => {
    if (!isPurchaseAutoTdsActive || !autoTdsEnabled || !effectiveAutoTdsSectionId) return null;
    const section = dataset.tdsSections.find((t) => t.id === effectiveAutoTdsSectionId);
    if (!section) return null;
    const parsedOverride =
      autoTdsRateOverride.trim() !== '' && Number.isFinite(Number(autoTdsRateOverride))
        ? Number(autoTdsRateOverride)
        : null;
    return evaluateBillTds({
      dataset,
      party: selectedParty,
      section,
      billBasePaise: autoTdsBillBasePaise,
      date,
      excludeVoucherId: editingVoucher?.id,
      overrideRate: parsedOverride,
      forceDeduct: autoTdsForceDeduct,
    });
  }, [
    isPurchaseAutoTdsActive,
    autoTdsEnabled,
    effectiveAutoTdsSectionId,
    dataset,
    selectedParty,
    autoTdsBillBasePaise,
    date,
    editingVoucher?.id,
    autoTdsRateOverride,
    autoTdsForceDeduct,
  ]);

  const appliedAutoTdsPaise = autoTdsEval ? autoTdsEval.tdsAmountPaise : 0;

  const singleBankLedger = useMemo(
    () =>
      singleAccountId && isBankAccountLedger(singleAccountId)
        ? dataset.ledgers.find((l) => l.id === singleAccountId)
        : undefined,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [singleAccountId, dataset.ledgers, dataset.groups]
  );

  const singleNextCheque = useMemo(
    () =>
      singleBankLedger && (voucherType === 'Payment' || voucherType === 'Contra')
        ? getNextAvailableChequeNo(singleBankLedger, dataset, editingVoucher?.id)
        : null,
    [singleBankLedger, voucherType, dataset, editingVoucher?.id]
  );

  const singleChequeLeafStatus = useMemo(
    () =>
      singleBankLedger && singleAccountRef.trim() && (voucherType === 'Payment' || voucherType === 'Contra')
        ? getChequeNoStatus(singleBankLedger, singleAccountRef.trim(), dataset, editingVoucher?.id)
        : null,
    [singleBankLedger, singleAccountRef, voucherType, dataset, editingVoucher?.id]
  );

  const lastAutoSingleChequeRef = useRef<{ ledgerId: string; chequeNo: string } | null>(null);

  useEffect(() => {
    if (editingVoucher || !isSingleEntryActive || (voucherType !== 'Payment' && voucherType !== 'Contra')) {
      return;
    }
    const isPristineLines =
      singleLines.every((r) => !r.ledgerId && !toMinor(r.amount)) && !narration.trim();

    if (!singleBankLedger) {
      if (lastAutoSingleChequeRef.current && singleAccountRef === lastAutoSingleChequeRef.current.chequeNo) {
        lastAutoSingleChequeRef.current = null;
        setSingleAccountRef('');
        if (isPristineLines) resetBaselineNextRenderRef.current = true;
      }
      return;
    }

    const nextNo = singleNextCheque?.chequeNo || '';
    const wasAutoFilled =
      Boolean(lastAutoSingleChequeRef.current) &&
      singleAccountRef === lastAutoSingleChequeRef.current?.chequeNo;

    if (!singleAccountRef.trim() || (wasAutoFilled && (lastAutoSingleChequeRef.current?.ledgerId !== singleBankLedger.id || singleAccountRef !== nextNo))) {
      if (nextNo) {
        lastAutoSingleChequeRef.current = { ledgerId: singleBankLedger.id, chequeNo: nextNo };
        if (singleAccountRef !== nextNo) {
          setSingleAccountRef(nextNo);
          if (isPristineLines) resetBaselineNextRenderRef.current = true;
        }
      } else if (wasAutoFilled) {
        lastAutoSingleChequeRef.current = null;
        setSingleAccountRef('');
        if (isPristineLines) resetBaselineNextRenderRef.current = true;
      }
    }
  }, [editingVoucher, isSingleEntryActive, voucherType, singleBankLedger, singleNextCheque, singleAccountRef, singleLines, narration]);

  const getFirstVoucherFocusSelector = (): string => {
    if (isFlatParticularsTable) return '[data-vch-party="true"]';
    if (mode === 'inventory' && isInternalStockVch) return '[data-inv-item="0"]';
    if (mode === 'inventory' && isPurchaseSide) return '#vch-ref-input';
    if (mode === 'inventory') return '[data-vch-party="true"]';
    return '[data-de-ledger="0"]';
  };

  // Auto-focus the first entry field immediately when opening Voucher Entry or switching voucher type/mode.
  useEffect(() => {
    if (!isActive) return;
    if (
      quickLedgerModal !== null ||
      quickStockItemModal !== null ||
      quickGodownModal ||
      ledgerPicker !== null ||
      billPicker !== null ||
      showPrintModal ||
      confirmDelete ||
      confirmDiscard ||
      showMoreDetails ||
      document.querySelector('[role="dialog"], [aria-modal="true"]')
    ) {
      return;
    }
    const runFocus = () => {
      const root = voucherRootRef.current;
      if (!root) return;
      if (document.querySelector('[role="dialog"], [aria-modal="true"]')) return;
      const targetSel = getFirstVoucherFocusSelector();
      let el = root.querySelector<HTMLElement>(targetSel);
      if (!el || el.hasAttribute('disabled')) {
        el = root.querySelector<HTMLElement>(
          '[data-vch-party="true"], #vch-ref-input, [data-se-ledger="0"], [data-de-ledger="0"], [data-inv-item="0"], #vch-no-input'
        );
      }
      if (!el || el.hasAttribute('disabled')) return;
      el.focus();
      if (
        el instanceof HTMLInputElement &&
        el.type !== 'checkbox' &&
        el.type !== 'radio' &&
        el.type !== 'date'
      ) {
        el.select();
      }
    };
    const t1 = window.setTimeout(runFocus, 30);
    const t2 = window.setTimeout(() => {
      if (
        document.activeElement === document.body ||
        !voucherRootRef.current?.contains(document.activeElement)
      ) {
        runFocus();
      }
    }, 110);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
    // Intentionally keyed on voucher context changes so opening/switching always places cursor on the first field.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActive, voucherType, editingVoucher?.id, mode, entryMode]);

  const singleTotalPaise = useMemo(
    () => singleLines.reduce((s, r) => s + toMinor(r.amount), 0),
    [singleLines]
  );

  const accTotals = useMemo(() => {
    if (isFlatParticularsTable) {
      return { dr: singleTotalPaise, cr: singleTotalPaise, diff: 0 };
    }
    let dr = 0;
    let cr = 0;
    for (const e of entries) {
      const m = toMinor(e.amount);
      if (e.drCr === 'Dr') dr += m;
      else cr += m;
    }
    return { dr, cr, diff: dr - cr };
  }, [entries, isFlatParticularsTable, singleTotalPaise]);

  const totalTaxPaise =
    computedInv.cgstSum +
    computedInv.sgstSum +
    computedInv.igstSum +
    computedInv.cessSum +
    computedInv.vatSum +
    computedInv.exciseSum +
    computedInv.serviceTaxSum;

  // Report live context to optional right inspector drawer
  useEffect(() => {
    if (!isActive) {
      lastInspectorJsonRef.current = '';
      return;
    }
    const cb = onInspectorChangeRef.current;
    if (!cb) return;
    const activeStockId =
      mode === 'inventory' ? invLines[activeInvIdx]?.stockItemId || undefined : undefined;
    const contextPartyId =
      mode === 'inventory'
        ? partyLedgerId || undefined
        : isSingleEntryActive
        ? singleLines[activeSingleIdx]?.ledgerId || singleAccountId || undefined
        : isAccountingInvoiceActive
        ? singleLines[activeSingleIdx]?.ledgerId || partyLedgerId || undefined
        : entries[activeEntryIdx]?.ledgerId || undefined;

    const payload: VoucherInspectorContext = {
      tabId,
      voucherType,
      mode,
      partyLedgerId: contextPartyId,
      selectedStockItemId: activeStockId,
      lineCount:
        mode === 'inventory'
          ? computedInv.lines.length
          : isFlatParticularsTable
          ? singleLines.filter((r) => r.ledgerId || toMinor(r.amount) > 0).length
          : entries.filter((r) => r.ledgerId || toMinor(r.amount) > 0).length,
      debitTotalPaise: mode === 'inventory' ? computedInv.grandTotal : accTotals.dr,
      creditTotalPaise: mode === 'inventory' ? computedInv.grandTotal : accTotals.cr,
      taxableTotalPaise: computedInv.taxableSum,
      taxTotalPaise: totalTaxPaise,
      netTotalPaise: mode === 'inventory' ? computedInv.grandTotal : Math.max(accTotals.dr, accTotals.cr),
      isBalanced: mode === 'inventory' ? true : accTotals.diff === 0,
    };

    const nextJson = JSON.stringify(payload);
    if (nextJson !== lastInspectorJsonRef.current) {
      lastInspectorJsonRef.current = nextJson;
      cb(payload);
    }
  }, [
    isActive,
    tabId,
    voucherType,
    mode,
    partyLedgerId,
    singleAccountId,
    invLines,
    activeInvIdx,
    singleLines,
    activeSingleIdx,
    entries,
    activeEntryIdx,
    isSingleEntryActive,
    isAccountingInvoiceActive,
    isFlatParticularsTable,
    computedInv.lines.length,
    computedInv.grandTotal,
    computedInv.taxableSum,
    totalTaxPaise,
    accTotals.dr,
    accTotals.cr,
    accTotals.diff,
  ]);

  const switchEntryMode = (target: EntryMode) => {
    if (!SINGLE_ENTRY_VCH.has(voucherType) || target === entryMode) return;
    setError('');

    const headerSide = getSingleHeaderSide(voucherType);
    const lineSide: DrCr = headerSide === 'Dr' ? 'Cr' : 'Dr';

    if (target === 'double') {
      const validLines = singleLines.filter((r) => r.ledgerId || toMinor(r.amount) > 0);
      if (singleAccountId || validLines.length > 0) {
        const total = validLines.reduce((s, r) => s + toMinor(r.amount), 0);
        const mappedLines: EntryDraft[] = validLines.map((r) => ({ ...r, drCr: lineSide }));
        const headerLine: EntryDraft = {
          ledgerId: singleAccountId,
          drCr: headerSide,
          amount: total > 0 ? String(fromMinor(total)) : '',
          costCentreId: '',
          billRefType: 'On Account',
          billRefName: singleAccountRef,
          chequeNo: singleAccountRef,
          tdsSectionId: '',
          narration: '',
        };
        setEntries(
          mappedLines.length > 0
            ? [...mappedLines, headerLine]
            : [headerLine, { ...makeDefaultDoubleEntries(voucherType)[1], drCr: lineSide }]
        );
      } else {
        setEntries(makeDefaultDoubleEntries(voucherType));
      }
      setEntryMode('double');
      setActiveSection('accounting');
    } else {
      const validEntries = entries.filter((e) => e.ledgerId || toMinor(e.amount) > 0);
      if (validEntries.length > 0) {
        const hIdx =
          validEntries.findIndex((e) => e.drCr === headerSide && isCashOrBankLedger(e.ledgerId)) !== -1
            ? validEntries.findIndex((e) => e.drCr === headerSide && isCashOrBankLedger(e.ledgerId))
            : validEntries.findIndex((e) => e.drCr === headerSide);
        const hLine = hIdx >= 0 ? validEntries[hIdx] : undefined;
        const rest = validEntries.filter((_, idx) => idx !== hIdx).map((e) => ({ ...e, drCr: lineSide }));
        setSingleAccountId(hLine?.ledgerId || '');
        setSingleAccountRef(hLine?.chequeNo || hLine?.billRefName || '');
        setSingleLines(rest.length > 0 ? rest : makeDefaultSingleLines(voucherType));
      } else {
        setSingleAccountId('');
        setSingleAccountRef('');
        setSingleLines(makeDefaultSingleLines(voucherType));
      }
      setEntryMode('single');
      setActiveSection('party');
    }
  };

  const resetFormForNewDocument = () => {
    setReferenceNo('');
    setOrderReference('');
    setPaymentTerms('');
    setNarration('');
    setPartyLedgerId('');
    setBillingAddress('');
    setShippingAddress('');
    setAdditionalCharges('0');
    setPriceLevel('');
    setVoucherClass('');
    setFxCode('');
    setFxRateInput('');
    setFxAmountInput('');
    setFxStatusMsg('');
    setAutoTdsEnabled(false);
    setAutoTdsSectionId('');
    setAutoTdsRateOverride('');
    setAutoTdsForceDeduct(false);
    setIsZeroValue(false);
    setZeroValueReason('Free Sample');
    lastAutoSingleChequeRef.current = null;
    setEntries(makeDefaultDoubleEntries(voucherType));
    setSingleAccountRef('');
    setSingleLines(makeDefaultSingleLines(voucherType));
    setInvLines(isStockJournal ? [makeBlankInvRow('out'), makeBlankInvRow('in')] : [makeBlankInvRow()]);
    setVoucherNo('');
    setError('');
    resetBaselineNextRenderRef.current = true;
  };

  const handleSelectFxCurrency = (nextCode: string) => {
    setFxStatusMsg('');
    const prevScale = isFxActive ? fxRateNum : 1;
    const latestRates = loadForexRates(company.id, dataset.currencies);
    setFxRatesMap(latestRates);
    const nextScale = nextCode ? latestRates[nextCode.toUpperCase()] || 1 : 1;

    if (mode === 'inventory' && prevScale !== nextScale) {
      setInvLines((prev) =>
        prev.map((row) => {
          const raw = Number(row.rate);
          if (!row.rate.trim() || !Number.isFinite(raw) || raw <= 0) return row;
          const baseAmount = raw * prevScale;
          const converted = baseAmount / nextScale;
          return { ...row, rate: converted.toFixed(2) };
        })
      );
    }

    setFxCode(nextCode);
    if (!nextCode) {
      setFxRateInput('');
      setFxAmountInput('');
      return;
    }
    setFxRateInput(String(nextScale));
  };

  const handleFxRateChange = (rawVal: string) => {
    setFxRateInput(rawVal);
    const num = Number(rawVal);
    if (fxCode && Number.isFinite(num) && num > 0) {
      const next = { ...fxRatesMap, [fxCode.toUpperCase()]: num };
      setFxRatesMap(next);
      saveForexRates(company.id, next);
    }
  };

  const handleFetchLiveRate = async () => {
    if (!fxCode || fxFetching) return;
    setFxFetching(true);
    setFxStatusMsg('');
    try {
      const baseCode = inferBaseCurrencyCode(company.currencySymbol);
      const allCodes = fxCurrencyOptions.map((c) => c.code);
      const { rates } = await fetchLiveForexRates(baseCode, allCodes);
      const nextMap = { ...fxRatesMap, ...rates };
      setFxRatesMap(nextMap);
      saveForexRates(company.id, nextMap);
      const matched = nextMap[fxCode.toUpperCase()];
      if (matched) {
        setFxRateInput(String(matched));
        setFxStatusMsg(`Live rate: 1 ${fxCode} = ${matched} ${company.currencySymbol}`);
      }
    } catch {
      setFxStatusMsg('Offline — using saved rate (editable)');
    } finally {
      setFxFetching(false);
    }
  };

  const applyForeignAmountToVoucher = () => {
    const fAmt = Number(fxAmountInput) || 0;
    const rate = Number(fxRateInput) || 0;
    if (!fxCode || fAmt <= 0 || rate <= 0) return;
    const baseStr = (fAmt * rate).toFixed(company.decimalPlaces ?? 2);
    if (isFlatParticularsTable) {
      setSingleLines((prev) => {
        const next = prev.length ? [...prev] : makeDefaultSingleLines(voucherType);
        const targetIdx = Math.max(0, Math.min(activeSingleIdx, next.length - 1));
        next[targetIdx] = { ...next[targetIdx], amount: baseStr };
        return next;
      });
      setFxStatusMsg(`Applied ${fxCode} ${fAmt.toLocaleString('en-IN', { minimumFractionDigits: 2 })} = ${company.currencySymbol}${baseStr}`);
    } else if (mode === 'accounting') {
      setEntries((prev) => {
        const next = prev.length >= 2 ? [...prev] : makeDefaultDoubleEntries(voucherType);
        next[0] = { ...next[0], amount: baseStr };
        next[1] = { ...next[1], amount: baseStr };
        return next;
      });
      setFxStatusMsg(`Applied ${fxCode} ${fAmt.toLocaleString('en-IN', { minimumFractionDigits: 2 })} = ${company.currencySymbol}${baseStr}`);
    }
  };

  useEffect(() => {
    if (!isActive) return;
    const onTopPrint = () => {
      if (showPrintModal) handlePrintVoucher();
      else setShowPrintModal(true);
    };
    const onToggleMode = () => {
      toggleVoucherModeCycle();
    };
    const onMoreDetails = () => setShowMoreDetails((v) => !v);
    const onToggleOptional = () => setIsOptional((v) => !v);
    const onSaveReq = () => void handleSave(false, false);
    const onDuplicateReq = () => {
      if (editingVoucher) {
        void handleSave(true, false);
      } else {
        setError('Open an existing voucher to duplicate it.');
      }
    };
    const onNewReq = () => {
      if (isDirty) setConfirmDiscard(true);
      else resetFormForNewDocument();
    };
    const onDeleteReq = () => {
      if (editingVoucher) setConfirmDelete(true);
    };

    window.addEventListener('ca-print-voucher', onTopPrint);
    window.addEventListener('ca-vch-change-mode', onToggleMode);
    window.addEventListener('ca-vch-more-details', onMoreDetails);
    window.addEventListener('ca-vch-toggle-optional', onToggleOptional);
    window.addEventListener('sa-save-active', onSaveReq);
    window.addEventListener('sa-duplicate-active', onDuplicateReq);
    window.addEventListener('sa-new-active', onNewReq);
    window.addEventListener('sa-delete-active', onDeleteReq);
    return () => {
      window.removeEventListener('ca-print-voucher', onTopPrint);
      window.removeEventListener('ca-vch-change-mode', onToggleMode);
      window.removeEventListener('ca-vch-more-details', onMoreDetails);
      window.removeEventListener('ca-vch-toggle-optional', onToggleOptional);
      window.removeEventListener('sa-save-active', onSaveReq);
      window.removeEventListener('sa-duplicate-active', onDuplicateReq);
      window.removeEventListener('sa-new-active', onNewReq);
      window.removeEventListener('sa-delete-active', onDeleteReq);
    };
  });

  const buildAccountingEntriesFromInvoice = (): VoucherEntryLine[] => {
    const out: VoucherEntryLine[] = [];
    const party = dataset.ledgers.find((l) => l.id === partyLedgerId);
    const isSalesLike = voucherType === 'Sales' || voucherType === 'Debit Note';
    const isCreditNote = voucherType === 'Credit Note';
    const isPurchaseLike = voucherType === 'Purchase';

    const salesLedger =
      (activeInvRevLedgerId ? dataset.ledgers.find((l) => l.id === activeInvRevLedgerId) : undefined) ||
      dataset.ledgers.find((l) =>
        supplyType === 'Interstate' ? l.id === 'ldg_sales_inter' : l.id === 'ldg_sales_local'
      ) ||
      dataset.ledgers.find((l) => l.underGroupId === 'grp_sales');

    const purchaseLedger =
      (activeInvRevLedgerId ? dataset.ledgers.find((l) => l.id === activeInvRevLedgerId) : undefined) ||
      dataset.ledgers.find((l) =>
        supplyType === 'Interstate' ? l.id === 'ldg_purchase_inter' : l.id === 'ldg_purchase_local'
      ) ||
      dataset.ledgers.find((l) => l.underGroupId === 'grp_purchase');

    const cgstLdg = dataset.ledgers.find((l) => l.id === 'ldg_cgst');
    const sgstLdg = dataset.ledgers.find((l) => l.id === 'ldg_sgst');
    const igstLdg = dataset.ledgers.find((l) => l.id === 'ldg_igst');
    const cessLdg = dataset.ledgers.find((l) => l.id === 'ldg_cess');
    const roLdg = dataset.ledgers.find((l) => l.id === 'ldg_roundoff');

    const partySide: DrCr = isSalesLike ? 'Dr' : isCreditNote ? 'Cr' : isPurchaseLike ? 'Cr' : 'Dr';
    const oppSide: DrCr = partySide === 'Dr' ? 'Cr' : 'Dr';

    const tdsPayableLdg = dataset.ledgers.find((l) => l.id === 'ldg_tds_payable');
    const deductTdsAmt =
      isPurchaseLike && appliedAutoTdsPaise > 0 && autoTdsEval && computedInv.grandTotal > appliedAutoTdsPaise
        ? appliedAutoTdsPaise
        : 0;

    if (party && computedInv.grandTotal > 0) {
      out.push({
        ledgerId: party.id,
        ledgerName: party.name,
        drCr: partySide,
        amountPaise: computedInv.grandTotal - deductTdsAmt,
        billRefType: 'New Ref',
        billRefName: voucherNo || referenceNo || preview.nextNo,
      });
    }
    if (deductTdsAmt > 0 && autoTdsEval) {
      out.push({
        ledgerId: tdsPayableLdg?.id || 'ldg_tds_payable',
        ledgerName: tdsPayableLdg?.name || 'TDS Payable',
        drCr: partySide,
        amountPaise: deductTdsAmt,
        tdsSectionId: autoTdsEval.section.id,
        tdsRate: autoTdsEval.effectiveRate,
        tdsAmountPaise: deductTdsAmt,
        billRefType: 'New Ref',
        billRefName: voucherNo || referenceNo || preview.nextNo,
        narration: `TDS u/s ${autoTdsEval.section.code} @ ${autoTdsEval.effectiveRate}% on ${party?.name || 'Party'}${
          party?.pan ? ` (PAN: ${party.pan})` : ' (No PAN - 206AA)'
        }`,
      });
    }

    const revLedger = isSalesLike || isCreditNote ? salesLedger : purchaseLedger;
    const revBase = computedInv.taxableSum + computedInv.addCharges;
    if (revLedger && revBase > 0) {
      out.push({ ledgerId: revLedger.id, ledgerName: revLedger.name, drCr: oppSide, amountPaise: revBase });
    }
    if (cgstLdg && computedInv.cgstSum > 0) {
      out.push({ ledgerId: cgstLdg.id, ledgerName: cgstLdg.name, drCr: oppSide, amountPaise: computedInv.cgstSum });
    }
    if (sgstLdg && computedInv.sgstSum > 0) {
      out.push({ ledgerId: sgstLdg.id, ledgerName: sgstLdg.name, drCr: oppSide, amountPaise: computedInv.sgstSum });
    }
    if (igstLdg && computedInv.igstSum > 0) {
      out.push({ ledgerId: igstLdg.id, ledgerName: igstLdg.name, drCr: oppSide, amountPaise: computedInv.igstSum });
    }
    if (cessLdg && computedInv.cessSum > 0) {
      out.push({ ledgerId: cessLdg.id, ledgerName: cessLdg.name, drCr: oppSide, amountPaise: computedInv.cessSum });
    }
    if (computedInv.vatSum > 0) {
      const vatLdg = dataset.ledgers.find((l) => l.id === 'ldg_vat');
      out.push({
        ledgerId: vatLdg?.id || 'ldg_vat',
        ledgerName: vatLdg?.name || 'VAT',
        drCr: oppSide,
        amountPaise: computedInv.vatSum,
      });
    }
    if (computedInv.exciseSum > 0) {
      const excLdg = dataset.ledgers.find((l) => l.id === 'ldg_excise');
      out.push({
        ledgerId: excLdg?.id || 'ldg_excise',
        ledgerName: excLdg?.name || 'Excise Duty',
        drCr: oppSide,
        amountPaise: computedInv.exciseSum,
      });
    }
    if (computedInv.serviceTaxSum > 0) {
      const stLdg = dataset.ledgers.find((l) => l.id === 'ldg_service_tax');
      out.push({
        ledgerId: stLdg?.id || 'ldg_service_tax',
        ledgerName: stLdg?.name || 'Service Tax',
        drCr: oppSide,
        amountPaise: computedInv.serviceTaxSum,
      });
    }
    if (roLdg && computedInv.roundOff !== 0) {
      const roPositiveAddsToParty = computedInv.roundOff > 0;
      const roSide: DrCr = roPositiveAddsToParty ? oppSide : partySide;
      out.push({
        ledgerId: roLdg.id,
        ledgerName: roLdg.name,
        drCr: roSide,
        amountPaise: Math.abs(computedInv.roundOff),
      });
    }

    return out;
  };

  const toEntryDraft = (line: VoucherEntryLine, fallbackRefType: BillRefType = 'On Account'): EntryDraft => ({
    ledgerId: line.ledgerId,
    drCr: line.drCr,
    amount:
      line.amountPaise > 0
        ? formatIndianAmountBlur(String(fromMinor(line.amountPaise)), company.decimalPlaces ?? 2)
        : '',
    costCentreId: line.costCentreId || '',
    billRefType: line.billRefType || fallbackRefType,
    billRefName: line.billRefName || '',
    chequeNo: line.chequeNo || '',
    tdsSectionId: line.tdsSectionId || '',
    narration: line.narration || '',
  });

  const switchInvoiceMode = (target: 'inventory' | 'accounting_invoice' | 'as_voucher') => {
    if (!INVOICE_CAPABLE.has(voucherType)) return;
    setError('');
    const headerSide = getSingleHeaderSide(voucherType);
    const lineSide: DrCr = headerSide === 'Dr' ? 'Cr' : 'Dr';

    if (target === 'inventory') {
      if (mode === 'inventory') return;
      if (isAsVoucherActive && !partyLedgerId) {
        const partyRow = entries.find((e) => e.ledgerId && e.drCr === headerSide) || entries.find((e) => e.ledgerId);
        if (partyRow?.ledgerId) handlePartyChange(partyRow.ledgerId);
      }
      setMode('inventory');
      setEntryMode('double');
      setActiveSection('party');
      return;
    }

    if (target === 'accounting_invoice') {
      if (!isFinancialInvoiceVch || isAccountingInvoiceActive) return;
      let nextPartyId = partyLedgerId;
      if (mode === 'inventory') {
        if (computedInv.lines.length > 0) {
          const built = buildAccountingEntriesFromInvoice();
          if (!nextPartyId) {
            const pLine = built.find((b) => b.drCr === headerSide);
            if (pLine?.ledgerId) {
              nextPartyId = pLine.ledgerId;
              handlePartyChange(pLine.ledgerId);
            }
          }
          const detailDrafts = built
            .filter((b) => b.drCr !== headerSide)
            .map((b) => ({ ...toEntryDraft(b, 'New Ref'), drCr: lineSide }));
          setSingleLines(detailDrafts.length > 0 ? detailDrafts : makeDefaultSingleLines(voucherType));
        } else {
          const hasSingleInput = singleLines.some((r) => r.ledgerId || toMinor(r.amount) > 0);
          if (!hasSingleInput) setSingleLines(makeDefaultSingleLines(voucherType));
        }
      } else {
        const validEntries = entries.filter((e) => e.ledgerId || toMinor(e.amount) > 0);
        if (validEntries.length > 0) {
          const pIdx = nextPartyId
            ? validEntries.findIndex((e) => e.ledgerId === nextPartyId && e.drCr === headerSide)
            : validEntries.findIndex((e) => e.drCr === headerSide);
          const resolvedIdx = pIdx >= 0 ? pIdx : validEntries.findIndex((e) => e.drCr === headerSide);
          const pRow = resolvedIdx >= 0 ? validEntries[resolvedIdx] : undefined;
          if (pRow?.ledgerId && pRow.ledgerId !== nextPartyId) {
            nextPartyId = pRow.ledgerId;
            handlePartyChange(pRow.ledgerId);
          }
          const rest = validEntries
            .filter((_, i) => i !== resolvedIdx)
            .map((e) => ({ ...e, drCr: lineSide }));
          setSingleLines(rest.length > 0 ? rest : makeDefaultSingleLines(voucherType));
        } else {
          setSingleLines(makeDefaultSingleLines(voucherType));
        }
      }
      setMode('accounting');
      setEntryMode('single');
      setActiveSection(nextPartyId ? 'accounting' : 'party');
      return;
    }

    // target === 'as_voucher'
    if (isAsVoucherActive) return;
    if (mode === 'inventory') {
      if (computedInv.lines.length > 0) {
        const built = buildAccountingEntriesFromInvoice();
        if (built.length >= 2) {
          setEntries(built.map((b, i) => toEntryDraft(b, i === 0 ? 'New Ref' : 'On Account')));
        } else if (built.length === 1) {
          const first = toEntryDraft(built[0], 'New Ref');
          const secondSide: DrCr = first.drCr === 'Dr' ? 'Cr' : 'Dr';
          setEntries([first, { ...makeDefaultDoubleEntries(voucherType)[1], drCr: secondSide }]);
        } else {
          setEntries(makeDefaultDoubleEntries(voucherType));
        }
      } else if (partyLedgerId) {
        const defaults = makeDefaultDoubleEntries(voucherType);
        setEntries([
          { ...defaults[0], ledgerId: partyLedgerId, drCr: headerSide },
          { ...defaults[1], drCr: lineSide },
        ]);
      } else {
        const hasInput = entries.some((e) => e.ledgerId || toMinor(e.amount) > 0);
        if (!hasInput) setEntries(makeDefaultDoubleEntries(voucherType));
      }
    } else if (isAccountingInvoiceActive) {
      const validLines = singleLines.filter((r) => r.ledgerId || toMinor(r.amount) > 0);
      if (partyLedgerId || validLines.length > 0) {
        const total = validLines.reduce((s, r) => s + toMinor(r.amount), 0);
        const partyRow: EntryDraft = {
          ledgerId: partyLedgerId,
          drCr: headerSide,
          amount:
            total > 0
              ? formatIndianAmountBlur(String(fromMinor(total)), company.decimalPlaces ?? 2)
              : '',
          costCentreId: '',
          billRefType: 'New Ref',
          billRefName: referenceNo.trim() || voucherNo || preview.nextNo,
          chequeNo: '',
          tdsSectionId: '',
          narration: '',
        };
        const mappedLines: EntryDraft[] = validLines.map((r) => ({ ...r, drCr: lineSide }));
        setEntries(
          mappedLines.length > 0
            ? [partyRow, ...mappedLines]
            : [partyRow, { ...makeDefaultDoubleEntries(voucherType)[1], drCr: lineSide }]
        );
      } else {
        setEntries(makeDefaultDoubleEntries(voucherType));
      }
    }
    setMode('accounting');
    setEntryMode('double');
    setActiveSection('accounting');
  };

  const toggleVoucherModeCycle = () => {
    if (isFinancialInvoiceVch) {
      if (mode === 'inventory') switchInvoiceMode('accounting_invoice');
      else if (isAccountingInvoiceActive) switchInvoiceMode('as_voucher');
      else switchInvoiceMode('inventory');
    } else if (INVOICE_CAPABLE.has(voucherType)) {
      switchInvoiceMode(mode === 'inventory' ? 'as_voucher' : 'inventory');
    } else if (SINGLE_ENTRY_VCH.has(voucherType)) {
      switchEntryMode(entryMode === 'single' ? 'double' : 'single');
    }
  };

  const handleSave = async (asDuplicate = false, startNewAfterSave = false) => {
    setError('');
    setSavedNotice('');

    if (educationalDateOnly && !isEducationalDateAllowed(date)) {
      setError(
        'Demo / Educational Mode allows dates only on 1st, 2nd, or 31st of a month (3rd–30th locked). Activate a license for daily billing.'
      );
      return;
    }

    const isNonAcc = NON_ACCOUNTING_VCH.has(voucherType);
    let finalEntries: VoucherEntryLine[] = [];
    let finalInvLines: InventoryLine[] | undefined = undefined;

    if (mode === 'inventory' && INVOICE_CAPABLE.has(voucherType)) {
      if (computedInv.lines.length === 0) {
        setError('Add at least one stock item line before saving.');
        return;
      }
      finalInvLines = computedInv.lines;
      if (!isNonAcc && !isZeroValue) {
        if (!partyLedgerId) {
          setError('Select a Party Ledger (Customer / Supplier / Cash) for the invoice.');
          return;
        }
        finalEntries = buildAccountingEntriesFromInvoice();
      } else if (!isNonAcc && isZeroValue && partyLedgerId) {
        // Keep financial entries empty on zero-value transactions so ledgers aren't polluted
        finalEntries = [];
      }
    } else if (isSingleEntryActive) {
      if (!singleAccountId && !isZeroValue) {
        setError('Select a Cash or Bank Account for this voucher.');
        return;
      }
      const headerSide = getSingleHeaderSide(voucherType);
      const lineSide: DrCr = headerSide === 'Dr' ? 'Cr' : 'Dr';
      const validRows = singleLines.filter((r) =>
        isZeroValue ? Boolean(r.ledgerId) : r.ledgerId && toMinor(r.amount) > 0
      );
      if (validRows.length === 0 && !isZeroValue) {
        setError('Enter at least one ledger line with a valid amount.');
        return;
      }
      let totalPaise = 0;
      const mappedDetails: VoucherEntryLine[] = validRows.map((e) => {
        const ldg = dataset.ledgers.find((l) => l.id === e.ledgerId);
        const cc = dataset.costCentres.find((c) => c.id === e.costCentreId);
        const tds = dataset.tdsSections.find((t) => t.id === e.tdsSectionId);
        const amt = isZeroValue ? 0 : toMinor(e.amount);
        totalPaise += amt;
        return {
          ledgerId: e.ledgerId,
          ledgerName: ldg?.name || 'Unknown',
          drCr: lineSide,
          amountPaise: amt,
          costCentreId: e.costCentreId || undefined,
          costCentreName: cc?.name || undefined,
          billRefType: e.billRefType,
          billRefName: e.billRefName || voucherNo || undefined,
          chequeNo: e.chequeNo || undefined,
          tdsSectionId: tds?.id || undefined,
          tdsRate: tds?.ratePercent || undefined,
          tdsAmountPaise: tds && amt > 0 ? Math.round((amt * tds.ratePercent) / 100) : undefined,
          ...(e.narration?.trim() ? { narration: e.narration.trim() } : {}),
        };
      });
      const accLedger = singleAccountId ? dataset.ledgers.find((l) => l.id === singleAccountId) : undefined;
      finalEntries = singleAccountId
        ? [
            ...mappedDetails,
            {
              ledgerId: singleAccountId,
              ledgerName: accLedger?.name || 'Unknown',
              drCr: headerSide,
              amountPaise: totalPaise,
              billRefType: 'On Account',
              billRefName: singleAccountRef.trim() || voucherNo || undefined,
              chequeNo: singleAccountRef.trim() || undefined,
            },
          ]
        : mappedDetails;
    } else if (isAccountingInvoiceActive) {
      if (!partyLedgerId) {
        setError('Select a Party Account (Customer / Supplier / Cash) for this voucher.');
        return;
      }
      const headerSide = getSingleHeaderSide(voucherType);
      const lineSide: DrCr = headerSide === 'Dr' ? 'Cr' : 'Dr';
      const validRows = singleLines.filter((r) =>
        isZeroValue ? Boolean(r.ledgerId) : r.ledgerId && toMinor(r.amount) > 0
      );
      if (validRows.length === 0 && !isZeroValue) {
        setError('Enter at least one particulars ledger line with a valid amount.');
        return;
      }
      let totalPaise = 0;
      const mappedDetails: VoucherEntryLine[] = validRows.map((e) => {
        const ldg = dataset.ledgers.find((l) => l.id === e.ledgerId);
        const cc = dataset.costCentres.find((c) => c.id === e.costCentreId);
        const tds = dataset.tdsSections.find((t) => t.id === e.tdsSectionId);
        const amt = isZeroValue ? 0 : toMinor(e.amount);
        totalPaise += amt;
        return {
          ledgerId: e.ledgerId,
          ledgerName: ldg?.name || 'Unknown',
          drCr: lineSide,
          amountPaise: amt,
          costCentreId: e.costCentreId || undefined,
          costCentreName: cc?.name || undefined,
          billRefType: e.billRefType,
          billRefName: e.billRefName || voucherNo || undefined,
          chequeNo: e.chequeNo || undefined,
          tdsSectionId: tds?.id || undefined,
          tdsRate: tds?.ratePercent || undefined,
          tdsAmountPaise: tds && amt > 0 ? Math.round((amt * tds.ratePercent) / 100) : undefined,
          ...(e.narration?.trim() ? { narration: e.narration.trim() } : {}),
        };
      });
      const applyAccInvTds =
        !isZeroValue &&
        voucherType === 'Purchase' &&
        appliedAutoTdsPaise > 0 &&
        autoTdsEval &&
        totalPaise > appliedAutoTdsPaise;
      const cleanMappedDetails: VoucherEntryLine[] = applyAccInvTds
        ? mappedDetails.map((m) => ({
            ...m,
            tdsSectionId: undefined,
            tdsRate: undefined,
            tdsAmountPaise: undefined,
          }))
        : mappedDetails;
      const partyLdg = dataset.ledgers.find((l) => l.id === partyLedgerId);
      const tdsPayableLdg = dataset.ledgers.find((l) => l.id === 'ldg_tds_payable');
      const partyEntry: VoucherEntryLine = {
        ledgerId: partyLedgerId,
        ledgerName: partyLdg?.name || 'Unknown',
        drCr: headerSide,
        amountPaise: applyAccInvTds ? totalPaise - appliedAutoTdsPaise : totalPaise,
        billRefType: 'New Ref',
        billRefName: referenceNo.trim() || voucherNo || preview.nextNo,
      };
      finalEntries = [partyEntry, ...cleanMappedDetails];
      if (applyAccInvTds && autoTdsEval) {
        finalEntries.push({
          ledgerId: tdsPayableLdg?.id || 'ldg_tds_payable',
          ledgerName: tdsPayableLdg?.name || 'TDS Payable',
          drCr: headerSide,
          amountPaise: appliedAutoTdsPaise,
          tdsSectionId: autoTdsEval.section.id,
          tdsRate: autoTdsEval.effectiveRate,
          tdsAmountPaise: appliedAutoTdsPaise,
          billRefType: 'New Ref',
          billRefName: referenceNo.trim() || voucherNo || preview.nextNo,
          narration: `TDS u/s ${autoTdsEval.section.code} @ ${autoTdsEval.effectiveRate}% on ${partyLdg?.name || 'Party'}${
            partyLdg?.pan ? ` (PAN: ${partyLdg.pan})` : ' (No PAN - 206AA)'
          }`,
        });
      }
    } else {
      finalEntries = entries
        .filter((e) => (isZeroValue ? Boolean(e.ledgerId) : e.ledgerId && toMinor(e.amount) > 0))
        .map((e) => {
          const ldg = dataset.ledgers.find((l) => l.id === e.ledgerId);
          const cc = dataset.costCentres.find((c) => c.id === e.costCentreId);
          const tds = dataset.tdsSections.find((t) => t.id === e.tdsSectionId);
          const amt = isZeroValue ? 0 : toMinor(e.amount);
          return {
            ledgerId: e.ledgerId,
            ledgerName: ldg?.name || 'Unknown',
            drCr: e.drCr,
            amountPaise: amt,
            costCentreId: e.costCentreId || undefined,
            costCentreName: cc?.name || undefined,
            billRefType: e.billRefType,
            billRefName: e.billRefName || voucherNo || undefined,
            chequeNo: e.chequeNo || undefined,
            tdsSectionId: tds?.id || undefined,
            tdsRate: tds?.ratePercent || undefined,
            tdsAmountPaise: tds && amt > 0 ? Math.round((amt * tds.ratePercent) / 100) : undefined,
            ...(e.narration?.trim() ? { narration: e.narration.trim() } : {}),
          };
        });

      if (!isNonAcc && !isZeroValue) {
        const dr = finalEntries.filter((x) => x.drCr === 'Dr').reduce((s, x) => s + x.amountPaise, 0);
        const cr = finalEntries.filter((x) => x.drCr === 'Cr').reduce((s, x) => s + x.amountPaise, 0);
        if (finalEntries.length < 2) {
          setError('Double-entry voucher requires at least 2 balanced ledger lines.');
          return;
        }
        if (dr !== cr) {
          setError(
            `Voucher is out of balance by ${formatMoney(Math.abs(dr - cr), {
              symbol: company.currencySymbol,
              showZero: true,
            })} (${dr > cr ? 'Debit exceeds Credit' : 'Credit exceeds Debit'}).`
          );
          return;
        }
      }
    }

    const effectivePartyId =
      mode === 'inventory' || isAccountingInvoiceActive
        ? partyLedgerId
        : finalEntries.find((e) => e.drCr === getSingleHeaderSide(voucherType))?.ledgerId ||
          finalEntries[0]?.ledgerId;
    const effectiveParty = dataset.ledgers.find((l) => l.id === effectivePartyId);

    // Credit limit enforcement / alert
    const cfSettings = loadCashflowSettings(company.id);
    const creditRes = checkPartyCreditLimit({
      dataset,
      partyLedger: effectiveParty,
      voucherType,
      voucherDate: date,
      newTotalPaise:
        mode === 'inventory'
          ? computedInv.grandTotal
          : finalEntries.reduce((s, e) => (e.drCr === 'Dr' ? s + e.amountPaise : s), 0),
      editingVoucher: asDuplicate ? null : editingVoucher,
    });
    if (creditRes?.exceeded && cfSettings.creditLimitMode === 'block') {
      setError(
        `Credit limit exceeded for ${effectiveParty?.name || 'Party'}! Limit: ${formatMoney(creditRes.limitPaise, {
          symbol: company.currencySymbol,
          showZero: true,
        })}, Projected: ${formatMoney(creditRes.projectedExposurePaise, {
          symbol: company.currencySymbol,
          showZero: true,
        })}. Increase limit or change mode in Party Reminders & Credit Limits.`
      );
      return;
    }

    const trimmedNo = voucherNo.trim();
    if (!asDuplicate && trimmedNo) {
      const dupVch = dataset.vouchers.find(
        (v) =>
          v.id !== editingVoucher?.id &&
          v.voucherType === voucherType &&
          (v.voucherNo || '').trim().toLowerCase() === trimmedNo.toLowerCase()
      );
      if (dupVch) {
        setError(`Voucher number "${trimmedNo}" already exists for ${voucherType}. Enter a unique number.`);
        return;
      }
    }

    setSaving(true);
    try {
      const saved = await onSaveVoucher(
        {
          id: editingVoucher && !asDuplicate ? editingVoucher.id : undefined,
          voucherType,
          voucherNo: asDuplicate ? '' : voucherNo.trim(),
          date,
          referenceNo: referenceNo.trim(),
          orderReference: orderReference.trim(),
          mode,
          entryMode:
            mode === 'accounting'
              ? SINGLE_ENTRY_VCH.has(voucherType) || isFinancialInvoiceVch
                ? entryMode
                : 'double'
              : undefined,
          partyLedgerId: effectivePartyId || undefined,
          partyLedgerName: effectiveParty?.name || undefined,
          partyGstin: effectiveParty?.gstin || undefined,
          billingAddress: billingAddress.trim(),
          shippingAddress: shippingAddress.trim(),
          paymentTerms: paymentTerms.trim(),
          supplyType,
          reverseCharge,
          ...(isSalesPriceEligible && mode === 'inventory' && priceLevel ? { priceLevel } : {}),
          isOptional,
          isZeroValue: isZeroValue || undefined,
          zeroValueReason: isZeroValue ? zeroValueReason : undefined,
          isCancelled: false,
          entries: finalEntries,
          inventoryLines: finalInvLines,
          additionalChargesPaise: isZeroValue ? 0 : toMinor(additionalCharges),
          roundOffPaise: mode === 'inventory' ? computedInv.roundOff : 0,
          taxableTotalPaise: mode === 'inventory' ? computedInv.taxableSum : undefined,
          cgstTotalPaise: mode === 'inventory' ? computedInv.cgstSum : undefined,
          sgstTotalPaise: mode === 'inventory' ? computedInv.sgstSum : undefined,
          igstTotalPaise: mode === 'inventory' ? computedInv.igstSum : undefined,
          cessTotalPaise: mode === 'inventory' ? computedInv.cessSum : undefined,
          vatTotalPaise: mode === 'inventory' && computedInv.vatSum > 0 ? computedInv.vatSum : undefined,
          exciseTotalPaise: mode === 'inventory' && computedInv.exciseSum > 0 ? computedInv.exciseSum : undefined,
          serviceTaxTotalPaise:
            mode === 'inventory' && computedInv.serviceTaxSum > 0 ? computedInv.serviceTaxSum : undefined,
          totalDebitPaise: finalEntries.filter((x) => x.drCr === 'Dr').reduce((s, x) => s + x.amountPaise, 0),
          totalCreditPaise: finalEntries.filter((x) => x.drCr === 'Cr').reduce((s, x) => s + x.amountPaise, 0),
          narration: narration.trim(),
          ...(fxCode && fxRateNum > 0
            ? {
                currencyCode: fxCode.toUpperCase(),
                currencySymbol: fxSymbol,
                exchangeRate: fxRateNum,
                foreignAmount: Number(
                  (
                    (Number(fxAmountInput) > 0
                      ? Number(fxAmountInput)
                      : (finalEntries.filter((x) => x.drCr === 'Dr').reduce((s, x) => s + x.amountPaise, 0) ||
                          computedInv.grandTotal) /
                        100 /
                        fxRateNum)
                  ).toFixed(2)
                ),
              }
            : {}),
          ...(editingVoucher && !asDuplicate
            ? {
                ...(editingVoucher.irn ? { irn: editingVoucher.irn } : {}),
                ...(editingVoucher.ackNo ? { ackNo: editingVoucher.ackNo } : {}),
                ...(editingVoucher.ackDate ? { ackDate: editingVoucher.ackDate } : {}),
                ...(editingVoucher.signedQrCode ? { signedQrCode: editingVoucher.signedQrCode } : {}),
                ...(editingVoucher.ewbNo ? { ewbNo: editingVoucher.ewbNo } : {}),
                ...(editingVoucher.ewbDate ? { ewbDate: editingVoucher.ewbDate } : {}),
                ...(editingVoucher.ewbValidTill ? { ewbValidTill: editingVoucher.ewbValidTill } : {}),
                ...(editingVoucher.transporterName ? { transporterName: editingVoucher.transporterName } : {}),
                ...(editingVoucher.transporterId ? { transporterId: editingVoucher.transporterId } : {}),
                ...(editingVoucher.vehicleNo ? { vehicleNo: editingVoucher.vehicleNo } : {}),
                ...(editingVoucher.transportMode ? { transportMode: editingVoucher.transportMode } : {}),
                ...(editingVoucher.distanceKm ? { distanceKm: editingVoucher.distanceKm } : {}),
                ...(editingVoucher.placeOfSupply ? { placeOfSupply: editingVoucher.placeOfSupply } : {}),
              }
            : {}),
        },
        !preview.isManual && preview.configId
          ? { voucherTypeId: preview.configId, prefix: preview.prefix, minNextNumber: preview.nextNumber }
          : undefined
      );

      if (fxCode && fxRateNum > 0) {
        const defaultFxLedger = dataset.ledgers.find((l) => /forex|exchange|currency/i.test(l.name));
        upsertVoucherForexEntry(company.id, saved, defaultFxLedger?.id || '');
      }

      setSavedNotice(
        `${asDuplicate ? 'Duplicated' : 'Saved'} ${saved.voucherType} #${saved.voucherNo}${
          saved.currencyCode && saved.foreignAmount
            ? ` (${saved.currencyCode} ${saved.foreignAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })} @ ${saved.exchangeRate})`
            : ''
        } successfully.`
      );

      if (!editingVoucher || asDuplicate || startNewAfterSave) {
        if (editingVoucher && startNewAfterSave) {
          onChangeType(voucherType);
        }
        resetFormForNewDocument();
        scheduleVoucherFocus(getFirstVoucherFocusSelector());
      } else {
        resetBaselineNextRenderRef.current = true;
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save transaction.');
    } finally {
      setSaving(false);
    }
  };

  const handleRequestCancel = () => {
    if (isDirty) setConfirmDiscard(true);
    else onBack();
  };

  const openQuickLedgerModal = (
    initial: Partial<Ledger> = {},
    target?: { kind: 'party' | 'singleHeader' | 'singleRow' | 'doubleRow'; rowIdx?: number }
  ) => {
    window.dispatchEvent(new CustomEvent('sa-close-autocompletes'));
    if (target) {
      quickLedgerTargetRef.current = target;
    } else if (activeSection === 'party' && isFlatParticularsTable) {
      quickLedgerTargetRef.current = { kind: isSingleEntryActive ? 'singleHeader' : 'party' };
    } else if (isFlatParticularsTable) {
      quickLedgerTargetRef.current = { kind: 'singleRow', rowIdx: activeSingleIdx };
    } else if (mode === 'inventory') {
      quickLedgerTargetRef.current = { kind: 'party' };
    } else {
      quickLedgerTargetRef.current = { kind: 'doubleRow', rowIdx: activeEntryIdx };
    }
    setQuickLedgerModal(initial);
  };

  const openCreateStockItem = (rowIdx = activeInvIdx) => {
    window.dispatchEvent(new CustomEvent('sa-close-autocompletes'));
    const safeIdx = Math.max(0, Math.min(rowIdx, invLines.length - 1));
    setQuickStockItemModal({ item: {}, rowIndex: safeIdx });
  };

  const openEditStockItem = (rowIdx = activeInvIdx) => {
    window.dispatchEvent(new CustomEvent('sa-close-autocompletes'));
    const safeIdx = Math.max(0, Math.min(rowIdx, invLines.length - 1));
    const itemId = invLines[safeIdx]?.stockItemId;
    if (!itemId) return;
    const item = dataset.stockItems.find((i) => i.id === itemId);
    if (item) {
      setQuickStockItemModal({ item, rowIndex: safeIdx });
    }
  };

  const insertInvRowAfter = (afterIdx: number) => {
    const nextIdx = afterIdx + 1;
    pendingFocusSelectorRef.current = `[data-inv-item="${nextIdx}"]`;
    setInvLines((prev) => [...prev.slice(0, nextIdx), makeBlankInvRow(), ...prev.slice(nextIdx)]);
    setActiveSection('inventory');
    setActiveInvIdx(nextIdx);
  };

  const appendBlankInvRow = () => insertInvRowAfter(invLines.length - 1);

  const insertSingleRowAfter = (afterIdx: number) => {
    const nextIdx = afterIdx + 1;
    pendingFocusSelectorRef.current = `[data-se-ledger="${nextIdx}"]`;
    const blank: EntryDraft = {
      ledgerId: '',
      drCr: getSingleHeaderSide(voucherType) === 'Dr' ? 'Cr' : 'Dr',
      amount: '',
      costCentreId: '',
      billRefType: voucherType === 'Contra' ? 'On Account' : 'New Ref',
      billRefName: '',
      chequeNo: '',
      tdsSectionId: '',
      narration: '',
    };
    setSingleLines((prev) => [...prev.slice(0, nextIdx), blank, ...prev.slice(nextIdx)]);
    setActiveSection('accounting');
    setActiveSingleIdx(nextIdx);
  };

  const appendBlankSingleRow = () => insertSingleRowAfter(singleLines.length - 1);

  const insertDoubleRowAfter = (afterIdx: number, autoFillDiff = true) => {
    const nextIdx = afterIdx + 1;
    const diff = accTotals.dr - accTotals.cr;
    pendingFocusSelectorRef.current = `[data-de-ledger="${nextIdx}"]`;
    const blank: EntryDraft = {
      ledgerId: '',
      drCr: diff > 0 ? 'Cr' : 'Dr',
      amount: autoFillDiff && diff !== 0 ? String(fromMinor(Math.abs(diff))) : '',
      costCentreId: '',
      billRefType: 'On Account',
      billRefName: '',
      chequeNo: '',
      tdsSectionId: '',
      narration: '',
    };
    setEntries((prev) => [...prev.slice(0, nextIdx), blank, ...prev.slice(nextIdx)]);
    setActiveSection('accounting');
    setActiveEntryIdx(nextIdx);
  };

  const appendBalancedDoubleRow = () => insertDoubleRowAfter(entries.length - 1, true);

  const autoBalanceLine = (idx: number) => {
    const diff = accTotals.dr - accTotals.cr;
    if (diff === 0) return;
    setEntries((prev) =>
      prev.map((row, i) => {
        if (i !== idx) return row;
        return {
          ...row,
          drCr: diff > 0 ? 'Cr' : 'Dr',
          amount: String(fromMinor(Math.abs(diff))),
        };
      })
    );
  };

  useEffect(() => {
    if (!isActive) return;
    const h = (e: KeyboardEvent) => {
      if (showPrintModal) {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          setShowPrintModal(false);
        } else if ((e.ctrlKey || e.metaKey) && matchesCharKey(e, 'p')) {
          e.preventDefault();
          e.stopPropagation();
          handlePrintVoucher();
        } else if (!e.ctrlKey && !e.altKey && e.key === '1') {
          e.preventDefault();
          e.stopPropagation();
          changePrintFormat('simple');
        } else if (!e.ctrlKey && !e.altKey && e.key === '2') {
          e.preventDefault();
          e.stopPropagation();
          changePrintFormat('professional');
        } else if (!e.ctrlKey && !e.altKey && matchesCharKey(e, 'f')) {
          e.preventDefault();
          e.stopPropagation();
          changePrintFormat(printFormat === 'simple' ? 'professional' : 'simple');
        }
        return;
      }
      if (showMoreDetails) {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          setShowMoreDetails(false);
        }
        return;
      }
      if (rowMenu) {
        if (e.key === 'Escape') {
          e.preventDefault();
          setRowMenu(null);
        }
        return;
      }
      if (quickLedgerModal || quickStockItemModal || quickGodownModal || confirmDelete || confirmDiscard || ledgerPicker) return;

      const target = e.target as HTMLElement | null;

      // Always allow Alt+C to quick-create Godown / Stock Item / Ledger even while a dropdown is open
      if (e.altKey && !e.ctrlKey && !e.metaKey && matchesCharKey(e, 'c')) {
        e.preventDefault();
        e.stopPropagation();
        window.dispatchEvent(new CustomEvent('sa-close-autocompletes'));
        if (target?.id === 'vch-godown-select' && onQuickSaveMaster) {
          setQuickGodownModal(true);
        } else if (mode === 'inventory' && INVOICE_CAPABLE.has(voucherType) && activeSection === 'inventory') {
          openCreateStockItem(activeInvIdx);
        } else {
          openQuickLedgerModal({});
        }
        return;
      }

      // Never intercept other keys inside open AutocompleteSelect popups
      if (target?.closest('.sa-autocomplete-open')) return;

      if (e.key === 'F2') {
        e.preventDefault();
        e.stopPropagation();
        if (restrictDateChange) {
          setError('Date cannot be changed in Free Workspace. Activate a license for custom dates.');
          return;
        }
        const el = dateInputRef.current;
        if (el) {
          el.focus();
          try {
            (el as HTMLInputElement & { showPicker?: () => void }).showPicker?.();
          } catch {
            // ignore
          }
        }
        return;
      } else if (e.key === 'F4') {
        e.preventDefault();
        e.stopPropagation();
        onChangeType('Contra');
        return;
      } else if (e.key === 'F5') {
        e.preventDefault();
        e.stopPropagation();
        onChangeType('Payment');
        return;
      } else if (e.key === 'F6') {
        e.preventDefault();
        e.stopPropagation();
        onChangeType('Receipt');
        return;
      } else if (e.key === 'F7') {
        e.preventDefault();
        e.stopPropagation();
        onChangeType('Journal');
        return;
      } else if (e.key === 'F8') {
        e.preventDefault();
        e.stopPropagation();
        onChangeType('Sales');
        return;
      } else if (e.key === 'F9') {
        e.preventDefault();
        e.stopPropagation();
        onChangeType('Purchase');
        return;
      } else if ((e.ctrlKey || e.metaKey) && !e.altKey && (matchesCharKey(e, 's') || matchesCharKey(e, 'a'))) {
        e.preventDefault();
        e.stopPropagation();
        void handleSave(false, false);
      } else if ((e.ctrlKey || e.metaKey) && !e.altKey && matchesCharKey(e, 'h')) {
        e.preventDefault();
        e.stopPropagation();
        toggleVoucherModeCycle();
      } else if (e.altKey && !e.ctrlKey && matchesCharKey(e, 'c')) {
        e.preventDefault();
        e.stopPropagation();
        if (mode === 'inventory' && INVOICE_CAPABLE.has(voucherType) && activeSection === 'inventory') {
          openCreateStockItem(activeInvIdx);
        } else {
          openQuickLedgerModal({});
        }
      } else if (e.ctrlKey && e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        if (mode === 'inventory' && INVOICE_CAPABLE.has(voucherType) && activeSection === 'inventory') {
          openEditStockItem(activeInvIdx);
        } else {
          const ldgId =
            activeSection === 'party'
              ? isSingleEntryActive
                ? singleAccountId
                : partyLedgerId
              : isFlatParticularsTable
              ? singleLines[activeSingleIdx]?.ledgerId || (isSingleEntryActive ? singleAccountId : partyLedgerId)
              : entries[activeEntryIdx]?.ledgerId;
          const ldg = dataset.ledgers.find((l) => l.id === ldgId);
          if (ldg) openQuickLedgerModal(ldg);
        }
      } else if (e.altKey && !e.ctrlKey && !e.metaKey && matchesCharKey(e, 'l')) {
        e.preventDefault();
        e.stopPropagation();
        if (mode === 'inventory') {
          setLedgerPicker({ target: 'party' });
        } else if (isFlatParticularsTable) {
          setLedgerPicker(
            activeSection === 'party'
              ? { target: isSingleEntryActive ? 'singleHeader' : 'party' }
              : { target: 'singleRow', rowIdx: activeSingleIdx }
          );
        } else {
          setLedgerPicker({ target: 'doubleRow', rowIdx: activeEntryIdx });
        }
        return;
      } else if ((e.ctrlKey || e.metaKey) && !e.altKey && matchesCharKey(e, 'n')) {
        e.preventDefault();
        e.stopPropagation();
        if (isDirty) setConfirmDiscard(true);
        else {
          onChangeType(voucherType);
          resetFormForNewDocument();
        }
        return;
      } else if (e.key === 'PageUp' && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        e.stopPropagation();
        if (navVouchers.length === 0) {
          setError(`No saved ${voucherType} vouchers yet.`);
          return;
        }
        if (isDirty) {
          setError('Save or discard current changes before opening previous voucher (PageUp).');
          return;
        }
        const targetVch =
          navIndex === -1
            ? navVouchers[navVouchers.length - 1]
            : navIndex > 0
              ? navVouchers[navIndex - 1]
              : undefined;
        if (targetVch) {
          handleOpenNavVoucher(targetVch);
        }
        return;
      } else if (e.key === 'PageDown' && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        e.stopPropagation();
        if (navVouchers.length === 0) {
          setError(`No saved ${voucherType} vouchers yet.`);
          return;
        }
        if (isDirty) {
          setError('Save or discard current changes before browsing vouchers (PageDown).');
          return;
        }
        if (navIndex === -1) {
          // On a fresh blank voucher (e.g., right after saving), PageDown jumps to the last saved entry
          handleOpenNavVoucher(navVouchers[navVouchers.length - 1]);
        } else if (navIndex < navVouchers.length - 1) {
          handleOpenNavVoucher(navVouchers[navIndex + 1]);
        } else {
          // At the latest saved voucher, PageDown returns to a fresh New voucher
          onChangeType(voucherType);
          resetFormForNewDocument();
        }
        return;
      } else if ((e.ctrlKey || e.metaKey) && !e.altKey && matchesCharKey(e, 'e')) {
        e.preventDefault();
        e.stopPropagation();
        if (!editingVoucher && navVouchers.length > 0) {
          handleOpenNavVoucher(navVouchers[navVouchers.length - 1]);
        } else {
          const firstField = voucherRootRef.current?.querySelector<HTMLElement>(
            'input:not([type="hidden"]):not(:disabled):not([readonly]), button[data-enter-nav="true"]:not(:disabled)'
          );
          firstField?.focus();
        }
        return;
      } else if ((e.ctrlKey || e.metaKey) && !e.altKey && matchesCharKey(e, 'd')) {
        if (editingVoucher) {
          e.preventDefault();
          e.stopPropagation();
          void handleSave(true, false);
        }
        return;
      } else if (e.altKey && !e.ctrlKey && !e.metaKey && matchesCharKey(e, 'd')) {
        if (editingVoucher) {
          e.preventDefault();
          e.stopPropagation();
          setConfirmDelete(true);
        }
        return;
      } else if ((e.ctrlKey || e.metaKey) && matchesCharKey(e, 'p')) {
        e.preventDefault();
        e.stopPropagation();
        setShowPrintModal(true);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (showMoreMenu) {
          setShowMoreMenu(false);
        } else {
          handleRequestCancel();
        }
      } else if (e.key === 'Enter' && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
        if (target?.id === 'vch-narration') {
          e.preventDefault();
          e.stopPropagation();
          saveButtonRef.current?.focus();
          return;
        }
        if (
          target &&
          (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.getAttribute('data-enter-nav') === 'true')
        ) {
          const invItemAttr = target.getAttribute('data-inv-item');
          const invEndAttr = target.getAttribute('data-inv-end');
          const seLedgerAttr = target.getAttribute('data-se-ledger');
          const seEndAttr = target.getAttribute('data-se-end');
          const deLedgerAttr = target.getAttribute('data-de-ledger');
          const deEndAttr = target.getAttribute('data-de-end');

          if (invItemAttr !== null) {
            const idx = Number(invItemAttr);
            const hasAnyItem = invLines.some((r) => Boolean(r.stockItemId));
            if (!invLines[idx]?.stockItemId && hasAnyItem) {
              e.preventDefault();
              e.stopPropagation();
              narrationInputRef.current?.focus();
              narrationInputRef.current?.select();
              return;
            }
          }

          if (invEndAttr !== null) {
            const idx = Number(invEndAttr);
            if (idx === invLines.length - 1) {
              e.preventDefault();
              e.stopPropagation();
              if (invLines[idx]?.stockItemId) appendBlankInvRow();
              else {
                narrationInputRef.current?.focus();
                narrationInputRef.current?.select();
              }
              return;
            }
          }

          if (seLedgerAttr !== null) {
            const idx = Number(seLedgerAttr);
            const hasAnyLedger = singleLines.some((r) => Boolean(r.ledgerId));
            if (!singleLines[idx]?.ledgerId && hasAnyLedger) {
              e.preventDefault();
              e.stopPropagation();
              narrationInputRef.current?.focus();
              narrationInputRef.current?.select();
              return;
            }
          }

          if (seEndAttr !== null) {
            const idx = Number(seEndAttr);
            if (idx === singleLines.length - 1) {
              e.preventDefault();
              e.stopPropagation();
              const cur = singleLines[idx];
              if (cur && (cur.ledgerId || toMinor(cur.amount) > 0)) appendBlankSingleRow();
              else {
                narrationInputRef.current?.focus();
                narrationInputRef.current?.select();
              }
              return;
            }
          }

          if (deLedgerAttr !== null) {
            const idx = Number(deLedgerAttr);
            const validCount = entries.filter((r) => r.ledgerId && toMinor(r.amount) > 0).length;
            if (!entries[idx]?.ledgerId && accTotals.diff === 0 && validCount >= 2) {
              e.preventDefault();
              e.stopPropagation();
              narrationInputRef.current?.focus();
              narrationInputRef.current?.select();
              return;
            }
          }

          if (deEndAttr !== null) {
            const idx = Number(deEndAttr);
            const curInputVal = target instanceof HTMLInputElement ? target.value : entries[idx]?.amount || '';
            const liveDr = entries.reduce(
              (sum, row, i) => sum + (row.drCr === 'Dr' ? toMinor(i === idx ? curInputVal : row.amount) : 0),
              0
            );
            const liveCr = entries.reduce(
              (sum, row, i) => sum + (row.drCr === 'Cr' ? toMinor(i === idx ? curInputVal : row.amount) : 0),
              0
            );
            const liveDiff = liveDr - liveCr;

            if (idx === entries.length - 1) {
              e.preventDefault();
              e.stopPropagation();
              if (liveDiff !== 0 && (entries[idx]?.ledgerId || toMinor(curInputVal) > 0)) {
                const nextIdx = entries.length;
                pendingFocusSelectorRef.current = `[data-de-ledger="${nextIdx}"]`;
                setEntries((prev) => [
                  ...prev,
                  {
                    ledgerId: '',
                    drCr: liveDiff > 0 ? 'Cr' : 'Dr',
                    amount: String(fromMinor(Math.abs(liveDiff))),
                    costCentreId: '',
                    billRefType: 'On Account',
                    billRefName: '',
                    chequeNo: '',
                    tdsSectionId: '',
                    narration: '',
                  },
                ]);
                setActiveSection('accounting');
                setActiveEntryIdx(nextIdx);
              } else {
                narrationInputRef.current?.focus();
                narrationInputRef.current?.select();
              }
              return;
            } else if (liveDiff !== 0 && !entries[idx + 1]?.ledgerId && toMinor(entries[idx + 1]?.amount || '') === 0) {
              e.preventDefault();
              e.stopPropagation();
              const nextSide: DrCr = liveDiff > 0 ? 'Cr' : 'Dr';
              setEntries((prev) =>
                prev.map((row, i) =>
                  i === idx + 1 ? { ...row, drCr: nextSide, amount: String(fromMinor(Math.abs(liveDiff))) } : row
                )
              );
              setActiveSection('accounting');
              setActiveEntryIdx(idx + 1);
              const nextEl = voucherRootRef.current?.querySelector<HTMLElement>(`[data-de-ledger="${idx + 1}"]`);
              nextEl?.focus();
              return;
            }
          }
        }
        moveFocusNextOnEnter(e, voucherRootRef.current);
      } else {
        moveFocusNextOnEnter(e, voucherRootRef.current);
      }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  });

  const docTitle =
    voucherType === 'Sales'
      ? company.gstEnabled
        ? 'TAX INVOICE'
        : 'INVOICE'
      : voucherType === 'Purchase'
      ? 'PURCHASE BILL'
      : `${voucherType.toUpperCase()} VOUCHER`;

  const hsnSummary = useMemo(() => {
    const map = new Map<
      string,
      { hsn: string; gstRate: number; taxable: number; cgst: number; sgst: number; igst: number; cess: number; otherTax: number }
    >();
    for (const l of computedInv.lines) {
      const hsn = l.hsnSac || '—';
      const key = `${hsn}|${l.gstRate}`;
      const cur = map.get(key) || { hsn, gstRate: l.gstRate, taxable: 0, cgst: 0, sgst: 0, igst: 0, cess: 0, otherTax: 0 };
      cur.taxable += l.taxablePaise;
      cur.cgst += l.cgstPaise;
      cur.sgst += l.sgstPaise;
      cur.igst += l.igstPaise;
      cur.cess += l.cessPaise || 0;
      cur.otherTax += (l.vatPaise || 0) + (l.excisePaise || 0) + (l.serviceTaxPaise || 0);
      map.set(key, cur);
    }
    return Array.from(map.values());
  }, [computedInv.lines]);

  const primaryBankLedger = useMemo(
    () =>
      dataset.ledgers.find(
        (l) =>
          isGroupDescendant(l.underGroupId, 'grp_bank', dataset.groups) &&
          Boolean(l.bankAccountNo || l.bankIfsc || l.bankName)
      ) || null,
    [dataset.ledgers, dataset.groups]
  );

  const companyMonogram = useMemo(() => {
    const raw = (company.logoText || '').trim();
    if (raw) return raw.slice(0, 3).toUpperCase();
    const initials = company.name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0])
      .join('');
    return (initials || 'SA').toUpperCase();
  }, [company.logoText, company.name]);

  const activeDocNo = voucherNo || preview.nextNo;
  const activeDateStr = formatDateDisplay(date, company.dateFormat);
  const totalAmountPaise =
    mode === 'inventory'
      ? computedInv.grandTotal
      : isFlatParticularsTable
      ? singleTotalPaise
      : Math.max(accTotals.dr, accTotals.cr);
  const partyDisplayName =
    mode === 'inventory' || isAccountingInvoiceActive
      ? selectedParty?.name || 'Cash / Counter Party'
      : (entries[0]?.ledgerId ? dataset.ledgers.find((l) => l.id === entries[0]?.ledgerId)?.name : '') ||
        'Cash / Counter Party';

  const fxDisplayMinor = (baseMinor: number) =>
    isFxActive ? Math.round(baseMinor / fxScale) : baseMinor;
  const fmtPrintMinor = (baseMinor: number, opts?: { withSymbol?: boolean; decimals?: number }) =>
    formatMoney(fxDisplayMinor(baseMinor), {
      symbol: opts?.withSymbol ? displayCurrencySymbol : '',
      decimals: opts?.decimals ?? 2,
      showZero: true,
      locale: isFxActive ? 'en-US' : 'en-IN',
    });
  const printWords = (baseMinor: number) =>
    isFxActive
      ? numberToWordsCurrency(fxDisplayMinor(baseMinor), fxCode)
      : numberToWordsINR(baseMinor);
  const fxRateRefText = isFxActive ? `1 ${fxCode} = ${company.currencySymbol}${fxRateNum}` : '';
  const fxBaseTotalText = (baseMinor: number) =>
    isFxActive
      ? `Base Equiv.: ${formatMoney(baseMinor, {
          symbol: company.currencySymbol,
          decimals: 2,
          showZero: true,
        })} (${fxRateRefText})`
      : '';

  const isSalesUpiEligible =
    (voucherType === 'Sales' || voucherType === 'Receipt' || voucherType === 'Sales Order') &&
    totalAmountPaise > 0 &&
    compliancePrefs.showUpiQrOnInvoice &&
    Boolean(compliancePrefs.upiId.trim());

  const cashflowSettings = useMemo(() => loadCashflowSettings(company.id), [company.id, showPrintModal]);

  const liveCreditLimitCheck = useMemo(
    () =>
      checkPartyCreditLimit({
        dataset,
        partyLedger: selectedParty,
        voucherType,
        voucherDate: date,
        newTotalPaise: totalAmountPaise,
        editingVoucher,
      }),
    [dataset, selectedParty, voucherType, date, totalAmountPaise, editingVoucher]
  );

  const invoiceShareText = useMemo(
    () =>
      buildInvoiceShareMessage({
        company,
        voucherType,
        voucherNo: activeDocNo,
        date,
        partyName: partyDisplayName,
        amountPaise: totalAmountPaise,
      }),
    [company, voucherType, activeDocNo, date, partyDisplayName, totalAmountPaise]
  );

  useEffect(() => {
    if (!showPrintModal) return;
    let cancelled = false;
    if (isSalesUpiEligible) {
      const uri = buildUpiUri({
        upiId: compliancePrefs.upiId,
        payeeName: compliancePrefs.upiPayeeName || company.name,
        amountRupees: totalAmountPaise / 100,
        note: `${compliancePrefs.upiNotePrefix || 'Inv'}-${voucherNo || preview.nextNo}`,
      });
      generateQrDataUrl(uri, 140)
        .then((u) => {
          if (!cancelled) setUpiQrUrl(u);
        })
        .catch(() => {
          if (!cancelled) setUpiQrUrl('');
        });
    } else {
      setUpiQrUrl('');
    }
    const irnPayload =
      editingVoucher?.signedQrCode ||
      (editingVoucher?.irn
        ? `IRN:${editingVoucher.irn}|Doc:${editingVoucher.voucherNo}|Amt:${(totalAmountPaise / 100).toFixed(2)}`
        : '');
    if (irnPayload) {
      generateQrDataUrl(irnPayload, 140)
        .then((u) => {
          if (!cancelled) setIrnQrUrl(u);
        })
        .catch(() => {
          if (!cancelled) setIrnQrUrl('');
        });
    } else {
      setIrnQrUrl('');
    }
    return () => {
      cancelled = true;
    };
  }, [
    showPrintModal,
    isSalesUpiEligible,
    compliancePrefs.upiId,
    compliancePrefs.upiPayeeName,
    compliancePrefs.upiNotePrefix,
    company.name,
    totalAmountPaise,
    voucherNo,
    preview.nextNo,
    editingVoucher?.irn,
    editingVoucher?.signedQrCode,
    editingVoucher?.voucherNo,
  ]);

  const simplePrintableContent = (
    <div className="inv-sheet inv-simple">
      <div className="inv-simple-head">
        <div className="inv-simple-co">{company.mailingName || company.name}</div>
        {(company.address || company.city || company.state) && (
          <div>
            {[company.address, company.city, company.state].filter(Boolean).join(', ')}
            {company.pinCode ? ` - ${company.pinCode}` : ''}
          </div>
        )}
        {(company.gstin || company.phone) && (
          <div className="inv-muted">
            {company.gstin ? `GSTIN: ${company.gstin}` : ''}
            {company.gstin && company.phone ? '  |  ' : ''}
            {company.phone ? `Ph: ${company.phone}` : ''}
          </div>
        )}
        <div className="inv-simple-title">
          {docTitle}
          {isZeroValue ? ` (ZERO-VALUE — ${zeroValueReason.toUpperCase()})` : ''}
        </div>
      </div>

      <div className="inv-simple-meta">
        <div>
          {isSingleEntryActive ? (
            <>
              <div>
                <strong>Account ({getSingleHeaderSide(voucherType)}):</strong>{' '}
                {dataset.ledgers.find((l) => l.id === singleAccountId)?.name || '—'}
              </div>
              {singleAccountRef && (
                <div>
                  <strong>Ref / Chq:</strong> {singleAccountRef}
                </div>
              )}
            </>
          ) : (
            <>
              <div>
                <strong>Party:</strong> {partyDisplayName}
              </div>
              {billingAddress && <div>{billingAddress}</div>}
              {shippingAddress && shippingAddress !== billingAddress && (
                <div>
                  <strong>Ship To:</strong> {shippingAddress}
                </div>
              )}
              {selectedParty?.gstin && (
                <div>
                  <strong>GSTIN:</strong> {selectedParty.gstin}
                </div>
              )}
              {selectedParty?.mobile && (
                <div>
                  <strong>Ph:</strong> {selectedParty.mobile}
                </div>
              )}
            </>
          )}
        </div>
        <div className="inv-right inv-mono">
          <div>
            <strong>{mode === 'inventory' ? 'Invoice No' : 'Voucher No'}:</strong> {activeDocNo}
          </div>
          <div>
            <strong>Date:</strong> {activeDateStr}
          </div>
          {referenceNo && (
            <div>
              <strong>Ref No:</strong> {referenceNo}
            </div>
          )}
          {paymentTerms && (
            <div>
              <strong>Terms:</strong> {paymentTerms}
            </div>
          )}
          {isFxActive && (
            <div>
              <strong>Currency:</strong> {fxCode} ({fxSymbol}) · {fxRateRefText}
            </div>
          )}
        </div>
      </div>

      {mode === 'inventory' && computedInv.lines.length > 0 ? (
        <table className="inv-simple-table">
          <thead>
            <tr>
              <th className="inv-center w-8">#</th>
              <th className="inv-left">Item / Particulars</th>
              <th className="inv-right">Qty</th>
              <th className="inv-right">Rate ({displayCurrencySymbol})</th>
              <th className="inv-right">Amount ({displayCurrencySymbol})</th>
            </tr>
          </thead>
          <tbody>
            {computedInv.lines.map((l, i) => (
              <tr key={i}>
                <td className="inv-center inv-mono">{i + 1}</td>
                <td>
                  <span className="inv-bold">{l.stockItemName}</span>
                  {l.discountPercent > 0 ? <span className="inv-muted"> (Disc {l.discountPercent}%)</span> : null}
                </td>
                <td className="inv-right inv-mono">
                  {l.quantity} {l.unitSymbol}
                </td>
                <td className="inv-right inv-mono">{fmtPrintMinor(l.ratePaise)}</td>
                <td className="inv-right inv-mono">{fmtPrintMinor(l.taxablePaise)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            {(totalTaxPaise > 0 || computedInv.addCharges > 0 || computedInv.roundOff !== 0) && (
              <tr>
                <td colSpan={4} className="inv-right">
                  Subtotal
                </td>
                <td className="inv-right inv-mono">
                  {fmtPrintMinor(computedInv.taxableSum, { withSymbol: true })}
                </td>
              </tr>
            )}
            {totalTaxPaise > 0 && (
              <tr>
                <td colSpan={4} className="inv-right">
                  GST Tax
                </td>
                <td className="inv-right inv-mono">
                  {fmtPrintMinor(totalTaxPaise, { withSymbol: true })}
                </td>
              </tr>
            )}
            {computedInv.addCharges > 0 && (
              <tr>
                <td colSpan={4} className="inv-right">
                  Additional Charges
                </td>
                <td className="inv-right inv-mono">
                  {fmtPrintMinor(computedInv.addCharges, { withSymbol: true })}
                </td>
              </tr>
            )}
            {computedInv.roundOff !== 0 && (
              <tr>
                <td colSpan={4} className="inv-right">
                  Round Off
                </td>
                <td className="inv-right inv-mono">
                  {fmtPrintMinor(computedInv.roundOff, { withSymbol: true })}
                </td>
              </tr>
            )}
            <tr className="inv-bold">
              <td colSpan={4} className="inv-right">
                Grand Total
              </td>
              <td className="inv-right inv-mono">
                {fmtPrintMinor(computedInv.grandTotal, { withSymbol: true })}
              </td>
            </tr>
            {appliedAutoTdsPaise > 0 && autoTdsEval && (
              <>
                <tr>
                  <td colSpan={4} className="inv-right">
                    Less: TDS u/s {autoTdsEval.section.code} ({autoTdsEval.effectiveRate}%)
                  </td>
                  <td className="inv-right inv-mono">
                    - {fmtPrintMinor(appliedAutoTdsPaise, { withSymbol: true })}
                  </td>
                </tr>
                <tr className="inv-bold">
                  <td colSpan={4} className="inv-right">
                    Net Payable
                  </td>
                  <td className="inv-right inv-mono">
                    {fmtPrintMinor(Math.max(0, computedInv.grandTotal - appliedAutoTdsPaise), { withSymbol: true })}
                  </td>
                </tr>
              </>
            )}
          </tfoot>
        </table>
      ) : isFlatParticularsTable ? (
        <table className="inv-simple-table">
          <thead>
            <tr>
              <th className="inv-left">
                Particulars ({getSingleHeaderSide(voucherType) === 'Dr' ? 'Cr' : 'Dr'})
              </th>
              <th className="inv-left w-32">Ref / Chq</th>
              <th className="inv-right w-32">Amount ({displayCurrencySymbol})</th>
            </tr>
          </thead>
          <tbody>
            {singleLines
              .filter((e) => e.ledgerId)
              .map((e, i) => {
                const l = dataset.ledgers.find((x) => x.id === e.ledgerId);
                return (
                  <tr key={i}>
                    <td>{l?.name}</td>
                    <td className="inv-mono">{e.billRefName || e.chequeNo || '—'}</td>
                    <td className="inv-right inv-mono">{fmtPrintMinor(toMinor(e.amount))}</td>
                  </tr>
                );
              })}
          </tbody>
          <tfoot>
            <tr className="inv-bold">
              <td colSpan={2} className="inv-right">
                Total
              </td>
              <td className="inv-right inv-mono">
                {fmtPrintMinor(singleTotalPaise, { withSymbol: true })}
              </td>
            </tr>
            {appliedAutoTdsPaise > 0 && autoTdsEval && (
              <>
                <tr>
                  <td colSpan={2} className="inv-right">
                    Less: TDS u/s {autoTdsEval.section.code} ({autoTdsEval.effectiveRate}%)
                  </td>
                  <td className="inv-right inv-mono">
                    - {fmtPrintMinor(appliedAutoTdsPaise, { withSymbol: true })}
                  </td>
                </tr>
                <tr className="inv-bold">
                  <td colSpan={2} className="inv-right">
                    Net Payable
                  </td>
                  <td className="inv-right inv-mono">
                    {fmtPrintMinor(Math.max(0, singleTotalPaise - appliedAutoTdsPaise), { withSymbol: true })}
                  </td>
                </tr>
              </>
            )}
          </tfoot>
        </table>
      ) : (
        <table className="inv-simple-table">
          <thead>
            <tr>
              <th className="inv-left">Particulars</th>
              <th className="inv-left w-32">Ref / Chq</th>
              <th className="inv-right w-28">Debit ({displayCurrencySymbol})</th>
              <th className="inv-right w-28">Credit ({displayCurrencySymbol})</th>
            </tr>
          </thead>
          <tbody>
            {entries
              .filter((e) => e.ledgerId)
              .map((e, i) => {
                const l = dataset.ledgers.find((x) => x.id === e.ledgerId);
                const amt = toMinor(e.amount);
                return (
                  <tr key={i}>
                    <td>
                      {e.drCr} {l?.name}
                    </td>
                    <td className="inv-mono">{e.billRefName || e.chequeNo || '—'}</td>
                    <td className="inv-right inv-mono">
                      {e.drCr === 'Dr' ? fmtPrintMinor(amt) : ''}
                    </td>
                    <td className="inv-right inv-mono">
                      {e.drCr === 'Cr' ? fmtPrintMinor(amt) : ''}
                    </td>
                  </tr>
                );
              })}
          </tbody>
          <tfoot>
            <tr className="inv-bold">
              <td colSpan={2} className="inv-right">
                Total
              </td>
              <td className="inv-right inv-mono">
                {fmtPrintMinor(accTotals.dr, { withSymbol: true })}
              </td>
              <td className="inv-right inv-mono">
                {fmtPrintMinor(accTotals.cr, { withSymbol: true })}
              </td>
            </tr>
          </tfoot>
        </table>
      )}

      <div className="inv-simple-words">
        <strong>Amount in Words:</strong> {printWords(totalAmountPaise)}
        {isFxActive && (
          <div className="inv-muted inv-mono" style={{ fontSize: '9.5px', marginTop: '2px' }}>
            {fxBaseTotalText(totalAmountPaise)}
          </div>
        )}
      </div>
      {narration && (
        <div className="mt-1">
          <strong>Narration:</strong> {narration}
        </div>
      )}

      {(editingVoucher?.irn || editingVoucher?.ewbNo) && (
        <div className="mt-1 inv-muted" style={{ fontSize: '9.5px' }}>
          {editingVoucher?.irn && (
            <div className="inv-mono">
              <strong>IRN:</strong> {editingVoucher.irn}
              {editingVoucher.ackNo ? ` | Ack: ${editingVoucher.ackNo}` : ''}
            </div>
          )}
          {editingVoucher?.ewbNo && (
            <div className="inv-mono">
              <strong>E-Way Bill:</strong> {editingVoucher.ewbNo}
              {editingVoucher.vehicleNo ? ` | Veh: ${editingVoucher.vehicleNo}` : ''}
            </div>
          )}
        </div>
      )}

      {(upiQrUrl || irnQrUrl) && (
        <div style={{ display: 'flex', gap: '12px', marginTop: '8px', alignItems: 'flex-start' }}>
          {upiQrUrl && (
            <div className="inv-qr-box">
              <img src={upiQrUrl} alt="UPI Payment QR" style={{ width: '74px', height: '74px' }} />
              <div style={{ fontSize: '8px', fontWeight: 700, marginTop: '2px' }}>SCAN TO PAY (UPI)</div>
              <div style={{ fontSize: '7.5px', color: '#475569' }}>{compliancePrefs.upiId}</div>
            </div>
          )}
          {irnQrUrl && (
            <div className="inv-qr-box">
              <img src={irnQrUrl} alt="E-Invoice IRN QR" style={{ width: '74px', height: '74px' }} />
              <div style={{ fontSize: '8px', fontWeight: 700, marginTop: '2px' }}>E-INVOICE QR</div>
            </div>
          )}
        </div>
      )}

      <div className="inv-simple-sign">
        <span>Receiver&apos;s Signature</span>
        <span className="inv-right">
          For <strong>{company.name}</strong>
          <br />
          Authorised Signatory
        </span>
      </div>
    </div>
  );

  const professionalPrintableContent = (
    <div className="inv-sheet inv-pro">
      <div className="inv-pro-frame">
        <div className="inv-pro-top">
          <div className="inv-pro-brand">
            <div className="inv-pro-logo">
              {isSafeLogoDataUrl(company.logoDataUrl) ? (
                <img
                  src={company.logoDataUrl}
                  alt={company.name}
                  className="w-full h-full object-contain bg-white rounded-[1px]"
                />
              ) : (
                companyMonogram
              )}
            </div>
            <div>
              <div className="inv-pro-co">{company.mailingName || company.name}</div>
              <div className="inv-pro-co-sub">
                {[company.address, company.city, company.state].filter(Boolean).join(', ')}
                {company.pinCode ? ` - ${company.pinCode}` : ''}
                {company.country ? `, ${company.country}` : ''}
              </div>
              <div className="inv-pro-co-sub inv-mono">
                {company.gstin ? `GSTIN: ${company.gstin}` : ''}
                {company.gstin && company.pan ? '  |  ' : ''}
                {company.pan ? `PAN: ${company.pan}` : ''}
              </div>
              {(company.phone || company.email) && (
                <div className="inv-pro-co-sub">
                  {company.phone ? `Tel: ${company.phone}` : ''}
                  {company.phone && company.email ? '  |  ' : ''}
                  {company.email ? `Email: ${company.email}` : ''}
                </div>
              )}
            </div>
          </div>
          <div className="inv-pro-docbox">
            <div className="inv-pro-doctitle">{docTitle}</div>
            <div className="inv-pro-badge">
              {isZeroValue
                ? `ZERO-VALUE · ${zeroValueReason}`
                : voucherType === 'Sales' && mode === 'inventory'
                ? 'Original for Recipient'
                : mode === 'inventory'
                ? 'Commercial Document'
                : isSingleEntryActive
                ? 'Single Entry Voucher'
                : isAccountingInvoiceActive
                ? 'Accounting Invoice'
                : isAsVoucherActive
                ? 'As Voucher (Double Entry)'
                : 'Accounting Voucher'}
            </div>
            <div className="inv-pro-docno inv-mono">No: {activeDocNo}</div>
            <div className="inv-muted inv-mono">Date: {activeDateStr}</div>
          </div>
        </div>

        <div className="inv-pro-grid-2">
          <div className="inv-pro-cell">
            {isSingleEntryActive ? (
              <>
                <div className="inv-pro-sec-label">
                  Cash / Bank Account ({getSingleHeaderSide(voucherType)})
                </div>
                <div className="inv-pro-party-name">
                  {dataset.ledgers.find((l) => l.id === singleAccountId)?.name || '—'}
                </div>
                {singleAccountRef && (
                  <div className="mt-1">
                    <strong>Instrument / Ref:</strong> <span className="inv-mono">{singleAccountRef}</span>
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="inv-pro-sec-label">
                  {isPurchaseSide ? 'Supplier / Vendor Details' : 'Bill To (Buyer)'}
                </div>
                <div className="inv-pro-party-name">{partyDisplayName}</div>
                {billingAddress && <div>{billingAddress}</div>}
                {selectedParty?.state && <div>State: {selectedParty.state}</div>}
                {(selectedParty?.gstin || selectedParty?.pan) && (
                  <div className="inv-mono text-[10px]">
                    {selectedParty?.gstin ? `GSTIN: ${selectedParty.gstin}` : ''}
                    {selectedParty?.gstin && selectedParty?.pan ? ' | ' : ''}
                    {selectedParty?.pan ? `PAN: ${selectedParty.pan}` : ''}
                  </div>
                )}
                {(selectedParty?.mobile || selectedParty?.email) && (
                  <div className="inv-muted">
                    {selectedParty?.mobile ? `Ph: ${selectedParty.mobile}` : ''}
                    {selectedParty?.mobile && selectedParty?.email ? ' | ' : ''}
                    {selectedParty?.email ? selectedParty.email : ''}
                  </div>
                )}
                {shippingAddress && shippingAddress !== billingAddress && (
                  <div className="inv-pro-shipto">
                    <div className="inv-pro-sec-label">Ship To (Consignee)</div>
                    <div>{shippingAddress}</div>
                  </div>
                )}
              </>
            )}
          </div>
          <div className="inv-pro-cell">
            <table className="inv-pro-kv">
              <tbody>
                <tr>
                  <td>{mode === 'inventory' ? 'Invoice No.' : 'Voucher No.'}</td>
                  <td className="inv-mono">{activeDocNo}</td>
                </tr>
                <tr>
                  <td>Date</td>
                  <td className="inv-mono">{activeDateStr}</td>
                </tr>
                {referenceNo && (
                  <tr>
                    <td>Reference No.</td>
                    <td className="inv-mono">{referenceNo}</td>
                  </tr>
                )}
                {orderReference && (
                  <tr>
                    <td>Order Reference</td>
                    <td className="inv-mono">{orderReference}</td>
                  </tr>
                )}
                {paymentTerms && (
                  <tr>
                    <td>Payment Terms</td>
                    <td>{paymentTerms}</td>
                  </tr>
                )}
                {isFxActive && (
                  <>
                    <tr>
                      <td>Currency</td>
                      <td className="inv-mono">{fxCode} ({fxSymbol})</td>
                    </tr>
                    <tr>
                      <td>Exch. Rate</td>
                      <td className="inv-mono">{fxRateRefText}</td>
                    </tr>
                  </>
                )}
                {mode === 'inventory' ? (
                  <>
                    <tr>
                      <td>Supply Type</td>
                      <td>
                        {supplyType}
                        {selectedParty?.state ? ` (${selectedParty.state})` : ''}
                      </td>
                    </tr>
                    <tr>
                      <td>Reverse Charge</td>
                      <td>{reverseCharge ? 'Yes' : 'No'}</td>
                    </tr>
                  </>
                ) : (
                  <tr>
                    <td>Entry Mode</td>
                    <td>
                      {isSingleEntryActive
                        ? 'Single Entry'
                        : isAccountingInvoiceActive
                        ? 'Accounting Invoice'
                        : isAsVoucherActive
                        ? 'As Voucher'
                        : 'Double Entry'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {mode === 'inventory' && computedInv.lines.length > 0 ? (
          <>
            <table className="inv-pro-table">
              <thead>
                <tr>
                  <th className="inv-center w-8">#</th>
                  <th className="inv-left">Description of Goods &amp; Batch</th>
                  <th className="inv-center">HSN/SAC</th>
                  <th className="inv-right">Qty</th>
                  <th className="inv-right">Rate ({displayCurrencySymbol})</th>
                  <th className="inv-right">Disc%</th>
                  <th className="inv-right">Taxable ({displayCurrencySymbol})</th>
                  <th className="inv-right">GST%</th>
                  <th className="inv-right">Tax Amt ({displayCurrencySymbol})</th>
                  <th className="inv-right">Total ({displayCurrencySymbol})</th>
                </tr>
              </thead>
              <tbody>
                {computedInv.lines.map((l, i) => {
                  const rowTax = l.cgstPaise + l.sgstPaise + l.igstPaise + (l.cessPaise || 0);
                  return (
                    <tr key={i}>
                      <td className="inv-center inv-mono">{i + 1}</td>
                      <td>
                        <div className="inv-bold">{l.stockItemName}</div>
                        {l.batchNo ? <div className="inv-muted">Batch: {l.batchNo}</div> : null}
                      </td>
                      <td className="inv-center inv-mono">{l.hsnSac || '—'}</td>
                      <td className="inv-right inv-mono">
                        {l.quantity} {l.unitSymbol}
                      </td>
                      <td className="inv-right inv-mono">{fmtPrintMinor(l.ratePaise)}</td>
                      <td className="inv-right inv-mono">{l.discountPercent ? `${l.discountPercent}%` : '—'}</td>
                      <td className="inv-right inv-mono">{fmtPrintMinor(l.taxablePaise)}</td>
                      <td className="inv-right inv-mono">{l.gstRate}%</td>
                      <td className="inv-right inv-mono">{fmtPrintMinor(rowTax)}</td>
                      <td className="inv-right inv-mono inv-bold">
                        {fmtPrintMinor(l.totalPaise)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            <div className="inv-pro-summary-split">
              <div className="inv-pro-summary-left">
                <div>
                  {hsnSummary.length > 0 && (totalTaxPaise > 0 || hsnSummary.some((h) => h.hsn !== '—')) && (
                    <div>
                      <div className="inv-pro-sec-label">HSN / SAC Tax Summary ({displayCurrencySymbol})</div>
                      <table className="inv-pro-hsn">
                        <thead>
                          <tr>
                            <th className="inv-left">HSN/SAC</th>
                            <th className="inv-right">Taxable</th>
                            {computedInv.igstSum > 0 ? (
                              <th className="inv-right">IGST</th>
                            ) : (
                              <>
                                <th className="inv-right">CGST</th>
                                <th className="inv-right">SGST</th>
                              </>
                            )}
                            <th className="inv-right">Total Tax</th>
                          </tr>
                        </thead>
                        <tbody>
                          {hsnSummary.map((h, idx) => {
                            const rowTax = h.cgst + h.sgst + h.igst + h.cess + h.otherTax;
                            return (
                              <tr key={idx}>
                                <td className="inv-mono">
                                  {h.hsn} ({h.gstRate}%)
                                </td>
                                <td className="inv-right inv-mono">{fmtPrintMinor(h.taxable)}</td>
                                {computedInv.igstSum > 0 ? (
                                  <td className="inv-right inv-mono">{fmtPrintMinor(h.igst)}</td>
                                ) : (
                                  <>
                                    <td className="inv-right inv-mono">{fmtPrintMinor(h.cgst)}</td>
                                    <td className="inv-right inv-mono">{fmtPrintMinor(h.sgst)}</td>
                                  </>
                                )}
                                <td className="inv-right inv-mono inv-bold">
                                  {fmtPrintMinor(rowTax)}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
                <div className="inv-pro-words-box">
                  <div className="inv-pro-sec-label">Amount Chargeable (in Words)</div>
                  <div className="inv-bold">{printWords(computedInv.grandTotal)}</div>
                  {isFxActive && (
                    <div className="inv-muted inv-mono" style={{ fontSize: '9px', marginTop: '2px' }}>
                      {fxBaseTotalText(computedInv.grandTotal)}
                    </div>
                  )}
                </div>
              </div>
              <div className="inv-pro-summary-right">
                <table className="inv-pro-totals">
                  <tbody>
                    <tr>
                      <td>Taxable Value</td>
                      <td className="inv-right inv-mono">
                        {fmtPrintMinor(computedInv.taxableSum, { withSymbol: true })}
                      </td>
                    </tr>
                    {computedInv.cgstSum > 0 && (
                      <tr>
                        <td>CGST</td>
                        <td className="inv-right inv-mono">
                          {fmtPrintMinor(computedInv.cgstSum, { withSymbol: true })}
                        </td>
                      </tr>
                    )}
                    {computedInv.sgstSum > 0 && (
                      <tr>
                        <td>SGST</td>
                        <td className="inv-right inv-mono">
                          {fmtPrintMinor(computedInv.sgstSum, { withSymbol: true })}
                        </td>
                      </tr>
                    )}
                    {computedInv.igstSum > 0 && (
                      <tr>
                        <td>IGST</td>
                        <td className="inv-right inv-mono">
                          {fmtPrintMinor(computedInv.igstSum, { withSymbol: true })}
                        </td>
                      </tr>
                    )}
                    {computedInv.cessSum > 0 && (
                      <tr>
                        <td>GST Cess</td>
                        <td className="inv-right inv-mono">
                          {fmtPrintMinor(computedInv.cessSum, { withSymbol: true })}
                        </td>
                      </tr>
                    )}
                    {computedInv.vatSum > 0 && (
                      <tr>
                        <td>VAT</td>
                        <td className="inv-right inv-mono">
                          {fmtPrintMinor(computedInv.vatSum, { withSymbol: true })}
                        </td>
                      </tr>
                    )}
                    {computedInv.exciseSum > 0 && (
                      <tr>
                        <td>Excise Duty</td>
                        <td className="inv-right inv-mono">
                          {fmtPrintMinor(computedInv.exciseSum, { withSymbol: true })}
                        </td>
                      </tr>
                    )}
                    {computedInv.serviceTaxSum > 0 && (
                      <tr>
                        <td>Service Tax</td>
                        <td className="inv-right inv-mono">
                          {fmtPrintMinor(computedInv.serviceTaxSum, { withSymbol: true })}
                        </td>
                      </tr>
                    )}
                    {computedInv.addCharges > 0 && (
                      <tr>
                        <td>Additional Charges</td>
                        <td className="inv-right inv-mono">
                          {fmtPrintMinor(computedInv.addCharges, { withSymbol: true })}
                        </td>
                      </tr>
                    )}
                    {computedInv.roundOff !== 0 && (
                      <tr>
                        <td>Round Off</td>
                        <td className="inv-right inv-mono">
                          {fmtPrintMinor(computedInv.roundOff, { withSymbol: true })}
                        </td>
                      </tr>
                    )}
                    <tr className="inv-pro-grand">
                      <td>Grand Total</td>
                      <td className="inv-right inv-mono">
                        {fmtPrintMinor(computedInv.grandTotal, { withSymbol: true })}
                      </td>
                    </tr>
                    {appliedAutoTdsPaise > 0 && autoTdsEval && (
                      <>
                        <tr>
                          <td>Less: TDS u/s {autoTdsEval.section.code} ({autoTdsEval.effectiveRate}%)</td>
                          <td className="inv-right inv-mono">
                            - {fmtPrintMinor(appliedAutoTdsPaise, { withSymbol: true })}
                          </td>
                        </tr>
                        <tr className="inv-pro-grand">
                          <td>Net Payable</td>
                          <td className="inv-right inv-mono">
                            {fmtPrintMinor(Math.max(0, computedInv.grandTotal - appliedAutoTdsPaise), { withSymbol: true })}
                          </td>
                        </tr>
                      </>
                    )}
                    {isFxActive && (
                      <tr>
                        <td colSpan={2} className="inv-right inv-muted inv-mono" style={{ fontSize: '9px' }}>
                          {fxBaseTotalText(computedInv.grandTotal)}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        ) : isFlatParticularsTable ? (
          <>
            <table className="inv-pro-table">
              <thead>
                <tr>
                  <th className="inv-center w-8">#</th>
                  <th className="inv-left">
                    Particulars ({getSingleHeaderSide(voucherType) === 'Dr' ? 'Cr' : 'Dr'})
                  </th>
                  <th className="inv-left w-32">Ref / Instrument</th>
                  <th className="inv-right w-32">Amount ({displayCurrencySymbol})</th>
                </tr>
              </thead>
              <tbody>
                {singleLines
                  .filter((e) => e.ledgerId)
                  .map((e, i) => {
                    const l = dataset.ledgers.find((x) => x.id === e.ledgerId);
                    return (
                      <tr key={i}>
                        <td className="inv-center inv-mono">{i + 1}</td>
                        <td className="inv-bold">{l?.name}</td>
                        <td className="inv-mono">{e.billRefName || e.chequeNo || '—'}</td>
                        <td className="inv-right inv-mono inv-bold">
                          {fmtPrintMinor(toMinor(e.amount))}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
              <tfoot>
                <tr className="inv-pro-grand">
                  <td colSpan={3} className="inv-right">
                    Total Amount
                  </td>
                  <td className="inv-right inv-mono">
                    {fmtPrintMinor(singleTotalPaise, { withSymbol: true })}
                  </td>
                </tr>
                {appliedAutoTdsPaise > 0 && autoTdsEval && (
                  <>
                    <tr>
                      <td colSpan={3} className="inv-right">
                        Less: TDS u/s {autoTdsEval.section.code} ({autoTdsEval.effectiveRate}%)
                      </td>
                      <td className="inv-right inv-mono">
                        - {fmtPrintMinor(appliedAutoTdsPaise, { withSymbol: true })}
                      </td>
                    </tr>
                    <tr className="inv-pro-grand">
                      <td colSpan={3} className="inv-right">
                        Net Payable
                      </td>
                      <td className="inv-right inv-mono">
                        {fmtPrintMinor(Math.max(0, singleTotalPaise - appliedAutoTdsPaise), { withSymbol: true })}
                      </td>
                    </tr>
                  </>
                )}
              </tfoot>
            </table>
            <div className="p-2.5 border-b border-slate-900">
              <div className="inv-pro-words-box">
                <div className="inv-pro-sec-label">Amount in Words</div>
                <div className="inv-bold">{printWords(singleTotalPaise)}</div>
                {isFxActive && (
                  <div className="inv-muted inv-mono" style={{ fontSize: '9px', marginTop: '2px' }}>
                    {fxBaseTotalText(singleTotalPaise)}
                  </div>
                )}
              </div>
            </div>
          </>
        ) : (
          <>
            <table className="inv-pro-table">
              <thead>
                <tr>
                  <th className="inv-center w-8">#</th>
                  <th className="inv-left">Particulars</th>
                  <th className="inv-left w-32">Ref / Instrument</th>
                  <th className="inv-right w-28">Debit ({displayCurrencySymbol})</th>
                  <th className="inv-right w-28">Credit ({displayCurrencySymbol})</th>
                </tr>
              </thead>
              <tbody>
                {entries
                  .filter((e) => e.ledgerId)
                  .map((e, i) => {
                    const l = dataset.ledgers.find((x) => x.id === e.ledgerId);
                    const amt = toMinor(e.amount);
                    return (
                      <tr key={i}>
                        <td className="inv-center inv-mono">{i + 1}</td>
                        <td>
                          <span className="inv-muted inv-bold mr-1.5">{e.drCr}</span>
                          <span className="inv-bold">{l?.name}</span>
                        </td>
                        <td className="inv-mono">{e.billRefName || e.chequeNo || '—'}</td>
                        <td className="inv-right inv-mono">
                          {e.drCr === 'Dr' ? fmtPrintMinor(amt) : ''}
                        </td>
                        <td className="inv-right inv-mono">
                          {e.drCr === 'Cr' ? fmtPrintMinor(amt) : ''}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
              <tfoot>
                <tr className="inv-pro-grand">
                  <td colSpan={3} className="inv-right">
                    Total
                  </td>
                  <td className="inv-right inv-mono">
                    {fmtPrintMinor(accTotals.dr, { withSymbol: true })}
                  </td>
                  <td className="inv-right inv-mono">
                    {fmtPrintMinor(accTotals.cr, { withSymbol: true })}
                  </td>
                </tr>
              </tfoot>
            </table>
            <div className="p-2.5 border-b border-slate-900">
              <div className="inv-pro-words-box">
                <div className="inv-pro-sec-label">Amount in Words</div>
                <div className="inv-bold">{printWords(Math.max(accTotals.dr, accTotals.cr))}</div>
                {isFxActive && (
                  <div className="inv-muted inv-mono" style={{ fontSize: '9px', marginTop: '2px' }}>
                    {fxBaseTotalText(Math.max(accTotals.dr, accTotals.cr))}
                  </div>
                )}
              </div>
            </div>
          </>
        )}

        <div className="inv-pro-footer-grid">
          <div className="inv-pro-footer-left">
            {primaryBankLedger && mode === 'inventory' && (
              <div className="inv-pro-bank">
                <div className="inv-pro-sec-label">Company Bank Details</div>
                <div>
                  <strong>Bank:</strong> {primaryBankLedger.bankName || primaryBankLedger.name}
                  {primaryBankLedger.bankBranch ? ` (${primaryBankLedger.bankBranch})` : ''}
                </div>
                <div className="inv-mono">
                  {primaryBankLedger.bankAccountNo ? `A/c No: ${primaryBankLedger.bankAccountNo}` : ''}
                  {primaryBankLedger.bankAccountNo && primaryBankLedger.bankIfsc ? '  |  ' : ''}
                  {primaryBankLedger.bankIfsc ? `IFSC: ${primaryBankLedger.bankIfsc}` : ''}
                </div>
              </div>
            )}
            {(editingVoucher?.irn || editingVoucher?.ewbNo) && (
              <div style={{ fontSize: '9px', borderBottom: '1px dashed #cbd5e1', paddingBottom: '4px' }}>
                {editingVoucher?.irn && (
                  <div className="inv-mono" style={{ wordBreak: 'break-all' }}>
                    <strong>IRN:</strong> {editingVoucher.irn}
                    {editingVoucher.ackNo ? ` · Ack: ${editingVoucher.ackNo}` : ''}
                    {editingVoucher.ackDate ? ` (${editingVoucher.ackDate})` : ''}
                  </div>
                )}
                {editingVoucher?.ewbNo && (
                  <div className="inv-mono">
                    <strong>E-Way Bill:</strong> {editingVoucher.ewbNo}
                    {editingVoucher.ewbValidTill ? ` · Valid: ${editingVoucher.ewbValidTill}` : ''}
                    {editingVoucher.vehicleNo ? ` · Veh: ${editingVoucher.vehicleNo}` : ''}
                  </div>
                )}
              </div>
            )}
            {(upiQrUrl || irnQrUrl) && (
              <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-start', paddingTop: '2px' }}>
                {upiQrUrl && (
                  <div className="inv-qr-box">
                    <img src={upiQrUrl} alt="UPI QR" style={{ width: '74px', height: '74px' }} />
                    <div style={{ fontSize: '7.5px', fontWeight: 700, marginTop: '2px' }}>SCAN TO PAY (UPI)</div>
                    <div style={{ fontSize: '7px', color: '#475569' }}>{compliancePrefs.upiId}</div>
                  </div>
                )}
                {irnQrUrl && (
                  <div className="inv-qr-box">
                    <img src={irnQrUrl} alt="E-Invoice QR" style={{ width: '74px', height: '74px' }} />
                    <div style={{ fontSize: '7.5px', fontWeight: 700, marginTop: '2px' }}>E-INVOICE QR</div>
                  </div>
                )}
              </div>
            )}
            {narration && (
              <div>
                <div className="inv-pro-sec-label">Narration / Remarks</div>
                <div>{narration}</div>
              </div>
            )}
            <div>
              <div className="inv-pro-sec-label">Declaration</div>
              <div className="inv-muted">
                We declare that this {mode === 'inventory' ? 'invoice' : 'voucher'} shows the actual price and true
                particulars of the transaction described above.
                {company.city ? ` Subject to ${company.city} jurisdiction.` : ''}
              </div>
            </div>
          </div>
          <div className="inv-pro-footer-right">
            <div className="inv-bold text-slate-900">For {company.mailingName || company.name}</div>
            <div className="inv-pro-sign-line">
              <span className="inv-muted border-t border-slate-300 pt-0.5">Receiver&apos;s Sign</span>
              <span className="inv-bold border-t border-slate-900 pt-0.5">Authorised Signatory</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  const thermalPrintableContent = (
    <div
      className="inv-thermal"
      style={{
        maxWidth: printFormat === 'thermal58' ? '52mm' : '74mm',
        margin: '0 auto',
        padding: '6px 4px',
        fontFamily: '"IBM Plex Mono", "Courier New", monospace',
        fontSize: printFormat === 'thermal58' ? '9.5px' : '10.5px',
        color: '#000',
      }}
    >
      <div className="inv-thermal-center">
        <div style={{ fontWeight: 700, fontSize: printFormat === 'thermal58' ? '12px' : '13px', textTransform: 'uppercase' }}>
          {company.mailingName || company.name}
        </div>
        {(company.address || company.city) && (
          <div style={{ fontSize: '9px' }}>
            {[company.address, company.city].filter(Boolean).join(', ')}
          </div>
        )}
        {company.gstin && <div style={{ fontSize: '9px' }}>GSTIN: {company.gstin}</div>}
        {company.phone && <div style={{ fontSize: '9px' }}>Ph: {company.phone}</div>}
        <div style={{ fontWeight: 700, marginTop: '3px', fontSize: '10.5px' }}>
          {voucherType === 'Sales' ? 'TAX INVOICE / CASH MEMO' : docTitle}
        </div>
        {isZeroValue && (
          <div style={{ fontSize: '9px', fontWeight: 700 }}>
            ZERO-VALUE ({zeroValueReason.toUpperCase()})
          </div>
        )}
      </div>
      <div className="inv-thermal-rule" />
      <div className="inv-thermal-kv">
        <span>Bill: <strong>{activeDocNo}</strong></span>
        <span>{formatDateDisplay(date, company.dateFormat)}</span>
      </div>
      <div className="inv-thermal-kv">
        <span>Party: {partyDisplayName}</span>
      </div>
      {selectedParty?.gstin && (
        <div className="inv-thermal-kv">
          <span>GSTIN: {selectedParty.gstin}</span>
        </div>
      )}
      {isFxActive && (
        <div className="inv-thermal-kv" style={{ fontSize: '8.5px' }}>
          <span>Currency: {fxCode} ({fxSymbol})</span>
          <span>{fxRateRefText}</span>
        </div>
      )}
      <div className="inv-thermal-rule" />
      {mode === 'inventory' && computedInv.lines.length > 0 ? (
        <table className="inv-thermal-table">
          <thead>
            <tr>
              <th style={{ textAlign: 'left' }}>Item</th>
              <th style={{ textAlign: 'right' }}>Qty</th>
              <th style={{ textAlign: 'right' }}>Rate ({displayCurrencySymbol})</th>
              <th style={{ textAlign: 'right' }}>Amt ({displayCurrencySymbol})</th>
            </tr>
          </thead>
          <tbody>
            {computedInv.lines.map((r, i) => (
              <tr key={i}>
                <td style={{ textAlign: 'left' }}>
                  {r.stockItemName}
                  {r.gstRate > 0 ? <div style={{ fontSize: '8px', color: '#475569' }}>GST {r.gstRate}%</div> : null}
                </td>
                <td style={{ textAlign: 'right' }}>{r.quantity}</td>
                <td style={{ textAlign: 'right' }}>{(fxDisplayMinor(r.ratePaise) / 100).toFixed(2)}</td>
                <td style={{ textAlign: 'right' }}>{(fxDisplayMinor(r.totalPaise) / 100).toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <table className="inv-thermal-table">
          <thead>
            <tr>
              <th style={{ textAlign: 'left' }}>Particulars</th>
              <th style={{ textAlign: 'right' }}>Amt ({displayCurrencySymbol})</th>
            </tr>
          </thead>
          <tbody>
            {entries
              .filter((e) => e.ledgerId && toMinor(e.amount) > 0)
              .map((e, i) => (
                <tr key={i}>
                  <td style={{ textAlign: 'left' }}>
                    {dataset.ledgers.find((l) => l.id === e.ledgerId)?.name || 'Entry'}
                  </td>
                  <td style={{ textAlign: 'right' }}>{(fxDisplayMinor(toMinor(e.amount)) / 100).toFixed(2)}</td>
                </tr>
              ))}
          </tbody>
        </table>
      )}
      <div className="inv-thermal-rule" />
      {mode === 'inventory' && (
        <>
          <div className="inv-thermal-kv">
            <span>Taxable</span>
            <span>{fmtPrintMinor(computedInv.taxableSum, { withSymbol: true })}</span>
          </div>
          {computedInv.cgstSum > 0 && (
            <div className="inv-thermal-kv">
              <span>CGST</span>
              <span>{fmtPrintMinor(computedInv.cgstSum, { withSymbol: true })}</span>
            </div>
          )}
          {computedInv.sgstSum > 0 && (
            <div className="inv-thermal-kv">
              <span>SGST</span>
              <span>{fmtPrintMinor(computedInv.sgstSum, { withSymbol: true })}</span>
            </div>
          )}
          {computedInv.igstSum > 0 && (
            <div className="inv-thermal-kv">
              <span>IGST</span>
              <span>{fmtPrintMinor(computedInv.igstSum, { withSymbol: true })}</span>
            </div>
          )}
          {computedInv.roundOff !== 0 && (
            <div className="inv-thermal-kv">
              <span>Round Off</span>
              <span>{fmtPrintMinor(computedInv.roundOff, { withSymbol: true })}</span>
            </div>
          )}
        </>
      )}
      <div className="inv-thermal-grand">
        <span>TOTAL</span>
        <span>{fmtPrintMinor(totalAmountPaise, { withSymbol: true })}</span>
      </div>
      {appliedAutoTdsPaise > 0 && autoTdsEval && (
        <>
          <div className="inv-thermal-kv">
            <span>Less TDS ({autoTdsEval.section.code})</span>
            <span>- {fmtPrintMinor(appliedAutoTdsPaise, { withSymbol: true })}</span>
          </div>
          <div className="inv-thermal-kv" style={{ fontWeight: 700 }}>
            <span>NET PAYABLE</span>
            <span>{fmtPrintMinor(Math.max(0, totalAmountPaise - appliedAutoTdsPaise), { withSymbol: true })}</span>
          </div>
        </>
      )}
      {isFxActive && (
        <div className="inv-thermal-kv" style={{ fontSize: '8.5px', color: '#475569' }}>
          <span>Base Total</span>
          <span>
            {formatMoney(totalAmountPaise, { symbol: company.currencySymbol, decimals: 2, showZero: true })}
          </span>
        </div>
      )}
      {upiQrUrl && (
        <div className="inv-thermal-center" style={{ marginTop: '6px' }}>
          <img
            src={upiQrUrl}
            alt="UPI QR"
            style={{ width: printFormat === 'thermal58' ? '92px' : '112px', height: printFormat === 'thermal58' ? '92px' : '112px', margin: '0 auto', display: 'block' }}
          />
          <div style={{ fontSize: '8.5px', fontWeight: 700, marginTop: '2px' }}>SCAN &amp; PAY VIA UPI</div>
          <div style={{ fontSize: '8px' }}>{compliancePrefs.upiId}</div>
        </div>
      )}
      <div className="inv-thermal-rule" />
      <div className="inv-thermal-center" style={{ fontSize: '9px' }}>
        {compliancePrefs.thermalFooterNote || 'Thank you! Visit again.'}
      </div>
    </div>
  );

  const printableBody = (
    <div ref={printSheetRef} className="bg-white text-slate-900">
      {demoWatermark && (
        <div
          style={{
            border: '1.5px dashed #b45309',
            background: '#fffbeb',
            color: '#92400e',
            textAlign: 'center',
            fontWeight: 700,
            fontSize: '10px',
            letterSpacing: '0.07em',
            padding: '4px 8px',
            marginBottom: '6px',
            textTransform: 'uppercase',
          }}
        >
          DEMO / EDUCATIONAL MODE — NOT VALID FOR TAX OR COMMERCIAL BILLING
        </div>
      )}
      {printFormat === 'simple'
        ? simplePrintableContent
        : printFormat === 'thermal58' || printFormat === 'thermal80'
        ? thermalPrintableContent
        : professionalPrintableContent}
    </div>
  );

  const revLedgerOptions = useMemo<AutocompleteOption[]>(() => {
    const targetGrp = isSalesSide ? 'grp_sales' : 'grp_purchase';
    const matching = dataset.ledgers.filter((l) => isGroupDescendant(l.underGroupId, targetGrp, dataset.groups));
    const list = matching.length > 0 ? matching : dataset.ledgers;
    return list.map((l) => ({
      value: l.id,
      label: l.name,
      sublabel: l.underGroupName,
      rightText: formatSignedBalance(l.id),
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataset.ledgers, dataset.groups, isSalesSide, ledgerBalanceMap]);

  const buildRowContextMenuItems = (): ContextMenuItem[] => {
    if (!rowMenu) return [];
    const { kind, rowIdx } = rowMenu;
    if (kind === 'inv') {
      const row = invLines[rowIdx];
      return [
        {
          id: 'insert',
          label: 'Insert Item Row Below',
          onSelect: () => insertInvRowAfter(rowIdx),
        },
        {
          id: 'edit_item',
          label: 'Edit Stock Item Master',
          disabled: !row?.stockItemId,
          onSelect: () => openEditStockItem(rowIdx),
        },
        {
          id: 'clear',
          label: 'Clear Row Values',
          onSelect: () =>
            setInvLines((prev) => prev.map((r, i) => (i === rowIdx ? makeBlankInvRow() : r))),
        },
        {
          id: 'delete',
          label: 'Delete Row',
          danger: true,
          disabled: invLines.length <= 1,
          dividerBefore: true,
          onSelect: () => {
            if (invLines.length > 1) {
              setInvLines((prev) => prev.filter((_, i) => i !== rowIdx));
              setActiveInvIdx((i) => Math.max(0, Math.min(i, invLines.length - 2)));
            }
          },
        },
      ];
    }

    if (kind === 'single') {
      const row = singleLines[rowIdx];
      return [
        {
          id: 'insert',
          label: 'Insert Ledger Row Below',
          onSelect: () => insertSingleRowAfter(rowIdx),
        },
        {
          id: 'edit_ldg',
          label: 'Edit Ledger Master',
          disabled: !row?.ledgerId,
          onSelect: () => {
            const l = dataset.ledgers.find((x) => x.id === row?.ledgerId);
            if (l) setQuickLedgerModal(l);
          },
        },
        {
          id: 'clear',
          label: 'Clear Row',
          onSelect: () =>
            setSingleLines((prev) =>
              prev.map((r, i) =>
                i === rowIdx
                  ? {
                      ledgerId: '',
                      drCr: r.drCr,
                      amount: '',
                      costCentreId: '',
                      billRefType: 'New Ref',
                      billRefName: '',
                      chequeNo: '',
                      tdsSectionId: '',
                      narration: '',
                    }
                  : r
              )
            ),
        },
        {
          id: 'delete',
          label: 'Delete Row',
          danger: true,
          disabled: singleLines.length <= 1,
          dividerBefore: true,
          onSelect: () => {
            if (singleLines.length > 1) {
              setSingleLines((prev) => prev.filter((_, i) => i !== rowIdx));
              setActiveSingleIdx((i) => Math.max(0, Math.min(i, singleLines.length - 2)));
            }
          },
        },
      ];
    }

    const row = entries[rowIdx];
    return [
      {
        id: 'insert',
        label: 'Insert Row Below',
        onSelect: () => insertDoubleRowAfter(rowIdx, false),
      },
      {
        id: 'autobal',
        label: 'Auto-Balance Difference',
        disabled: accTotals.diff === 0,
        onSelect: () => autoBalanceLine(rowIdx),
      },
      {
        id: 'edit_ldg',
        label: 'Edit Ledger Master',
        disabled: !row?.ledgerId,
        onSelect: () => {
          const l = dataset.ledgers.find((x) => x.id === row?.ledgerId);
          if (l) setQuickLedgerModal(l);
        },
      },
      {
        id: 'clear',
        label: 'Clear Row',
        onSelect: () =>
          setEntries((prev) =>
            prev.map((r, i) =>
              i === rowIdx
                ? {
                    ledgerId: '',
                    drCr: r.drCr,
                    amount: '',
                    costCentreId: '',
                    billRefType: 'On Account',
                    billRefName: '',
                    chequeNo: '',
                    tdsSectionId: '',
                    narration: '',
                  }
                : r
            )
          ),
      },
      {
        id: 'delete',
        label: 'Delete Row',
        danger: true,
        disabled: entries.length <= 2,
        dividerBefore: true,
        onSelect: () => {
          if (entries.length > 2) {
            setEntries((prev) => prev.filter((_, i) => i !== rowIdx));
            setActiveEntryIdx((i) => Math.max(0, Math.min(i, entries.length - 2)));
          }
        },
      },
    ];
  };

  const MAIN_VCH_TYPES: { kind: VoucherKind; key?: string }[] = [
    { kind: 'Contra', key: 'F4' },
    { kind: 'Payment', key: 'F5' },
    { kind: 'Receipt', key: 'F6' },
    { kind: 'Journal', key: 'F7' },
    { kind: 'Sales', key: 'F8' },
    { kind: 'Purchase', key: 'F9' },
    { kind: 'Debit Note' },
    { kind: 'Credit Note' },
    { kind: 'Stock Journal' },
  ];
  const mainKindSet = new Set(MAIN_VCH_TYPES.map((t) => t.kind));
  const OTHER_VCH_TYPES = VOUCHER_TYPES_META.filter((vt) => !mainKindSet.has(vt.kind));
  const isOtherVchActive = !mainKindSet.has(voucherType);
  void isOtherVchActive;
  const canPrev = navVouchers.length > 0 && (navIndex === -1 ? true : navIndex > 0);
  const canNext = navVouchers.length > 0 && navIndex >= 0;

  return (
    <div
      ref={voucherRootRef}
      className="sa-screen-wrap h-full flex overflow-hidden bg-[var(--sa-surface)] text-[var(--sa-text)]"
    >
      {/* Left/Main Full-Canvas Voucher Sheet Column */}
      <div className="flex-1 min-w-0 h-full flex flex-col overflow-hidden bg-[var(--sa-surface)]">
      {/* Slim Calm Top Bar — Original Smart Accounting Navy */}
      <div className="bg-[var(--sa-navy)] text-white px-4 h-10 flex items-center justify-between gap-3 shrink-0 no-print border-b border-black/25">
        <div className="flex items-center gap-3 min-w-0">
          <BrandMark size={24} />
          <select
            aria-label="Voucher Type"
            value={voucherType}
            onChange={(e) => onChangeType(e.target.value as VoucherKind)}
            className="h-7 rounded-[2px] border border-[#2dd4bf]/50 bg-[var(--sa-accent)] hover:bg-[var(--sa-accent-hover)] text-white px-2.5 pr-6 text-[13px] font-bold cursor-pointer outline-none focus:ring-1 focus:ring-[#5eead4] shrink-0"
          >
            <optgroup label="Core Vouchers" className="bg-[var(--sa-surface)] text-[var(--sa-text)] font-normal">
              {MAIN_VCH_TYPES.map((item) => (
                <option key={item.kind} value={item.kind} className="bg-[var(--sa-surface)] text-[var(--sa-text)]">
                  {item.kind}{item.key ? ` (${item.key})` : ''}
                </option>
              ))}
            </optgroup>
            <optgroup label="Other Vouchers" className="bg-[var(--sa-surface)] text-[var(--sa-text)] font-normal">
              {OTHER_VCH_TYPES.map((vt) => (
                <option key={vt.kind} value={vt.kind} className="bg-[var(--sa-surface)] text-[var(--sa-text)]">
                  {vt.kind}
                </option>
              ))}
            </optgroup>
          </select>

          <span className="hidden sm:inline text-white/25" aria-hidden="true">|</span>
          <div className="hidden sm:flex items-center gap-2 min-w-0">
            <span className="text-[13px] font-semibold text-white/95 truncate max-w-[260px]" title={company.name}>
              {company.name}
            </span>
            {editingVoucher && (
              <span className="text-[11px] font-mono text-[#fcd34d] shrink-0">Editing</span>
            )}
            {isOptional && (
              <span className="text-[11px] font-mono text-white/70 shrink-0">Draft</span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Quiet Prev / Next Record Stepper */}
          <div className="inline-flex items-center rounded-[2px] border border-white/20 bg-white/5 overflow-hidden">
            <button
              type="button"
              disabled={!canPrev}
              onClick={() =>
                handleOpenNavVoucher(navIndex === -1 ? navVouchers[navVouchers.length - 1] : navVouchers[navIndex - 1])
              }
              title="Previous / Last Saved Voucher (PageUp)"
              aria-label="Previous Voucher"
              className="h-7 w-7 inline-flex items-center justify-center text-white/85 hover:bg-white/15 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <span className="px-2 font-mono text-[11.5px] text-white/85 tabular-nums whitespace-nowrap border-x border-white/15">
              {editingVoucher && navIndex >= 0
                ? `${navIndex + 1} / ${navVouchers.length}`
                : navVouchers.length > 0
                  ? `New (${navVouchers.length})`
                  : 'New'}
            </span>
            <button
              type="button"
              disabled={!canNext}
              onClick={() => {
                if (navIndex < navVouchers.length - 1) {
                  handleOpenNavVoucher(navVouchers[navIndex + 1]);
                } else {
                  onChangeType(voucherType);
                  resetFormForNewDocument();
                }
              }}
              title="Next Voucher / New (PageDown)"
              aria-label="Next Voucher"
              className="h-7 w-7 inline-flex items-center justify-center text-white/85 hover:bg-white/15 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Consolidated Menu (All secondary actions tucked cleanly away) */}
          <div className="relative" ref={moreMenuRef}>
            <button
              type="button"
              onClick={() => setShowMoreMenu((v) => !v)}
              className="h-7 px-2.5 rounded-[2px] border border-white/20 bg-white/10 hover:bg-white/20 text-[12.5px] font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              title="More actions & settings"
              aria-label="More actions"
            >
              <MoreHorizontal className="w-4 h-4" />
              <span className="hidden md:inline">Menu</span>
            </button>
            {showMoreMenu && (
              <div className="absolute right-0 top-full mt-1.5 w-64 bg-[var(--sa-surface)] text-[var(--sa-text)] border border-[var(--sa-border-strong)] rounded-[2px] shadow-xl py-1 z-50">
                <div className="px-3 py-1 text-[10.5px] font-bold uppercase tracking-wider text-[var(--sa-muted)]">
                  Navigate
                </div>
                <button
                  type="button"
                  disabled={navVouchers.length === 0 || navIndex === 0}
                  onClick={() => {
                    setShowMoreMenu(false);
                    handleOpenNavVoucher(navVouchers[0]);
                  }}
                  className="w-full px-3 py-1.5 text-left text-[13px] hover:bg-[var(--sa-select-bg)] flex items-center gap-2 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <ChevronFirst className="w-3.5 h-3.5 text-[var(--sa-muted)]" />
                  <span>First {voucherType}</span>
                </button>
                <button
                  type="button"
                  disabled={navVouchers.length === 0 || navIndex === navVouchers.length - 1}
                  onClick={() => {
                    setShowMoreMenu(false);
                    handleOpenNavVoucher(navVouchers[navVouchers.length - 1]);
                  }}
                  className="w-full px-3 py-1.5 text-left text-[13px] hover:bg-[var(--sa-select-bg)] flex items-center gap-2 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <ChevronLast className="w-3.5 h-3.5 text-[var(--sa-muted)]" />
                  <span>Last {voucherType}</span>
                </button>

                <div className="my-1 border-t border-[var(--sa-border)]" />
                <div className="px-3 py-1 text-[10.5px] font-bold uppercase tracking-wider text-[var(--sa-muted)]">
                  Voucher
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setShowMoreMenu(false);
                    if (isDirty) setConfirmDiscard(true);
                    else {
                      onChangeType(voucherType);
                      resetFormForNewDocument();
                    }
                  }}
                  className="w-full px-3 py-1.5 text-left text-[13px] hover:bg-[var(--sa-select-bg)] flex items-center justify-between cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <FilePlus2 className="w-3.5 h-3.5 text-[var(--sa-accent-text)]" />
                    New Voucher
                  </span>
                  <span className="font-mono text-[11px] text-[var(--sa-muted)]">Ctrl+N</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowMoreMenu(false);
                    if (!editingVoucher && navVouchers.length > 0) {
                      handleOpenNavVoucher(navVouchers[navVouchers.length - 1]);
                    } else {
                      const firstField = voucherRootRef.current?.querySelector<HTMLElement>(
                        'input:not([type="hidden"]):not(:disabled):not([readonly]), button[data-enter-nav="true"]:not(:disabled)'
                      );
                      firstField?.focus();
                    }
                  }}
                  className="w-full px-3 py-1.5 text-left text-[13px] hover:bg-[var(--sa-select-bg)] flex items-center justify-between cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <Pencil className="w-3.5 h-3.5 text-[var(--sa-muted)]" />
                    Edit Voucher
                  </span>
                  <span className="font-mono text-[11px] text-[var(--sa-muted)]">Ctrl+E</span>
                </button>
                {editingVoucher && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setShowMoreMenu(false);
                        void handleSave(true, false);
                      }}
                      className="w-full px-3 py-1.5 text-left text-[13px] hover:bg-[var(--sa-select-bg)] flex items-center justify-between cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        <Copy className="w-3.5 h-3.5 text-[var(--sa-muted)]" />
                        Duplicate Voucher
                      </span>
                      <span className="font-mono text-[11px] opacity-75">Ctrl+D</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowMoreMenu(false);
                        setConfirmDelete(true);
                      }}
                      className="w-full px-3 py-1.5 text-left text-[13px] text-[var(--sa-danger)] hover:bg-red-50 dark:hover:bg-red-950/30 flex items-center justify-between cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete Voucher
                      </span>
                      <span className="font-mono text-[11px] opacity-75">Alt+D</span>
                    </button>
                  </>
                )}

                <div className="my-1 border-t border-[var(--sa-border)]" />
                <div className="px-3 py-1 text-[10.5px] font-bold uppercase tracking-wider text-[var(--sa-muted)]">
                  Entry Mode &amp; Columns
                </div>
                {isFinancialInvoiceVch ? (
                  <>
                    {(['inventory', 'accounting_invoice', 'as_voucher'] as const).map((m) => {
                      const active =
                        (m === 'inventory' && mode === 'inventory') ||
                        (m === 'accounting_invoice' && isAccountingInvoiceActive) ||
                        (m === 'as_voucher' && isAsVoucherActive);
                      const label =
                        m === 'inventory'
                          ? 'Item Invoice'
                          : m === 'accounting_invoice'
                            ? 'Accounting Inv'
                            : 'As Voucher';
                      return (
                        <button
                          key={m}
                          type="button"
                          onClick={() => {
                            switchInvoiceMode(m);
                            setShowMoreMenu(false);
                          }}
                          className="w-full px-3 py-1.5 text-left text-[13px] hover:bg-[var(--sa-select-bg)] flex items-center justify-between cursor-pointer"
                        >
                          <span className={active ? 'font-bold text-[var(--sa-accent-text)]' : ''}>
                            {active ? `● ${label}` : label}
                          </span>
                          <span className="font-mono text-[11px] text-[var(--sa-muted)]">Ctrl+H</span>
                        </button>
                      );
                    })}
                  </>
                ) : INVOICE_CAPABLE.has(voucherType) ? (
                  <button
                    type="button"
                    onClick={() => {
                      switchInvoiceMode(mode === 'inventory' ? 'as_voucher' : 'inventory');
                      setShowMoreMenu(false);
                    }}
                    className="w-full px-3 py-1.5 text-left text-[13px] hover:bg-[var(--sa-select-bg)] flex items-center justify-between cursor-pointer"
                  >
                    <span>Switch to {mode === 'inventory' ? 'As Voucher' : 'Item Invoice'}</span>
                    <span className="font-mono text-[11px] text-[var(--sa-muted)]">Ctrl+H</span>
                  </button>
                ) : null}
                {mode === 'accounting' && SINGLE_ENTRY_VCH.has(voucherType) && (
                  <button
                    type="button"
                    onClick={() => {
                      switchEntryMode(entryMode === 'single' ? 'double' : 'single');
                      setShowMoreMenu(false);
                    }}
                    className="w-full px-3 py-1.5 text-left text-[13px] hover:bg-[var(--sa-select-bg)] flex items-center justify-between cursor-pointer"
                  >
                    <span>Switch to {entryMode === 'single' ? 'Double Entry' : 'Single Entry'}</span>
                    <span className="font-mono text-[11px] text-[var(--sa-muted)]">Ctrl+H</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setShowExtraCols((v) => !v);
                    setShowMoreMenu(false);
                  }}
                  className="w-full px-3 py-1.5 text-left text-[13px] hover:bg-[var(--sa-select-bg)] flex items-center justify-between cursor-pointer"
                >
                  <span>
                    {showExtraCols ? 'Hide extra columns' : 'Show extra columns'}
                  </span>
                  <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--sa-muted)]" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowMoreMenu(false);
                    if (mode === 'inventory') setLedgerPicker({ target: 'party' });
                    else if (isFlatParticularsTable) {
                      setLedgerPicker(
                        activeSection === 'party'
                          ? { target: isSingleEntryActive ? 'singleHeader' : 'party' }
                          : { target: 'singleRow', rowIdx: activeSingleIdx }
                      );
                    } else {
                      setLedgerPicker({ target: 'doubleRow', rowIdx: activeEntryIdx });
                    }
                  }}
                  className="w-full px-3 py-1.5 text-left text-[13px] hover:bg-[var(--sa-select-bg)] flex items-center justify-between cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <Search className="w-3.5 h-3.5 text-[var(--sa-accent-text)]" />
                    Ledger Lookup
                  </span>
                  <span className="font-mono text-[11px] text-[var(--sa-muted)]">F3</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsOptional((v) => !v);
                    setShowMoreMenu(false);
                  }}
                  className="w-full px-3 py-1.5 text-left text-[13px] hover:bg-[var(--sa-select-bg)] flex items-center justify-between cursor-pointer"
                >
                  <span>{isOptional ? 'Mark as posted' : 'Save as optional draft'}</span>
                  <Bookmark className="w-3.5 h-3.5 text-[var(--sa-muted)]" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowMoreDetails(true);
                    setShowMoreMenu(false);
                  }}
                  className="w-full px-3 py-1.5 text-left text-[13px] hover:bg-[var(--sa-select-bg)] flex items-center justify-between cursor-pointer"
                >
                  <span>Additional details…</span>
                  <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--sa-muted)]" />
                </button>
                <div className="my-1 border-t border-[var(--sa-border)]" />
                <button
                  type="button"
                  onClick={() => {
                    setShowMoreMenu(false);
                    setShowPrintModal(true);
                  }}
                  className="w-full px-3 py-1.5 text-left text-[13px] hover:bg-[var(--sa-select-bg)] flex items-center justify-between cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <Printer className="w-3.5 h-3.5 text-[var(--sa-muted)]" />
                    Print Preview
                  </span>
                  <span className="font-mono text-[11px] text-[var(--sa-muted)]">Ctrl+P</span>
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={handleRequestCancel}
            title="Close Voucher Entry (Esc)"
            aria-label="Close Voucher Entry"
            className="h-7 w-7 rounded-[2px] border border-white/20 bg-white/10 hover:bg-white/20 text-white inline-flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Full-Screen Edge-to-Edge Voucher Sheet */}
      <div className="sa-vch-sheet flex-1 overflow-y-auto no-print flex flex-col bg-[var(--sa-surface)]">
        <div className="w-full min-h-full flex-1 flex flex-col bg-[var(--sa-surface)]">
          {/* Inline Notices */}
          {(error ||
            savedNotice ||
            (liveCreditLimitCheck && (liveCreditLimitCheck.exceeded || liveCreditLimitCheck.nearLimit)) ||
            (mode === 'inventory' && computedInv.warnings.length > 0)) && (
            <div className="px-6 pt-4 space-y-2 shrink-0">
              {liveCreditLimitCheck && (liveCreditLimitCheck.exceeded || liveCreditLimitCheck.nearLimit) && (
                <div
                  className={`rounded-[4px] border px-3 py-2 text-[12.5px] font-medium flex items-center gap-2 ${
                    liveCreditLimitCheck.exceeded
                      ? 'border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300'
                      : 'border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
                  }`}
                >
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>
                    {liveCreditLimitCheck.exceeded
                      ? `Credit Limit EXCEEDED for ${selectedParty?.name}: `
                      : `Credit Limit Alert (${liveCreditLimitCheck.utilizationPct}% used) for ${selectedParty?.name}: `}
                    Projected{' '}
                    <strong>
                      {formatMoney(liveCreditLimitCheck.projectedExposurePaise, {
                        symbol: company.currencySymbol,
                        showZero: true,
                      })}
                    </strong>{' '}
                    / Limit{' '}
                    <strong>
                      {formatMoney(liveCreditLimitCheck.limitPaise, {
                        symbol: company.currencySymbol,
                        showZero: true,
                      })}
                    </strong>
                    {liveCreditLimitCheck.exceeded && cashflowSettings.creditLimitMode === 'block'
                      ? ' (Save blocked by strict credit policy)'
                      : ''}
                  </span>
                </div>
              )}
              {error && (
                <div className="rounded-[4px] border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-[13px] font-medium text-red-700 dark:text-red-300 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}
              {savedNotice && (
                <div className="rounded-[4px] border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 px-3 py-2 text-[13px] font-medium text-emerald-700 dark:text-emerald-300 flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    {savedNotice}
                  </span>
                  <button type="button" onClick={() => setSavedNotice('')} className="underline font-semibold cursor-pointer">
                    Dismiss
                  </button>
                </div>
              )}
              {mode === 'inventory' && computedInv.warnings.length > 0 && (
                <div className="rounded-[4px] border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-[12.5px] text-amber-800 dark:text-amber-300">
                  {computedInv.warnings.join(' · ')}
                </div>
              )}
            </div>
          )}

          {/* Classic Steel-Blue Ledger Header — Structured Financial Hierarchy */}
          <section className="px-6 py-3 bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] shrink-0">
            {/* Row 1: Voucher Type Pill + No. + Ref on Left | Active Date + Weekday on Right */}
            <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 pb-2">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                <div className="inline-flex items-center gap-2">
                  <span
                    className={`px-2.5 py-0.5 rounded-[2px] text-white font-display text-[12.5px] font-bold tracking-wide ${
                      voucherType === 'Payment' || voucherType === 'Contra'
                        ? 'bg-[#1e40af]'
                        : voucherType === 'Receipt'
                          ? 'bg-[#047857]'
                          : voucherType === 'Sales' || voucherType === 'Credit Note'
                            ? 'bg-[#0f766e]'
                            : voucherType === 'Purchase' || voucherType === 'Debit Note'
                              ? 'bg-[#b45309]'
                              : voucherType === 'Journal'
                                ? 'bg-[#4338ca]'
                                : 'bg-[var(--sa-accent)]'
                    }`}
                  >
                    {voucherType}
                  </span>
                  <label className="text-[12.5px] font-semibold text-[var(--sa-muted)]" htmlFor="vch-no-input">
                    No.
                  </label>
                  <input
                    id="vch-no-input"
                    aria-label="Voucher Number"
                    className="w-28 bg-transparent rounded-[3px] border border-transparent hover:border-[var(--sa-border)] px-2 py-0.5 text-[13.5px] font-mono font-bold text-[var(--sa-text)] outline-none"
                    value={voucherNo}
                    placeholder={preview.isManual ? 'Manual #' : preview.nextNo}
                    onChange={(e) => setVoucherNo(e.target.value)}
                  />
                </div>

                <div className="inline-flex items-center gap-2">
                  <label className="text-[12.5px] font-semibold text-[var(--sa-muted)] whitespace-nowrap" htmlFor="vch-ref-input">
                    {isSingleEntryActive
                      ? 'Ref / Chq No. :'
                      : isPurchaseSide
                        ? 'Supplier Bill No. :'
                        : 'Ref No. :'}
                  </label>
                  {isSingleEntryActive ? (
                    <div className="inline-flex flex-wrap items-center gap-2">
                      <input
                        id="vch-ref-input"
                        className="w-36 bg-transparent rounded-[3px] border border-transparent hover:border-[var(--sa-border)] px-2 py-0.5 text-[13px] font-mono text-[var(--sa-text)] outline-none"
                        placeholder={singleNextCheque ? singleNextCheque.chequeNo : 'Optional'}
                        value={singleAccountRef}
                        onChange={(e) => setSingleAccountRef(e.target.value)}
                      />
                      {singleBankLedger && (voucherType === 'Payment' || voucherType === 'Contra') && (
                        <>
                          {singleNextCheque && singleAccountRef.trim() !== singleNextCheque.chequeNo && (
                            <button
                              type="button"
                              onClick={() => {
                                lastAutoSingleChequeRef.current = {
                                  ledgerId: singleBankLedger.id,
                                  chequeNo: singleNextCheque.chequeNo,
                                };
                                setSingleAccountRef(singleNextCheque.chequeNo);
                              }}
                              className="px-1.5 py-0.5 text-[11px] font-mono font-semibold rounded-[2px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface-alt)] text-[var(--sa-navy)] dark:text-[var(--sa-primary)] hover:opacity-85 cursor-pointer"
                              title={`Pick next available cheque from ${singleNextCheque.bookName}`}
                            >
                              Auto: {singleNextCheque.chequeNo}
                            </button>
                          )}
                          {singleChequeLeafStatus &&
                          (singleChequeLeafStatus.status === 'issued' ||
                            singleChequeLeafStatus.status === 'cancelled') ? (
                            <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                              Chq #{singleChequeLeafStatus.chequeNo} already{' '}
                              {singleChequeLeafStatus.status === 'issued'
                                ? `issued (${singleChequeLeafStatus.partyName || 'Voucher'})`
                                : 'cancelled'}
                            </span>
                          ) : singleNextCheque ? (
                            <span className="text-[11px] text-[var(--sa-muted)] font-mono">
                              {singleNextCheque.bookName} · {singleNextCheque.remainingInBooks} left
                            </span>
                          ) : null}
                        </>
                      )}
                    </div>
                  ) : (
                    <input
                      id="vch-ref-input"
                      className="w-36 bg-transparent rounded-[3px] border border-transparent hover:border-[var(--sa-border)] px-2 py-0.5 text-[13px] font-mono text-[var(--sa-text)] outline-none"
                      placeholder="Optional"
                      value={referenceNo}
                      onChange={(e) => setReferenceNo(e.target.value)}
                    />
                  )}
                </div>
              </div>

              {/* Active Date Right-Aligned with Weekday */}
              <div className="relative text-right">
                <button
                  type="button"
                  disabled={restrictDateChange}
                  onClick={() => {
                    if (restrictDateChange) return;
                    const el = dateInputRef.current;
                    if (!el) return;
                    el.focus();
                    try {
                      (el as HTMLInputElement & { showPicker?: () => void }).showPicker?.();
                    } catch {
                      // fallback
                    }
                  }}
                  title={
                    restrictDateChange
                      ? 'Date change is locked for this license'
                      : educationalDateOnly
                        ? 'Change Date (Demo allows 1st, 2nd, or 31st only · F2)'
                        : 'Change Date (F2)'
                  }
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[2px] hover:bg-[var(--sa-surface-alt)] font-mono text-[13.5px] font-bold text-[var(--sa-text)] ${
                    restrictDateChange ? 'opacity-75 cursor-not-allowed' : 'cursor-pointer'
                  }`}
                >
                  <Calendar className="w-3.5 h-3.5 text-[var(--sa-accent-text)] shrink-0" />
                  <span>{voucherDateDisplay.short || date}</span>
                </button>
                {voucherDateDisplay.weekday && (
                  <div className="text-[11px] text-[var(--sa-muted)] pr-2 leading-tight">
                    {voucherDateDisplay.weekday}
                    {restrictDateChange
                      ? ' · Fixed'
                      : educationalDateOnly
                        ? ' · Demo (1/2/31) · F2'
                        : ' · F2'}
                  </div>
                )}
                <input
                  ref={dateInputRef}
                  type="date"
                  aria-label="Voucher Date"
                  disabled={restrictDateChange}
                  readOnly={restrictDateChange}
                  value={date}
                  onChange={(e) => {
                    if (restrictDateChange) return;
                    const next = e.target.value;
                    if (educationalDateOnly && next && !isEducationalDateAllowed(next)) {
                      setError(
                        'Demo / Educational Mode allows dates only on 1st, 2nd, or 31st of a month (3rd–30th locked).'
                      );
                      return;
                    }
                    if (error.includes('Demo / Educational Mode')) setError('');
                    setDate(next);
                  }}
                  className="absolute right-0 top-6 w-1 h-1 opacity-0 pointer-events-none"
                  tabIndex={-1}
                />
              </div>
            </div>

            {/* Live Multi-Currency Billing Strip (Sales / Purchase / Payment / Receipt / Journal / Contra / Notes / Orders) */}
            {fxEligibleVch && (
              <div className="mt-2 pt-2 border-t border-[var(--sa-border)]/70 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12px]">
                <label className="inline-flex items-center gap-1.5 text-[var(--sa-muted)] font-semibold" htmlFor="vch-fx-currency">
                  Currency :
                  <select
                    id="vch-fx-currency"
                    value={fxCode}
                    onChange={(e) => handleSelectFxCurrency(e.target.value)}
                    className="h-6 px-1.5 rounded-[2px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] font-mono font-semibold text-[var(--sa-text)] cursor-pointer outline-none"
                  >
                    <option value="">Base ({company.currencySymbol})</option>
                    {fxCurrencyOptions.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.code} ({c.symbol})
                      </option>
                    ))}
                  </select>
                </label>

                {fxCode && (
                  <>
                    <label className="inline-flex items-center gap-1.5 text-[var(--sa-muted)] font-semibold">
                      <span className="font-mono text-[var(--sa-text)]">1 {fxCode} =</span>
                      <input
                        type="number"
                        step="0.01"
                        min="0.0001"
                        aria-label="Exchange Rate"
                        value={fxRateInput}
                        onChange={(e) => handleFxRateChange(e.target.value)}
                        className="w-20 h-6 px-1.5 rounded-[2px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] font-mono font-bold text-right text-[var(--sa-text)] outline-none"
                      />
                      <span className="font-mono text-[var(--sa-text)]">{company.currencySymbol}</span>
                    </label>

                    <button
                      type="button"
                      disabled={fxFetching}
                      onClick={() => void handleFetchLiveRate()}
                      className="h-6 px-2 rounded-[2px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface-alt)] hover:bg-[var(--sa-surface-hover)] text-[11.5px] font-semibold text-[var(--sa-navy)] dark:text-[var(--sa-accent-text)] inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                      title="Fetch real-time market exchange rate"
                    >
                      <RefreshCw className={`w-3 h-3 ${fxFetching ? 'animate-spin' : ''}`} />
                      <span>{fxFetching ? 'Fetching…' : 'Live Rate'}</span>
                    </button>

                    <div className="inline-flex items-center gap-1.5">
                      <label className="inline-flex items-center gap-1 text-[var(--sa-muted)] font-semibold">
                        <span className="font-mono">{fxCode}</span>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          placeholder="Amount"
                          aria-label="Foreign Amount"
                          value={fxAmountInput}
                          onChange={(e) => setFxAmountInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && mode === 'accounting') {
                              e.preventDefault();
                              applyForeignAmountToVoucher();
                            }
                          }}
                          className="w-24 h-6 px-1.5 rounded-[2px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] font-mono font-bold text-right text-[var(--sa-text)] outline-none"
                        />
                      </label>
                      {Number(fxAmountInput) > 0 && fxRateNum > 0 && (
                        <span className="font-mono text-[11.5px] font-semibold text-[var(--sa-accent-text)]">
                          = {formatMoney(Math.round(Number(fxAmountInput) * fxRateNum * 100), { symbol: company.currencySymbol, showZero: true })}
                        </span>
                      )}
                      {mode === 'accounting' && Number(fxAmountInput) > 0 && fxRateNum > 0 && (
                        <button
                          type="button"
                          onClick={applyForeignAmountToVoucher}
                          className="h-6 px-2 rounded-[2px] bg-[var(--sa-accent)] text-white text-[11.5px] font-semibold cursor-pointer hover:opacity-90"
                        >
                          Apply
                        </button>
                      )}
                    </div>

                    {fxStatusMsg ? (
                      <span className="text-[11px] font-mono text-[var(--sa-accent-text)]">{fxStatusMsg}</span>
                    ) : (
                      (voucherType === 'Sales' ||
                        voucherType === 'Purchase' ||
                        voucherType === 'Credit Note' ||
                        voucherType === 'Debit Note') && (
                        <span className="text-[11px] text-[var(--sa-muted)]">
                          Auto-logs to Forex Tracker
                        </span>
                      )
                    )}
                  </>
                )}
              </div>
            )}

            {/* Zero-Value Transaction Toggle (Free Sample / Warranty Replacement) */}
            <div className="mt-2 pt-2 border-t border-[var(--sa-border)]/70 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12px]">
              <label className="inline-flex items-center gap-1.5 font-semibold text-[var(--sa-text)] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={isZeroValue}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setIsZeroValue(next);
                    if (next) {
                      setAdditionalCharges('0');
                      setInvLines((prev) =>
                        prev.map((r) => ({ ...r, rate: '0', discount: '0', gstRate: '0', cessRate: '0' }))
                      );
                    }
                  }}
                  className="accent-[var(--sa-navy)]"
                />
                <span>Zero-Value Voucher (Free Sample / Replacement)</span>
              </label>
              {isZeroValue && (
                <>
                  <select
                    aria-label="Zero-Value Reason"
                    value={zeroValueReason}
                    onChange={(e) => setZeroValueReason(e.target.value)}
                    className="h-6 px-1.5 rounded-[2px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] text-[12px] font-medium text-[var(--sa-text)] cursor-pointer outline-none"
                  >
                    {ZERO_VALUE_REASONS.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                  <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400">
                    Stock qty updates; financial &amp; tax posting = 0
                  </span>
                </>
              )}
            </div>

            {/* Auto TDS Threshold Deduction Strip (Purchase Inventory & Accounting Invoice) */}
            {isPurchaseAutoTdsActive && dataset.tdsSections.length > 0 && (
              <div className="mt-2 pt-2 border-t border-[var(--sa-border)]/70 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12px]">
                <label className="inline-flex items-center gap-1.5 font-semibold text-[var(--sa-text)] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={autoTdsEnabled}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setAutoTdsEnabled(next);
                      if (next && !autoTdsSectionId) {
                        const fallback =
                          (selectedParty?.tdsApplicable && selectedParty.tdsSectionId) ||
                          suggestedExpenseTdsSectionId ||
                          dataset.tdsSections.find((t) => t.nature === 'TDS')?.id ||
                          dataset.tdsSections[0]?.id ||
                          '';
                        setAutoTdsSectionId(fallback);
                      }
                    }}
                    className="accent-[var(--sa-navy)]"
                  />
                  <span>Auto TDS</span>
                </label>

                {autoTdsEnabled && (
                  <>
                    <select
                      aria-label="TDS Section"
                      value={effectiveAutoTdsSectionId}
                      onChange={(e) => {
                        setAutoTdsSectionId(e.target.value);
                        setAutoTdsRateOverride('');
                      }}
                      className="h-6 px-1.5 rounded-[2px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] text-[12px] font-mono font-semibold text-[var(--sa-text)] cursor-pointer outline-none"
                    >
                      <option value="">Select section…</option>
                      {dataset.tdsSections
                        .filter((t) => t.nature === 'TDS')
                        .map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.code} — {t.name} ({t.ratePercent}%)
                          </option>
                        ))}
                    </select>

                    <label className="inline-flex items-center gap-1 text-[var(--sa-muted)]">
                      <span>Rate %</span>
                      <input
                        type="number"
                        step="0.1"
                        min="0"
                        max="30"
                        placeholder={autoTdsEval ? String(autoTdsEval.effectiveRate) : 'auto'}
                        value={autoTdsRateOverride}
                        onChange={(e) => setAutoTdsRateOverride(e.target.value)}
                        className="w-14 h-6 px-1.5 rounded-[2px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] font-mono text-right text-[var(--sa-text)] outline-none"
                      />
                    </label>

                    {autoTdsEval && (
                      <>
                        <span className="font-mono text-[11.5px] text-[var(--sa-muted)]">
                          YTD {formatMoney(autoTdsEval.priorBasePaise, { symbol: company.currencySymbol, decimals: 0, showZero: true })} + Bill {formatMoney(autoTdsEval.billBasePaise, { symbol: company.currencySymbol, decimals: 0, showZero: true })} = {formatMoney(autoTdsEval.projectedBasePaise, { symbol: company.currencySymbol, decimals: 0, showZero: true })}
                          {' '}/ Limit {formatMoney(autoTdsEval.aggregateThresholdPaise, { symbol: company.currencySymbol, decimals: 0, showZero: true })}
                        </span>

                        {autoTdsEval.noPanApplied && (
                          <span className="text-[11px] font-semibold text-[var(--sa-danger)]">
                            No PAN (Sec 206AA: 20%)
                          </span>
                        )}

                        {autoTdsEval.tdsAmountPaise > 0 ? (
                          <span className="font-mono font-bold text-[11.5px] text-[var(--sa-warning)]">
                            TDS u/s {autoTdsEval.section.code}: −{formatMoney(autoTdsEval.tdsAmountPaise, { symbol: company.currencySymbol, showZero: true })} ({autoTdsEval.effectiveRate}%)
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-2 text-[11.5px] text-[var(--sa-muted)]">
                            <span>{autoTdsEval.thresholdReason}</span>
                            {autoTdsEval.billBasePaise > 0 && !autoTdsEval.thresholdCrossed && (
                              <button
                                type="button"
                                onClick={() => setAutoTdsForceDeduct(true)}
                                className="underline font-semibold text-[var(--sa-navy)] dark:text-[var(--sa-accent-text)] cursor-pointer"
                              >
                                Deduct anyway
                              </button>
                            )}
                          </span>
                        )}
                      </>
                    )}
                  </>
                )}
              </div>
            )}

            {/* Row 2: Flat Inline Ledger Stack Left | Compact Config Controls Right */}
            {(mode === 'inventory' || isFlatParticularsTable) && (
            <div className="pt-2.5 flex flex-col lg:flex-row lg:items-start justify-between gap-x-8 gap-y-2">
              <div className="flex-1 min-w-0 max-w-2xl space-y-1.5">
                {/* Party / Cash-Bank Account Line */}
                <div
                  className="grid grid-cols-[140px_1fr] items-baseline gap-2"
                  onFocus={() => setActiveSection('party')}
                >
                  <label className="text-[13px] font-semibold text-[var(--sa-text-secondary)]">
                    {isSingleEntryActive
                      ? voucherType === 'Payment'
                        ? 'Paid from :'
                        : voucherType === 'Receipt'
                          ? 'Received in :'
                          : 'Account :'
                      : isInternalStockVch
                        ? 'Party (opt.) :'
                        : 'Party A/c name :'}
                  </label>
                  <div className="min-w-0">
                    {isSingleEntryActive ? (
                      <AutocompleteSelect
                        compact
                        value={singleAccountId}
                        onChange={setSingleAccountId}
                        options={singleAccountOptions}
                        placeholder="Type or select cash / bank account…"
                        createLabel="Create Ledger (Alt+C)"
                        onCreateNew={() => openQuickLedgerModal({}, { kind: 'singleHeader' })}
                        browseLabel="Browse All (Alt+L)"
                        onBrowseAll={() => setLedgerPicker({ target: 'singleHeader' })}
                        showSelectedRight={false}
                        buttonClassName="!min-h-[28px] !rounded-[3px] !border !border-transparent hover:!border-[var(--sa-border)] !bg-transparent font-bold text-[13.5px] px-2"
                        dataAttrs={{ 'data-vch-party': 'true' }}
                        onKeyDownAfterSelect={() => {
                          const el = voucherRootRef.current?.querySelector<HTMLElement>('[data-vch-party="true"]');
                          if (!focusNextFieldFrom(el || null, voucherRootRef.current)) {
                            scheduleVoucherFocus('[data-se-ledger="0"]');
                          }
                        }}
                      />
                    ) : (
                      <AutocompleteSelect
                        compact
                        value={partyLedgerId}
                        onChange={handlePartyChange}
                        options={allLedgerOptions}
                        placeholder="Type or select party / customer / supplier…"
                        createLabel="Create Ledger (Alt+C)"
                        onCreateNew={() => openQuickLedgerModal({}, { kind: 'party' })}
                        browseLabel="Browse All (Alt+L)"
                        onBrowseAll={() => setLedgerPicker({ target: 'party' })}
                        showSelectedRight={false}
                        buttonClassName="!min-h-[28px] !rounded-[3px] !border !border-transparent hover:!border-[var(--sa-border)] !bg-transparent font-bold text-[13.5px] px-2"
                        dataAttrs={{ 'data-vch-party': 'true' }}
                        onKeyDownAfterSelect={() => {
                          const el = voucherRootRef.current?.querySelector<HTMLElement>('[data-vch-party="true"]');
                          if (!focusNextFieldFrom(el || null, voucherRootRef.current)) {
                            scheduleVoucherFocus(
                              mode === 'inventory'
                                ? '[data-inv-item="0"]'
                                : isAccountingInvoiceActive
                                  ? '[data-se-ledger="0"]'
                                  : '[data-de-ledger="0"]'
                            );
                          }
                        }}
                      />
                    )}
                    {(isSingleEntryActive ? singleAccountId : partyLedgerId || selectedParty?.gstin) && (
                      <div className="px-1.5 pt-0.5 flex flex-wrap items-center gap-x-3 text-[11.5px] italic text-[var(--sa-muted)]">
                        {(isSingleEntryActive ? singleAccountId : partyLedgerId) && (
                          <span className="font-mono not-italic tabular-nums">
                            <span className="italic">Current balance:</span>{' '}
                            <span className="font-semibold text-[var(--sa-accent-text)]">
                              {formatSignedBalance(isSingleEntryActive ? singleAccountId : partyLedgerId)}
                            </span>
                          </span>
                        )}
                        {!isSingleEntryActive && selectedParty?.gstin && (
                          <span className="font-mono not-italic">GSTIN: {selectedParty.gstin}</span>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Sales / Purchase Ledger Line (Inventory / Invoice mode) */}
                {mode === 'inventory' && INVOICE_CAPABLE.has(voucherType) && !NON_ACCOUNTING_VCH.has(voucherType) && (
                  <div className="grid grid-cols-[140px_1fr] items-baseline gap-2">
                    <label className="text-[13px] font-semibold text-[var(--sa-text-secondary)]">
                      {isSalesSide ? 'Sales ledger :' : 'Purchase ledger :'}
                    </label>
                    <div className="min-w-0">
                      <AutocompleteSelect
                        compact
                        value={activeInvRevLedgerId}
                        onChange={setInvRevLedgerId}
                        options={revLedgerOptions}
                        placeholder="Select ledger…"
                        createLabel="Create Ledger (Alt+C)"
                        onCreateNew={() => openQuickLedgerModal({})}
                        showSelectedRight={false}
                        buttonClassName="!min-h-[28px] !rounded-[3px] !border !border-transparent hover:!border-[var(--sa-border)] !bg-transparent font-semibold text-[13.5px] px-2"
                        dataAttrs={{ 'data-vch-rev-ledger': 'true' }}
                        onKeyDownAfterSelect={() => {
                          const el = voucherRootRef.current?.querySelector<HTMLElement>('[data-vch-rev-ledger="true"]');
                          if (!focusNextFieldFrom(el || null, voucherRootRef.current)) {
                            scheduleVoucherFocus('[data-inv-item="0"]');
                          }
                        }}
                      />
                      {activeInvRevLedgerId && (
                        <div className="px-1.5 pt-0.5 text-[11.5px] italic text-[var(--sa-muted)]">
                          Current balance:{' '}
                          <span className="font-mono not-italic font-semibold text-[var(--sa-text-secondary)] tabular-nums">
                            {formatSignedBalance(activeInvRevLedgerId)}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Compact Right-Side Invoice Options (Voucher Class, Godown, Tax Type, Price Level) */}
              {mode === 'inventory' && INVOICE_CAPABLE.has(voucherType) && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 lg:flex-col lg:items-end lg:gap-1.5 shrink-0 text-[12.5px]">
                  {isFinancialInvoiceVch && (
                    <div className="inline-flex items-center gap-2">
                      <label className="text-[var(--sa-muted)] font-semibold" htmlFor="vch-class-select">
                        Voucher Class :
                      </label>
                      <select
                        id="vch-class-select"
                        value={voucherClass}
                        onChange={(e) =>
                          applyVoucherClass(
                            e.target.value as
                              | ''
                              | 'auto_gst_round'
                              | 'cash_pos'
                              | 'interstate_igst'
                              | 'exempt'
                          )
                        }
                        className="bg-transparent rounded-[3px] border border-transparent hover:border-[var(--sa-border)] px-1.5 py-0.5 font-medium text-[var(--sa-text)] cursor-pointer outline-none max-w-[165px]"
                        title="Tally-style Voucher Class preset for auto GST, Cash POS & Round-Off"
                      >
                        <option value="">Default (Manual)</option>
                        <option value="auto_gst_round">Auto GST + Round-Off</option>
                        <option value="cash_pos">Cash POS + Round-Off</option>
                        <option value="interstate_igst">Interstate IGST + R/O</option>
                        <option value="exempt">Tax-Exempt</option>
                      </select>
                    </div>
                  )}
                  {!NON_ACCOUNTING_VCH.has(voucherType) && !isInternalStockVch && (
                    <div className="inline-flex items-center gap-2">
                      <label className="text-[var(--sa-muted)] font-semibold">Tax :</label>
                      <select
                        value={supplyType}
                        onChange={(e) => setSupplyType(e.target.value as SupplyType)}
                        className="bg-transparent rounded-[3px] border border-transparent hover:border-[var(--sa-border)] px-1.5 py-0.5 font-medium text-[var(--sa-text)] cursor-pointer outline-none"
                      >
                        <option value="Local">GST Local</option>
                        <option value="Interstate">GST Interstate</option>
                        <option value="VAT">VAT</option>
                        <option value="Excise">Excise Duty</option>
                        <option value="Service Tax">Service Tax</option>
                        <option value="Exempt">Exempt</option>
                        <option value="Nil Rated">Nil Rated</option>
                        <option value="Zero Rated">Zero Rated</option>
                        <option value="Export">Export</option>
                      </select>
                    </div>
                  )}

                  {isSalesPriceEligible && !isInternalStockVch && (
                    <div className="inline-flex items-center gap-2">
                      <label className="text-[var(--sa-muted)] font-semibold" htmlFor="vch-price-level-select">
                        Price Level :
                      </label>
                      <select
                        id="vch-price-level-select"
                        value={priceLevel}
                        onChange={(e) => applyPriceLevel(e.target.value)}
                        className="bg-transparent rounded-[3px] border border-transparent hover:border-[var(--sa-border)] px-1.5 py-0.5 font-medium text-[var(--sa-text)] cursor-pointer outline-none max-w-[165px]"
                        title={
                          availablePriceLevels.length === 0
                            ? 'Create Price Lists in Masters → Price Lists first'
                            : 'Select a Price List level to auto-fill Rate & Disc %'
                        }
                      >
                        <option value="">Default</option>
                        {availablePriceLevels.map((lvl) => (
                          <option key={lvl} value={lvl}>
                            {lvl}
                          </option>
                        ))}
                        {priceLevel && !availablePriceLevels.some((l) => l.toLowerCase() === priceLevel.toLowerCase()) && (
                          <option value={priceLevel}>{priceLevel}</option>
                        )}
                      </select>
                    </div>
                  )}

                  <div className="inline-flex items-center gap-1.5">
                    <label className="text-[var(--sa-muted)] font-semibold" htmlFor="vch-godown-select">
                      Godown :
                    </label>
                    <select
                      id="vch-godown-select"
                      value={selectedGodownId}
                      onChange={(e) => applyHeaderGodown(e.target.value)}
                      onKeyDown={(e) => {
                        if (onQuickSaveMaster && e.altKey && matchesCharKey(e.nativeEvent, 'c')) {
                          e.preventDefault();
                          e.stopPropagation();
                          setQuickGodownModal(true);
                        }
                      }}
                      className="bg-transparent rounded-[3px] border border-transparent hover:border-[var(--sa-border)] px-1.5 py-0.5 font-medium text-[var(--sa-text)] cursor-pointer outline-none max-w-[155px]"
                      title="Applies this Godown directly to all item rows in this voucher"
                    >
                      {availableGodowns.length === 0 && <option value="">Main Location</option>}
                      {availableGodowns.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.name}
                        </option>
                      ))}
                    </select>
                    {onQuickSaveMaster && (
                      <button
                        type="button"
                        onClick={() => setQuickGodownModal(true)}
                        className="p-0.5 rounded-[2px] text-[var(--sa-accent-text)] hover:bg-[var(--sa-select-bg)] cursor-pointer"
                        title="Create New Godown (Alt+C)"
                        aria-label="Create New Godown"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
            )}
          </section>

          {/* Clean Line-Items Entry Table */}
          <section className="flex-1 overflow-x-auto flex flex-col">
            {mode === 'inventory' && INVOICE_CAPABLE.has(voucherType) ? (
              <>
                {(isOrderVoucher || isChallanVoucher || isInternalStockVch) && (
                  <div className="px-6 py-2 bg-[var(--sa-accent-soft)] border-b border-[var(--sa-border)] text-[12.5px] text-[var(--sa-accent-text)] font-medium">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        {isOrderVoucher && `${voucherType}: Pending order only — does not affect stock or ledger balances until invoiced.`}
                        {isChallanVoucher && `${voucherType}: Updates stock ${voucherType === 'Delivery Note' || voucherType === 'Material Out' || voucherType === 'Rejections Out' ? 'outward' : 'inward'} without posting ledger accounts.`}
                        {isStockJournal && 'Stock Journal: Mark each row as OUT (source) or IN (destination), or manufacture automatically from a BOM recipe.'}
                        {isPhysicalStock && 'Physical Stock: Enter counted quantity — variance adjusts closing stock automatically.'}
                      </span>
                      {isStockJournal && (
                        <button
                          type="button"
                          onClick={() => {
                            if (!bomItemId && bomItems[0]) setBomItemId(bomItems[0].id);
                            if (!bomSrcGodownId) setBomSrcGodownId(selectedGodownId || availableGodowns[0]?.id || '');
                            if (!bomDestGodownId) setBomDestGodownId(selectedGodownId || availableGodowns[0]?.id || '');
                            setShowBomPanel((v) => !v);
                          }}
                          className="sa-btn-primary text-[12px] py-1 px-2.5 shrink-0"
                        >
                          {showBomPanel ? 'Hide BOM Builder' : `Build from BOM${bomItems.length ? ` (${bomItems.length})` : ''}`}
                        </button>
                      )}
                    </div>

                    {isStockJournal && showBomPanel && (
                      <div className="mt-2.5 p-3 rounded-[3px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] text-[var(--sa-text)] font-normal space-y-3">
                        {bomItems.length === 0 ? (
                          <div className="text-[12.5px] text-[var(--sa-muted)]">
                            No BOM recipes found yet. Go to <strong>Masters → Stock Items</strong>, open or create a finished good item, and enable <strong>Bill of Materials (BOM)</strong>.
                          </div>
                        ) : (
                          <>
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 items-end">
                              <div className="lg:col-span-2">
                                <label className="sa-vch-label">Finished Good (BOM Item)</label>
                                <select
                                  className="sa-input w-full font-semibold"
                                  value={selectedBomItem?.id || ''}
                                  onChange={(e) => setBomItemId(e.target.value)}
                                >
                                  {bomItems.map((it) => (
                                    <option key={it.id} value={it.id}>
                                      {it.name} — {it.bomName || 'Standard BOM'} (per {it.bomOutputQty || 1} {it.unitSymbol})
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div>
                                <label className="sa-vch-label">
                                  Qty to Produce ({selectedBomItem?.unitSymbol || 'unit'})
                                </label>
                                <input
                                  type="number"
                                  min={0.001}
                                  step="any"
                                  className="sa-input w-full font-mono text-right font-semibold"
                                  value={bomProduceQty}
                                  onChange={(e) => setBomProduceQty(e.target.value)}
                                />
                              </div>
                              <div>
                                <label className="sa-vch-label">Raw Material Godown</label>
                                <select
                                  className="sa-input w-full"
                                  value={bomSrcGodownId}
                                  onChange={(e) => setBomSrcGodownId(e.target.value)}
                                >
                                  <option value="">Component default</option>
                                  {availableGodowns.map((g) => (
                                    <option key={g.id} value={g.id}>
                                      {g.name}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div>
                                <label className="sa-vch-label">Finished Good Godown</label>
                                <select
                                  className="sa-input w-full"
                                  value={bomDestGodownId}
                                  onChange={(e) => setBomDestGodownId(e.target.value)}
                                >
                                  {availableGodowns.map((g) => (
                                    <option key={g.id} value={g.id}>
                                      {g.name}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            </div>

                            {selectedBomItem && (() => {
                              const produceQty = Number(bomProduceQty) > 0 ? Number(bomProduceQty) : 0;
                              const baseOut =
                                selectedBomItem.bomOutputQty && selectedBomItem.bomOutputQty > 0
                                  ? selectedBomItem.bomOutputQty
                                  : 1;
                              const factor = produceQty / baseOut;
                              const defaultGdw = selectedGodownId || availableGodowns[0]?.id || '';
                              let totalRaw = 0;
                              return (
                                <>
                                  <div className="overflow-x-auto border border-[var(--sa-border)] rounded-[2px]">
                                    <table className="w-full text-[12.5px] border-collapse">
                                      <thead>
                                        <tr className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border)] text-left text-[var(--sa-muted)]">
                                          <th className="px-2.5 py-1.5">Raw Material (OUT)</th>
                                          <th className="px-2.5 py-1.5 text-right">Required Qty</th>
                                          <th className="px-2.5 py-1.5 text-right">Available in Godown</th>
                                          <th className="px-2.5 py-1.5 text-right">Est. Value</th>
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y divide-[var(--sa-border)]">
                                        {(selectedBomItem.bomComponents || []).map((comp, i) => {
                                          const compItem = dataset.stockItems.find((x) => x.id === comp.stockItemId);
                                          const req = Number((comp.qty * factor).toFixed(4));
                                          const srcGdw = bomSrcGodownId || comp.godownId || defaultGdw;
                                          const avail = getGodownQty(comp.stockItemId, srcGdw);
                                          const rate =
                                            compItem?.purchaseRatePaise ||
                                            compItem?.openingRatePaise ||
                                            comp.ratePaise ||
                                            compItem?.salesRatePaise ||
                                            0;
                                          const val = Math.round(req * rate);
                                          totalRaw += val;
                                          const short = avail < req;
                                          return (
                                            <tr key={`${comp.stockItemId}-${i}`}>
                                              <td className="px-2.5 py-1 font-medium">{comp.stockItemName}</td>
                                              <td className="px-2.5 py-1 text-right font-mono tabular-nums">
                                                {req} {comp.unitSymbol}
                                              </td>
                                              <td
                                                className={`px-2.5 py-1 text-right font-mono tabular-nums font-semibold ${
                                                  short ? 'text-[var(--sa-danger)]' : 'text-[var(--sa-success)]'
                                                }`}
                                              >
                                                {Number(avail.toFixed(3))} {comp.unitSymbol}
                                                {short ? ' (Short)' : ''}
                                              </td>
                                              <td className="px-2.5 py-1 text-right font-mono tabular-nums">
                                                {formatMoney(val, {
                                                  symbol: company.currencySymbol,
                                                  decimals: company.decimalPlaces,
                                                  showZero: true,
                                                })}
                                              </td>
                                            </tr>
                                          );
                                        })}
                                      </tbody>
                                    </table>
                                  </div>

                                  <div className="flex flex-wrap items-end justify-between gap-3">
                                    <div className="flex items-end gap-3 flex-wrap">
                                      <div>
                                        <label className="sa-vch-label">Extra Mfg / Labour Cost</label>
                                        <input
                                          type="number"
                                          min={0}
                                          step="any"
                                          className="sa-input w-36 font-mono text-right"
                                          value={bomExtraCost}
                                          onChange={(e) => setBomExtraCost(e.target.value)}
                                        />
                                      </div>
                                      <div className="text-[12.5px] font-mono text-[var(--sa-muted)] pb-1.5">
                                        Total Cost:{' '}
                                        <strong className="text-[var(--sa-text)]">
                                          {formatMoney(totalRaw + toMinor(bomExtraCost), {
                                            symbol: company.currencySymbol,
                                            decimals: company.decimalPlaces,
                                            showZero: true,
                                          })}
                                        </strong>{' '}
                                        · Unit Cost:{' '}
                                        <strong className="text-[var(--sa-accent-text)]">
                                          {formatMoney(
                                            produceQty > 0
                                              ? Math.round((totalRaw + toMinor(bomExtraCost)) / produceQty)
                                              : 0,
                                            {
                                              symbol: company.currencySymbol,
                                              decimals: company.decimalPlaces,
                                              showZero: true,
                                            }
                                          )}
                                          /{selectedBomItem.unitSymbol}
                                        </strong>
                                      </div>
                                    </div>
                                    <div className="flex items-center gap-2">
                                      <button
                                        type="button"
                                        onClick={() => setShowBomPanel(false)}
                                        className="sa-btn"
                                      >
                                        Cancel
                                      </button>
                                      <button
                                        type="button"
                                        onClick={applyBomToStockJournal}
                                        className="sa-btn-primary"
                                      >
                                        Apply BOM to Stock Journal
                                      </button>
                                    </div>
                                  </div>
                                </>
                              );
                            })()}
                          </>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Rapid Barcode / SKU Scanner Strip */}
                <div className="px-6 py-1.5 bg-[var(--sa-surface-alt)]/55 border-b border-[var(--sa-border)] flex flex-wrap items-center gap-2.5 no-print no-enter-nav">
                  <div className="relative flex-1 max-w-sm">
                    <Search className="w-3.5 h-3.5 text-[var(--sa-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      ref={barcodeInputRef}
                      type="text"
                      value={barcodeInput}
                      onChange={(e) => setBarcodeInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          e.stopPropagation();
                          const code = barcodeInput.trim().toLowerCase();
                          if (!code) return;
                          const matched = dataset.stockItems.find(
                            (it) =>
                              (it.barcode || '').trim().toLowerCase() === code ||
                              (it.sku || '').trim().toLowerCase() === code
                          );
                          if (!matched) {
                            flashBarcodeNotice(`No item found for barcode / SKU "${barcodeInput.trim()}"`, true);
                            barcodeInputRef.current?.select();
                            return;
                          }
                          const defaultRate = isZeroValue
                            ? 0
                            : isInternalStockVch || isPurchaseSide
                              ? getEffectiveItemCost(matched, date).ratePaise
                              : getEffectiveItemSellingPrice(matched, date).ratePaise;
                          const defaultGodownId = selectedGodownId || matched.godownId || availableGodowns[0]?.id || '';
                          setInvLines((prev) => {
                            const existingIdx = prev.findIndex((r) => r.stockItemId === matched.id);
                            if (existingIdx >= 0) {
                              return prev.map((r, i) => {
                                if (i !== existingIdx) return r;
                                const nextQty = (Number(r.qty) || 0) + 1;
                                const priceMatch =
                                  isSalesPriceEligible && !isInternalStockVch && priceLevel
                                    ? resolvePriceListPricing(dataset.priceLists || [], priceLevel, matched.id, nextQty, date)
                                    : null;
                                return {
                                  ...r,
                                  qty: String(nextQty),
                                  ...(priceMatch
                                    ? {
                                        rate: baseMinorToDraftRate(priceMatch.ratePaise),
                                        discount: String(priceMatch.discountPercent),
                                      }
                                    : {}),
                                };
                              });
                            }
                            const blankIdx = prev.findIndex((r) => !r.stockItemId);
                            const priceMatch =
                              isSalesPriceEligible && !isInternalStockVch && priceLevel
                                ? resolvePriceListPricing(dataset.priceLists || [], priceLevel, matched.id, 1, date)
                                : null;
                            const newLine = {
                              stockItemId: matched.id,
                              qty: '1',
                              rate: priceMatch
                                ? baseMinorToDraftRate(priceMatch.ratePaise)
                                : defaultRate
                                  ? baseMinorToDraftRate(defaultRate)
                                  : '',
                              discount: priceMatch ? String(priceMatch.discountPercent) : '0',
                              gstRate: isInternalStockVch ? '0' : String(matched.gstRate),
                              cessRate: isInternalStockVch ? '0' : String(matched.cessRate || 0),
                              gstInclusive: false,
                              batchNo: matched.batchNo || '',
                              godownId: defaultGodownId,
                              direction: (isStockJournal ? 'out' : undefined) as 'in' | 'out' | undefined,
                            };
                            if (blankIdx >= 0) {
                              return prev.map((r, i) => (i === blankIdx ? { ...r, ...newLine } : r));
                            }
                            return [...prev, newLine];
                          });
                          flashBarcodeNotice(`Added ${matched.name}${matched.sku ? ` (${matched.sku})` : ''}`);
                          setBarcodeInput('');
                          barcodeInputRef.current?.focus();
                        }
                      }}
                      placeholder="Scan Barcode or enter SKU, press Enter…"
                      aria-label="Scan barcode or SKU"
                      className="w-full h-8 pl-8 pr-3 rounded-[3px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] text-[12.5px] font-mono text-[var(--sa-text)] focus:outline-none focus:ring-2 focus:ring-[var(--sa-accent)]"
                    />
                  </div>
                  <span className="text-[11.5px] text-[var(--sa-muted)]">
                    Repeat scan increments qty · <span className="font-mono">Alt+L</span> Ledger Picker
                  </span>
                  {barcodeNotice && (
                    <span
                      className={`text-[12px] font-medium ml-auto ${
                        barcodeNotice.isError ? 'text-[var(--sa-danger)]' : 'text-[var(--sa-success)]'
                      }`}
                    >
                      {barcodeNotice.text}
                    </span>
                  )}
                </div>

                <table className="sa-vch-table text-[13.5px]">
                  <thead>
                    <tr>
                      {isStockJournal && <th className="w-24 pl-6">Move</th>}
                      <th className={`min-w-[260px] ${!isStockJournal ? 'pl-6' : ''}`}>Item</th>
                      {showExtraCols && (
                        <>
                          <th className="w-28">Godown</th>
                          <th className="w-24">Batch</th>
                        </>
                      )}
                      {isPhysicalStock && <th className="w-24 text-right">Book qty</th>}
                      <th className="w-28 text-right">{isPhysicalStock ? 'Counted qty' : 'Qty'}</th>
                      {isPhysicalStock && <th className="w-24 text-right">Variance</th>}
                      <th className="w-32 text-right">Rate ({displayCurrencySymbol})</th>
                      <th className="w-16">Unit</th>
                      {showDiscountCol && <th className="w-20 text-right">Disc %</th>}
                      {showTaxCol && <th className="w-20 text-right">Tax</th>}
                      <th className="w-36 text-right">
                        {isPhysicalStock ? 'Adj value' : `Amount (${displayCurrencySymbol})`}
                      </th>
                      <th className="w-10 pr-4" />
                    </tr>
                  </thead>
                  <tbody>
                    {invLines.map((row, idx) => {
                      const item = dataset.stockItems.find((i) => i.id === row.stockItemId);
                      const stockInfo = item ? stockSummary.find((s) => s.item.id === item.id) : undefined;
                      const bookQty = stockInfo ? stockInfo.closingQty : 0;
                      const enteredQty = Number(row.qty) || 0;
                      const variance = isPhysicalStock ? enteredQty - bookQty : 0;
                      const qtyForCalc = isPhysicalStock ? Math.abs(variance) : enteredQty;
                      const fallbackRate = isInternalStockVch
                        ? (item?.purchaseRatePaise || item?.openingRatePaise || item?.salesRatePaise || 0) / 100
                        : (voucherType === 'Purchase' || voucherType === 'Purchase Order' || voucherType === 'Debit Note'
                            ? item?.purchaseRatePaise || item?.salesRatePaise || 0
                            : item?.salesRatePaise || 0) / 100;
                      const enteredRateNum = row.rate.trim() !== '' ? Number(row.rate) : NaN;
                      const baseRateMinor = Number.isFinite(enteredRateNum)
                        ? Math.round(enteredRateNum * fxScale * 100)
                        : toMinor(fallbackRate);
                      const calc = item
                        ? calcDiscountedTaxableMinor(
                            qtyForCalc,
                            baseRateMinor,
                            isInternalStockVch ? 0 : Number(row.discount) || 0,
                            isInternalStockVch ||
                              supplyType === 'Exempt' ||
                              supplyType === 'Nil Rated' ||
                              supplyType === 'Zero Rated'
                              ? 0
                              : Number(row.gstRate) || 0,
                            row.gstInclusive
                          )
                        : { taxableMinor: 0, taxMinor: 0 };
                      const rowActive = activeSection === 'inventory' && idx === activeInvIdx;
                      return (
                        <tr
                          key={idx}
                          onFocus={() => {
                            setActiveSection('inventory');
                            setActiveInvIdx(idx);
                          }}
                          onClick={() => {
                            setActiveSection('inventory');
                            setActiveInvIdx(idx);
                          }}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            setActiveInvIdx(idx);
                            setRowMenu({ x: e.clientX, y: e.clientY, rowIdx: idx, kind: 'inv' });
                          }}
                          className={`group ${rowActive ? 'active' : ''}`}
                        >
                          {isStockJournal && (
                            <td className="pl-5">
                              <select
                                aria-label="Movement direction"
                                value={row.direction === 'out' ? 'out' : 'in'}
                                onChange={(e) =>
                                  setInvLines((prev) =>
                                    prev.map((r, i) =>
                                      i === idx ? { ...r, direction: e.target.value as 'in' | 'out' } : r
                                    )
                                  )
                                }
                                className={`w-full px-1.5 font-semibold cursor-pointer ${
                                  row.direction === 'out'
                                    ? 'text-[var(--sa-danger)]'
                                    : 'text-[var(--sa-success)]'
                                }`}
                              >
                                <option value="out">OUT</option>
                                <option value="in">IN</option>
                              </select>
                            </td>
                          )}
                          <td className={!isStockJournal ? 'pl-5' : ''}>
                            <AutocompleteSelect
                              compact
                              value={row.stockItemId}
                              onChange={(val) => {
                                const picked = dataset.stockItems.find((i) => i.id === val);
                                const pickedStock = stockSummary.find((s) => s.item.id === val);
                                const defaultRate = isZeroValue
                                  ? 0
                                  : isInternalStockVch || isPurchaseSide
                                    ? getEffectiveItemCost(picked, date).ratePaise
                                    : getEffectiveItemSellingPrice(picked, date).ratePaise;
                                setInvLines((prev) =>
                                  prev.map((r, i) => {
                                    if (i !== idx) return r;
                                    const rowQtyNum = Number(r.qty) || 0;
                                    const priceMatch =
                                      isSalesPriceEligible && !isInternalStockVch && priceLevel && val
                                        ? resolvePriceListPricing(
                                            dataset.priceLists || [],
                                            priceLevel,
                                            val,
                                            rowQtyNum > 0 ? rowQtyNum : 1,
                                            date
                                          )
                                        : null;
                                    return {
                                      ...r,
                                      stockItemId: val,
                                      qty: isPhysicalStock && pickedStock ? String(pickedStock.closingQty) : r.qty,
                                      rate: priceMatch
                                        ? baseMinorToDraftRate(priceMatch.ratePaise)
                                        : defaultRate
                                          ? baseMinorToDraftRate(defaultRate)
                                          : r.rate,
                                      discount: priceMatch
                                        ? String(priceMatch.discountPercent)
                                        : isSalesPriceEligible
                                          ? '0'
                                          : r.discount,
                                      gstRate: isInternalStockVch
                                        ? '0'
                                        : picked
                                          ? String(picked.gstRate)
                                          : r.gstRate,
                                      cessRate: isInternalStockVch
                                        ? '0'
                                        : picked
                                          ? String(picked.cessRate || 0)
                                          : r.cessRate,
                                      batchNo: picked?.batchNo || r.batchNo,
                                      godownId: selectedGodownId || r.godownId || picked?.godownId || availableGodowns[0]?.id || '',
                                    };
                                  })
                                );
                              }}
                              options={stockItemOptions}
                              placeholder="Select item…"
                              headerLeft="Item"
                              headerRight="Stock"
                              showSelectedRight={false}
                              createLabel="Create new item (Alt+C)"
                              onCreateNew={() => openCreateStockItem(idx)}
                              buttonClassName="!px-1.5 font-medium text-[13.5px]"
                              dataAttrs={{ 'data-inv-item': idx }}
                              onKeyDownAfterSelect={() => {
                                const el = voucherRootRef.current?.querySelector<HTMLElement>(`[data-inv-item="${idx}"]`);
                                if (!focusNextFieldFrom(el || null, voucherRootRef.current)) {
                                  scheduleVoucherFocus(`[data-inv-qty="${idx}"]`);
                                }
                              }}
                            />
                            {item && (
                              <div className="px-1.5 pb-1 flex flex-wrap items-center gap-x-2 text-[11.5px] text-[var(--sa-muted)]">
                                <span
                                  className={`font-mono tabular-nums font-medium ${
                                    bookQty < 0
                                      ? 'text-[var(--sa-danger)]'
                                      : bookQty === 0
                                        ? 'text-[var(--sa-muted)]'
                                        : stockInfo?.isLowStock
                                          ? 'text-[var(--sa-warning)]'
                                          : 'text-[var(--sa-success)]'
                                  }`}
                                >
                                  {availableGodowns.length > 1
                                    ? `${availableGodowns.find((g) => g.id === (row.godownId || selectedGodownId || availableGodowns[0]?.id))?.name || 'Godown'}: ${Number(
                                        getGodownQty(item.id, row.godownId || selectedGodownId || availableGodowns[0]?.id || '').toFixed(3)
                                      )}${item.unitSymbol ? ` ${item.unitSymbol}` : ''} · Total: ${Number(bookQty.toFixed(3))}`
                                    : `In stock: ${Number(bookQty.toFixed(3))}${item.unitSymbol ? ` ${item.unitSymbol}` : ''}`}
                                  {stockInfo?.isLowStock && bookQty > 0 ? ' (Low)' : ''}
                                </span>
                                {!isInternalStockVch && !showExtraCols && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span>
                                      {supplyType === 'VAT'
                                        ? `VAT ${row.gstRate}%`
                                        : supplyType === 'Excise'
                                          ? `Excise ${row.gstRate}%`
                                          : supplyType === 'Service Tax'
                                            ? `ST ${row.gstRate}%`
                                            : supplyType === 'Exempt' || supplyType === 'Nil Rated' || supplyType === 'Zero Rated'
                                              ? supplyType
                                              : `GST ${row.gstRate}%`}
                                    </span>
                                  </>
                                )}
                                {item.hsnCode && showExtraCols && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="font-mono">HSN {item.hsnCode}</span>
                                  </>
                                )}
                                {isSalesPriceEligible && !isInternalStockVch && priceLevel && (() => {
                                  const slabMatch = resolvePriceListPricing(
                                    dataset.priceLists || [],
                                    priceLevel,
                                    item.id,
                                    enteredQty > 0 ? enteredQty : 1,
                                    date
                                  );
                                  return slabMatch ? (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span className="text-[var(--sa-accent-text)] font-medium">
                                        {slabMatch.slabLabel}:{' '}
                                        {formatMoney(
                                          isFxActive ? Math.round(slabMatch.ratePaise / fxScale) : slabMatch.ratePaise,
                                          { symbol: displayCurrencySymbol }
                                        )}
                                        {slabMatch.discountPercent > 0 ? ` (-${slabMatch.discountPercent}%)` : ''}
                                      </span>
                                    </>
                                  ) : (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span>Not in {priceLevel}</span>
                                    </>
                                  );
                                })()}
                              </div>
                            )}
                          </td>
                          {showExtraCols && (
                            <>
                              <td>
                                <select
                                  value={row.godownId}
                                  onChange={(e) =>
                                    setInvLines((prev) =>
                                      prev.map((r, i) => (i === idx ? { ...r, godownId: e.target.value } : r))
                                    )
                                  }
                                  className="w-full px-1.5 text-[13px]"
                                >
                                  {availableGodowns.map((g) => (
                                    <option key={g.id} value={g.id}>
                                      {g.name}
                                    </option>
                                  ))}
                                </select>
                              </td>
                              <td>
                                <input
                                  value={row.batchNo}
                                  onChange={(e) =>
                                    setInvLines((prev) =>
                                      prev.map((r, i) => (i === idx ? { ...r, batchNo: e.target.value } : r))
                                    )
                                  }
                                  placeholder="—"
                                  className="w-full px-1.5 text-[13px] font-mono"
                                />
                              </td>
                            </>
                          )}
                          {isPhysicalStock && (
                            <td className="px-2.5 pt-2 text-right font-mono tabular-nums text-[var(--sa-muted)]">
                              {item ? bookQty : '—'}
                            </td>
                          )}
                          <td>
                            <input
                              data-inv-qty={idx}
                              value={row.qty}
                              onChange={(e) => {
                                const nextQtyVal = e.target.value;
                                const nextQtyNum = Number(nextQtyVal) || 0;
                                setInvLines((prev) =>
                                  prev.map((r, i) => {
                                    if (i !== idx) return r;
                                    const priceMatch =
                                      isSalesPriceEligible && !isInternalStockVch && priceLevel && r.stockItemId
                                        ? resolvePriceListPricing(
                                            dataset.priceLists || [],
                                            priceLevel,
                                            r.stockItemId,
                                            nextQtyNum,
                                            date
                                          )
                                        : null;
                                    return priceMatch
                                      ? {
                                          ...r,
                                          qty: nextQtyVal,
                                          rate: baseMinorToDraftRate(priceMatch.ratePaise),
                                          discount: String(priceMatch.discountPercent),
                                        }
                                      : { ...r, qty: nextQtyVal };
                                  })
                                );
                              }}
                              className="w-full px-2 font-mono text-right font-medium tabular-nums"
                            />
                          </td>
                          {isPhysicalStock && (
                            <td
                              className={`px-2.5 pt-2 text-right font-mono font-semibold tabular-nums ${
                                !item || variance === 0
                                  ? 'text-[var(--sa-muted)]'
                                  : variance > 0
                                    ? 'text-[var(--sa-success)]'
                                    : 'text-[var(--sa-danger)]'
                              }`}
                            >
                              {!item ? '—' : variance === 0 ? '0' : variance > 0 ? `+${variance}` : `${variance}`}
                            </td>
                          )}
                          <td>
                            <div className="flex items-center w-full">
                              {isFxActive && (
                                <span
                                  className="pl-2 pr-0.5 text-[12.5px] font-mono font-bold text-[var(--sa-accent-text)] select-none shrink-0"
                                  title={`${fxCode} (${fxSymbol})`}
                                >
                                  {fxSymbol}
                                </span>
                              )}
                              <input
                                {...(!showDiscountCol && !showTaxCol ? { 'data-inv-end': idx } : {})}
                                value={row.rate}
                                onChange={(e) =>
                                  setInvLines((prev) =>
                                    prev.map((r, i) => (i === idx ? { ...r, rate: e.target.value } : r))
                                  )
                                }
                                placeholder="0.00"
                                aria-label={`Rate in ${displayCurrencySymbol}`}
                                className={`w-full ${isFxActive ? 'pl-1 pr-2' : 'px-2'} font-mono text-right font-medium tabular-nums`}
                              />
                            </div>
                          </td>
                          <td className="px-2.5 pt-2.5 text-[12.5px] text-[var(--sa-muted)]">
                            {item?.unitSymbol || '—'}
                          </td>
                          {showDiscountCol && (
                            <td>
                              <input
                                {...(!showTaxCol ? { 'data-inv-end': idx } : {})}
                                value={row.discount}
                                onChange={(e) =>
                                  setInvLines((prev) =>
                                    prev.map((r, i) => (i === idx ? { ...r, discount: e.target.value } : r))
                                  )
                                }
                                className="w-full px-2 font-mono text-right tabular-nums"
                              />
                            </td>
                          )}
                          {showTaxCol && (
                            <td>
                              <select
                                data-inv-end={idx}
                                value={row.gstRate}
                                onChange={(e) =>
                                  setInvLines((prev) =>
                                    prev.map((r, i) => (i === idx ? { ...r, gstRate: e.target.value } : r))
                                  )
                                }
                                className="w-full px-1.5 font-mono text-right tabular-nums"
                              >
                                {(supplyType === 'VAT'
                                  ? [0, 1, 4, 5, 12.5, 14, 14.5, 15, 20, 28]
                                  : supplyType === 'Excise'
                                    ? [0, 2, 6, 12, 12.5, 14, 16, 18]
                                    : supplyType === 'Service Tax'
                                      ? [0, 5, 10, 12, 12.36, 14, 14.5, 15, 18]
                                      : company.gstRates || DEFAULT_GST_RATES
                                ).map((g) => (
                                  <option key={g} value={g}>
                                    {g}%
                                  </option>
                                ))}
                              </select>
                            </td>
                          )}
                          <td className="px-2.5 pt-2 text-right font-mono font-semibold tabular-nums text-[var(--sa-text)]">
                            {item ? (
                              isFxActive ? (
                                <div className="leading-tight">
                                  <div>
                                    {formatMoney(Math.round((calc.taxableMinor / fxScale)), {
                                      symbol: fxSymbol,
                                      showZero: true,
                                    })}
                                  </div>
                                  <div className="text-[10.5px] font-normal text-[var(--sa-muted)]">
                                    {formatMoney(calc.taxableMinor, {
                                      symbol: company.currencySymbol,
                                      showZero: true,
                                    })}
                                  </div>
                                </div>
                              ) : (
                                formatMoney(calc.taxableMinor, { showZero: true })
                              )
                            ) : (
                              ''
                            )}
                          </td>
                          <td className="pr-4 pt-2 text-center">
                            <button
                              type="button"
                              aria-label="Remove row"
                              disabled={invLines.length <= 1}
                              onClick={(e) => {
                                e.stopPropagation();
                                if (invLines.length > 1) {
                                  setInvLines((prev) => prev.filter((_, i) => i !== idx));
                                  setActiveInvIdx((i) => Math.max(0, Math.min(i, invLines.length - 2)));
                                }
                              }}
                              className="p-1 rounded-[3px] text-[var(--sa-muted)] opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-[var(--sa-danger)] disabled:hidden cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>

                {(isStockJournal || isPhysicalStock) && (
                  <div className="px-6 py-2 bg-[var(--sa-surface-alt)]/50 border-t border-[var(--sa-border)] flex flex-wrap items-center justify-between gap-3 text-[12.5px] font-mono tabular-nums">
                    <div className="flex flex-wrap items-center gap-4">
                      <span className="text-[var(--sa-danger)] font-medium">
                        {isStockJournal ? 'OUT:' : 'Shortage:'} {computedInv.stockOutQty} ·{' '}
                        {formatMoney(computedInv.stockOutVal, { symbol: company.currencySymbol, showZero: true })}
                      </span>
                      <span className="text-[var(--sa-success)] font-medium">
                        {isStockJournal ? 'IN:' : 'Excess:'} {computedInv.stockInQty} ·{' '}
                        {formatMoney(computedInv.stockInVal, { symbol: company.currencySymbol, showZero: true })}
                      </span>
                    </div>
                    <span className="text-[var(--sa-text-secondary)] font-semibold">
                      Diff: {formatMoney(computedInv.stockInVal - computedInv.stockOutVal, { symbol: company.currencySymbol, showZero: true })}
                    </span>
                  </div>
                )}
              </>
            ) : isFlatParticularsTable ? (
              <table className="sa-vch-table text-[13.5px]">
                <thead>
                  <tr>
                    <th className="w-10 text-center pl-4">#</th>
                    <th className="min-w-[300px]">Particulars / Ledger Account</th>
                    {showExtraCols && (
                      <>
                        <th className="w-36">Cost Centre</th>
                        <th className="w-40">Bill Ref</th>
                        <th className="w-28">TDS</th>
                      </>
                    )}
                    <th className="w-44 text-right">Amount ({company.currencySymbol})</th>
                    {showExtraCols && <th className="min-w-[180px]">Narration</th>}
                    <th className="w-10 pr-4" />
                  </tr>
                </thead>
                <tbody>
                  {singleLines.map((row, idx) => {
                    const rowActive = activeSection === 'accounting' && idx === activeSingleIdx;
                    return (
                      <tr
                        key={idx}
                        onFocus={() => {
                          setActiveSection('accounting');
                          setActiveSingleIdx(idx);
                        }}
                        onClick={() => {
                          setActiveSection('accounting');
                          setActiveSingleIdx(idx);
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          setActiveSingleIdx(idx);
                          setRowMenu({ x: e.clientX, y: e.clientY, rowIdx: idx, kind: 'single' });
                        }}
                        className={`group ${rowActive ? 'active' : ''}`}
                      >
                        <td className="text-center pl-4 font-mono text-[11.5px] text-[var(--sa-muted)] pt-2.5">
                          {idx + 1}
                        </td>
                        <td>
                          <AutocompleteSelect
                            compact
                            value={row.ledgerId}
                            onChange={(val) =>
                              setSingleLines((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, ledgerId: val } : r))
                              )
                            }
                            options={allLedgerOptions}
                            placeholder="Type ledger account…"
                            headerLeft="Account"
                            headerRight="Balance"
                            showSelectedRight={false}
                            createLabel="New Ledger (Alt+C)"
                            onCreateNew={() => openQuickLedgerModal({}, { kind: 'singleRow', rowIdx: idx })}
                            browseLabel="Browse (Alt+L)"
                            onBrowseAll={() => setLedgerPicker({ target: 'singleRow', rowIdx: idx })}
                            buttonClassName="!px-2 font-medium text-[13.5px]"
                            dataAttrs={{ 'data-se-ledger': idx }}
                            onKeyDownAfterSelect={() => {
                              const el = voucherRootRef.current?.querySelector<HTMLElement>(`[data-se-ledger="${idx}"]`);
                              if (!focusNextFieldFrom(el || null, voucherRootRef.current)) {
                                scheduleVoucherFocus(`[data-se-end="${idx}"]`);
                              }
                            }}
                          />
                          {row.ledgerId && (() => {
                            const pBills = pendingBillsByLedger.get(row.ledgerId) || [];
                            const hasAgst = row.billRefType === 'Agst Ref' && row.billRefName;
                            return (
                              <div className="px-2 pb-0.5 flex flex-wrap items-center gap-2 text-[11px] text-[var(--sa-muted)] font-mono tabular-nums">
                                <span>Bal: {formatSignedBalance(row.ledgerId)}</span>
                                {(pBills.length > 0 || hasAgst) && (
                                  <button
                                    type="button"
                                    tabIndex={-1}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setBillPicker({ table: 'single', rowIdx: idx, ledgerId: row.ledgerId });
                                    }}
                                    className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded-[2px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface-alt)] text-[10.5px] font-sans font-semibold text-[var(--sa-navy)] dark:text-[var(--sa-primary)] hover:opacity-85 cursor-pointer"
                                    title="Pick pending bills (Agst Ref)"
                                  >
                                    <ReceiptText className="w-3 h-3" />
                                    {hasAgst
                                      ? `Agst: ${row.billRefName}`
                                      : `${pBills.length} bill${pBills.length === 1 ? '' : 's'} pending · Settle`}
                                  </button>
                                )}
                              </div>
                            );
                          })()}
                        </td>
                        {showExtraCols && (
                          <>
                            <td>
                              <select
                                value={row.costCentreId}
                                onChange={(e) =>
                                  setSingleLines((prev) =>
                                    prev.map((r, i) => (i === idx ? { ...r, costCentreId: e.target.value } : r))
                                  )
                                }
                                className="w-full px-1.5 text-[12.5px]"
                              >
                                <option value="">None</option>
                                {dataset.costCentres.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {c.name}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td>
                              <div className="flex items-center gap-1">
                                <select
                                  value={row.billRefType}
                                  onChange={(e) => {
                                    const nextType = e.target.value as BillRefType;
                                    setSingleLines((prev) =>
                                      prev.map((r, i) => (i === idx ? { ...r, billRefType: nextType } : r))
                                    );
                                    if (nextType === 'Agst Ref' && row.ledgerId) {
                                      setBillPicker({ table: 'single', rowIdx: idx, ledgerId: row.ledgerId });
                                    }
                                  }}
                                  className="text-[12px] w-16 shrink-0 px-1"
                                >
                                  <option value="New Ref">New</option>
                                  <option value="Agst Ref">Agst</option>
                                  <option value="Advance">Adv</option>
                                  <option value="On Account">On Ac</option>
                                </select>
                                <input
                                  value={row.billRefName}
                                  onChange={(e) =>
                                    setSingleLines((prev) =>
                                      prev.map((r, i) => (i === idx ? { ...r, billRefName: e.target.value } : r))
                                    )
                                  }
                                  onKeyDown={(e) => {
                                    if (row.billRefType === 'Agst Ref' && row.ledgerId && (e.key === 'F4' || e.key === 'ArrowDown')) {
                                      e.preventDefault();
                                      setBillPicker({ table: 'single', rowIdx: idx, ledgerId: row.ledgerId });
                                    }
                                  }}
                                  placeholder="Ref #"
                                  className="w-full px-1.5 text-[12.5px] font-mono"
                                />
                                {row.ledgerId && row.billRefType === 'Agst Ref' && (
                                  <button
                                    type="button"
                                    tabIndex={-1}
                                    onClick={() =>
                                      setBillPicker({ table: 'single', rowIdx: idx, ledgerId: row.ledgerId })
                                    }
                                    className="p-1 shrink-0 rounded-[2px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface-alt)] text-[var(--sa-navy)] dark:text-[var(--sa-primary)] hover:opacity-80"
                                    title="Select Pending Bills (F4 / ↓)"
                                  >
                                    <ReceiptText className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </td>
                            <td>
                              <select
                                value={row.tdsSectionId}
                                onChange={(e) =>
                                  setSingleLines((prev) =>
                                    prev.map((r, i) => (i === idx ? { ...r, tdsSectionId: e.target.value } : r))
                                  )
                                }
                                className="w-full px-1.5 text-[12.5px]"
                              >
                                <option value="">None</option>
                                {dataset.tdsSections.map((t) => (
                                  <option key={t.id} value={t.id}>
                                    {t.code} ({t.ratePercent}%)
                                  </option>
                                ))}
                              </select>
                            </td>
                          </>
                        )}
                        <td>
                          <input
                            data-se-end={idx}
                            value={row.amount}
                            placeholder="0.00"
                            onFocus={() =>
                              setSingleLines((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, amount: stripAmountCommas(r.amount) } : r))
                              )
                            }
                            onBlur={() =>
                              setSingleLines((prev) =>
                                prev.map((r, i) =>
                                  i === idx ? { ...r, amount: formatIndianAmountBlur(r.amount, company.decimalPlaces ?? 2) } : r
                                )
                              )
                            }
                            onChange={(e) =>
                              setSingleLines((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, amount: e.target.value } : r))
                              )
                            }
                            className="w-full px-2 font-mono text-right font-semibold tabular-nums"
                          />
                        </td>
                        {showExtraCols && (
                          <td>
                            <input
                              value={row.narration}
                              placeholder="Line narration…"
                              onChange={(e) =>
                                setSingleLines((prev) =>
                                  prev.map((r, i) => (i === idx ? { ...r, narration: e.target.value } : r))
                                )
                              }
                              className="w-full px-1.5 text-[12.5px]"
                            />
                          </td>
                        )}
                        <td className="pt-2 pr-4 text-center">
                          <button
                            type="button"
                            aria-label="Remove row"
                            disabled={singleLines.length <= 1}
                            onClick={() => {
                              if (singleLines.length > 1) {
                                setSingleLines((prev) => prev.filter((_, i) => i !== idx));
                                setActiveSingleIdx((i) => Math.max(0, Math.min(i, singleLines.length - 2)));
                              }
                            }}
                            className="p-1 rounded-[2px] text-[var(--sa-muted)] opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-[var(--sa-danger)] disabled:hidden cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
              <table className="sa-vch-table text-[13.5px]">
                <thead>
                  <tr>
                    <th className="w-10 text-center pl-4">#</th>
                    <th className="w-20">Dr / Cr</th>
                    <th className="min-w-[300px]">Particulars / Ledger Account</th>
                    {showExtraCols && (
                      <>
                        <th className="w-36">Cost Centre</th>
                        <th className="w-40">Bill Ref</th>
                        <th className="w-28">TDS</th>
                      </>
                    )}
                    <th className="w-40 text-right">Debit ({company.currencySymbol})</th>
                    <th className="w-40 text-right">Credit ({company.currencySymbol})</th>
                    {showExtraCols && <th className="min-w-[180px]">Narration</th>}
                    <th className="w-10 pr-4" />
                  </tr>
                </thead>
                <tbody>
                  {entries.map((row, idx) => {
                    const rowActive = activeSection === 'accounting' && idx === activeEntryIdx;
                    return (
                      <tr
                        key={idx}
                        onFocus={() => {
                          setActiveSection('accounting');
                          setActiveEntryIdx(idx);
                        }}
                        onClick={() => {
                          setActiveSection('accounting');
                          setActiveEntryIdx(idx);
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          setActiveEntryIdx(idx);
                          setRowMenu({ x: e.clientX, y: e.clientY, rowIdx: idx, kind: 'double' });
                        }}
                        className={`group ${rowActive ? 'active' : ''}`}
                      >
                        <td className="text-center pl-4 font-mono text-[11.5px] text-[var(--sa-muted)] pt-2.5">
                          {idx + 1}
                        </td>
                        <td>
                          <select
                            aria-label="Debit or Credit"
                            value={row.drCr}
                            onChange={(e) =>
                              setEntries((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, drCr: e.target.value as DrCr } : r))
                              )
                            }
                            className={`w-full px-1.5 font-bold cursor-pointer ${
                              row.drCr === 'Dr'
                                ? 'text-[var(--sa-navy)] dark:text-[var(--sa-primary)]'
                                : 'text-[var(--sa-accent-text)]'
                            }`}
                          >
                            <option value="Dr">Dr</option>
                            <option value="Cr">Cr</option>
                          </select>
                        </td>
                        <td>
                          <AutocompleteSelect
                            compact
                            value={row.ledgerId}
                            onChange={(val) => {
                              let autoChq = row.chequeNo;
                              if (
                                !editingVoucher &&
                                (voucherType === 'Payment' || voucherType === 'Contra') &&
                                row.drCr === 'Cr' &&
                                isBankAccountLedger(val) &&
                                !row.chequeNo.trim()
                              ) {
                                const bLdg = dataset.ledgers.find((l) => l.id === val);
                                const next = getNextAvailableChequeNo(bLdg, dataset);
                                if (next) autoChq = next.chequeNo;
                              }
                              setEntries((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, ledgerId: val, chequeNo: autoChq } : r))
                              );
                            }}
                            options={allLedgerOptions}
                            placeholder="Type ledger account…"
                            headerLeft="Account"
                            headerRight="Balance"
                            showSelectedRight={false}
                            createLabel="New Ledger (Alt+C)"
                            onCreateNew={() => openQuickLedgerModal({}, { kind: 'doubleRow', rowIdx: idx })}
                            browseLabel="Browse (Alt+L)"
                            onBrowseAll={() => setLedgerPicker({ target: 'doubleRow', rowIdx: idx })}
                            buttonClassName="!px-2 font-medium text-[13.5px]"
                            dataAttrs={{ 'data-de-ledger': idx }}
                            onKeyDownAfterSelect={() => {
                              const el = voucherRootRef.current?.querySelector<HTMLElement>(`[data-de-ledger="${idx}"]`);
                              if (!focusNextFieldFrom(el || null, voucherRootRef.current)) {
                                scheduleVoucherFocus(`[data-de-end="${idx}"]`);
                              }
                            }}
                          />
                          {row.ledgerId && (() => {
                            const pBills = pendingBillsByLedger.get(row.ledgerId) || [];
                            const hasAgst = row.billRefType === 'Agst Ref' && row.billRefName;
                            const isBankCrRow =
                              (voucherType === 'Payment' || voucherType === 'Contra') &&
                              row.drCr === 'Cr' &&
                              isBankAccountLedger(row.ledgerId);
                            const rowBankLdg = isBankCrRow
                              ? dataset.ledgers.find((l) => l.id === row.ledgerId)
                              : undefined;
                            const rowNextChq = rowBankLdg
                              ? getNextAvailableChequeNo(rowBankLdg, dataset, editingVoucher?.id)
                              : null;
                            const rowChqStatus =
                              rowBankLdg && row.chequeNo.trim()
                                ? getChequeNoStatus(rowBankLdg, row.chequeNo.trim(), dataset, editingVoucher?.id)
                                : null;
                            return (
                              <div className="px-2 pb-0.5 flex flex-wrap items-center gap-2 text-[11px] text-[var(--sa-muted)] font-mono tabular-nums">
                                <span>Bal: {formatSignedBalance(row.ledgerId)}</span>
                                {(pBills.length > 0 || hasAgst) && (
                                  <button
                                    type="button"
                                    tabIndex={-1}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setBillPicker({ table: 'double', rowIdx: idx, ledgerId: row.ledgerId });
                                    }}
                                    className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded-[2px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface-alt)] text-[10.5px] font-sans font-semibold text-[var(--sa-navy)] dark:text-[var(--sa-primary)] hover:opacity-85 cursor-pointer"
                                    title="Pick pending bills (Agst Ref)"
                                  >
                                    <ReceiptText className="w-3 h-3" />
                                    {hasAgst
                                      ? `Agst: ${row.billRefName}`
                                      : `${pBills.length} bill${pBills.length === 1 ? '' : 's'} pending · Settle`}
                                  </button>
                                )}
                                {isBankCrRow && (
                                  <span className="inline-flex items-center gap-1 font-sans">
                                    <span>Chq #:</span>
                                    <input
                                      value={row.chequeNo}
                                      onChange={(e) =>
                                        setEntries((prev) =>
                                          prev.map((r, i) =>
                                            i === idx ? { ...r, chequeNo: e.target.value } : r
                                          )
                                        )
                                      }
                                      placeholder={rowNextChq?.chequeNo || 'Cheque #'}
                                      className="w-24 px-1.5 py-0.5 rounded-[2px] border border-[var(--sa-border)] bg-[var(--sa-surface)] font-mono text-[11px] text-[var(--sa-text)]"
                                    />
                                    {rowNextChq && row.chequeNo.trim() !== rowNextChq.chequeNo && (
                                      <button
                                        type="button"
                                        tabIndex={-1}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setEntries((prev) =>
                                            prev.map((r, i) =>
                                              i === idx ? { ...r, chequeNo: rowNextChq.chequeNo } : r
                                            )
                                          );
                                        }}
                                        className="px-1.5 py-0.5 rounded-[2px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface-alt)] text-[10.5px] font-mono font-semibold text-[var(--sa-navy)] dark:text-[var(--sa-primary)] cursor-pointer"
                                      >
                                        Auto {rowNextChq.chequeNo}
                                      </button>
                                    )}
                                    {rowChqStatus &&
                                      (rowChqStatus.status === 'issued' ||
                                        rowChqStatus.status === 'cancelled') && (
                                        <span className="text-[10.5px] font-semibold text-amber-700 dark:text-amber-400">
                                          Already {rowChqStatus.status}
                                        </span>
                                      )}
                                  </span>
                                )}
                              </div>
                            );
                          })()}
                        </td>
                        {showExtraCols && (
                          <>
                            <td>
                              <select
                                value={row.costCentreId}
                                onChange={(e) =>
                                  setEntries((prev) =>
                                    prev.map((r, i) => (i === idx ? { ...r, costCentreId: e.target.value } : r))
                                  )
                                }
                                className="w-full px-1.5 text-[12.5px]"
                              >
                                <option value="">None</option>
                                {dataset.costCentres.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {c.name}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td>
                              <div className="flex items-center gap-1">
                                <select
                                  value={row.billRefType}
                                  onChange={(e) => {
                                    const nextType = e.target.value as BillRefType;
                                    setEntries((prev) =>
                                      prev.map((r, i) => (i === idx ? { ...r, billRefType: nextType } : r))
                                    );
                                    if (nextType === 'Agst Ref' && row.ledgerId) {
                                      setBillPicker({ table: 'double', rowIdx: idx, ledgerId: row.ledgerId });
                                    }
                                  }}
                                  className="text-[12px] w-16 shrink-0 px-1"
                                >
                                  <option value="New Ref">New</option>
                                  <option value="Agst Ref">Agst</option>
                                  <option value="Advance">Adv</option>
                                  <option value="On Account">On Ac</option>
                                </select>
                                <input
                                  value={row.billRefName}
                                  onChange={(e) =>
                                    setEntries((prev) =>
                                      prev.map((r, i) => (i === idx ? { ...r, billRefName: e.target.value } : r))
                                    )
                                  }
                                  onKeyDown={(e) => {
                                    if (row.billRefType === 'Agst Ref' && row.ledgerId && (e.key === 'F4' || e.key === 'ArrowDown')) {
                                      e.preventDefault();
                                      setBillPicker({ table: 'double', rowIdx: idx, ledgerId: row.ledgerId });
                                    }
                                  }}
                                  placeholder="Ref #"
                                  className="w-full px-1.5 text-[12.5px] font-mono"
                                />
                                {row.ledgerId && row.billRefType === 'Agst Ref' && (
                                  <button
                                    type="button"
                                    tabIndex={-1}
                                    onClick={() =>
                                      setBillPicker({ table: 'double', rowIdx: idx, ledgerId: row.ledgerId })
                                    }
                                    className="p-1 shrink-0 rounded-[2px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface-alt)] text-[var(--sa-navy)] dark:text-[var(--sa-primary)] hover:opacity-80"
                                    title="Select Pending Bills (F4 / ↓)"
                                  >
                                    <ReceiptText className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </td>
                            <td>
                              <select
                                value={row.tdsSectionId}
                                onChange={(e) =>
                                  setEntries((prev) =>
                                    prev.map((r, i) => (i === idx ? { ...r, tdsSectionId: e.target.value } : r))
                                  )
                                }
                                className="w-full px-1.5 text-[12.5px]"
                              >
                                <option value="">None</option>
                                {dataset.tdsSections.map((t) => (
                                  <option key={t.id} value={t.id}>
                                    {t.code} ({t.ratePercent}%)
                                  </option>
                                ))}
                              </select>
                            </td>
                          </>
                        )}
                        <td>
                          {row.drCr === 'Dr' ? (
                            <input
                              data-de-end={idx}
                              value={row.amount}
                              placeholder="0.00"
                              onFocus={() =>
                                setEntries((prev) =>
                                  prev.map((r, i) => (i === idx ? { ...r, amount: stripAmountCommas(r.amount) } : r))
                                )
                              }
                              onBlur={() =>
                                setEntries((prev) =>
                                  prev.map((r, i) =>
                                    i === idx ? { ...r, amount: formatIndianAmountBlur(r.amount, company.decimalPlaces ?? 2) } : r
                                  )
                                )
                              }
                              onChange={(e) =>
                                setEntries((prev) =>
                                  prev.map((r, i) => (i === idx ? { ...r, amount: e.target.value } : r))
                                )
                              }
                              className="w-full px-2 font-mono text-right font-semibold tabular-nums"
                            />
                          ) : (
                            <div className="h-[32px]" />
                          )}
                        </td>
                        <td>
                          {row.drCr === 'Cr' ? (
                            <input
                              data-de-end={idx}
                              value={row.amount}
                              placeholder="0.00"
                              onFocus={() =>
                                setEntries((prev) =>
                                  prev.map((r, i) => (i === idx ? { ...r, amount: stripAmountCommas(r.amount) } : r))
                                )
                              }
                              onBlur={() =>
                                setEntries((prev) =>
                                  prev.map((r, i) =>
                                    i === idx ? { ...r, amount: formatIndianAmountBlur(r.amount, company.decimalPlaces ?? 2) } : r
                                  )
                                )
                              }
                              onChange={(e) =>
                                setEntries((prev) =>
                                  prev.map((r, i) => (i === idx ? { ...r, amount: e.target.value } : r))
                                )
                              }
                              className="w-full px-2 font-mono text-right font-semibold tabular-nums"
                            />
                          ) : (
                            <div className="h-[32px]" />
                          )}
                        </td>
                        {showExtraCols && (
                          <td>
                            <input
                              value={row.narration}
                              placeholder="Line narration…"
                              onChange={(e) =>
                                setEntries((prev) =>
                                  prev.map((r, i) => (i === idx ? { ...r, narration: e.target.value } : r))
                                )
                              }
                              className="w-full px-1.5 text-[12.5px]"
                            />
                          </td>
                        )}
                        <td className="pt-2 pr-4 text-center">
                          <button
                            type="button"
                            aria-label="Remove row"
                            disabled={entries.length <= 2}
                            onClick={() =>
                              setEntries((prev) => (prev.length > 2 ? prev.filter((_, i) => i !== idx) : prev))
                            }
                            className="p-1 rounded-[2px] text-[var(--sa-muted)] opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-[var(--sa-danger)] disabled:hidden cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}

            {/* Quiet Add Row & Optional Columns Toggle */}
            <div className="px-6 py-2.5 flex items-center justify-between gap-4 border-b border-[var(--sa-border)]/70">
              <button
                type="button"
                onClick={() => {
                  if (mode === 'inventory' && INVOICE_CAPABLE.has(voucherType)) appendBlankInvRow();
                  else if (isFlatParticularsTable) appendBlankSingleRow();
                  else appendBalancedDoubleRow();
                }}
                className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[var(--sa-primary)] hover:underline cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>{mode === 'inventory' && INVOICE_CAPABLE.has(voucherType) ? 'Add item' : 'Add line'}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowExtraCols((v) => !v)}
                className="text-[12.5px] font-medium text-[var(--sa-muted)] hover:text-[var(--sa-text)] hover:underline cursor-pointer"
              >
                {showExtraCols
                  ? 'Hide extra columns'
                  : mode === 'inventory' && INVOICE_CAPABLE.has(voucherType)
                    ? 'More columns (godown, batch, disc, tax)'
                    : 'More columns (cost centre, bill ref, TDS, narration)'}
              </button>
            </div>
          </section>

          {/* Classic Steel-Tinted Narration Left + Aligned Totals Right */}
          <section className="mt-auto px-6 py-4 border-t border-[var(--sa-border-strong)] bg-[var(--sa-surface-alt)]/80 flex flex-col md:flex-row md:items-start justify-between gap-6">
            <div className="flex-1 min-w-0 max-w-2xl">
              <label htmlFor="vch-narration" className="sa-vch-label">
                Narration / note
              </label>
              <textarea
                id="vch-narration"
                ref={narrationInputRef as React.RefObject<HTMLTextAreaElement>}
                value={narration}
                onChange={(e) => setNarration(e.target.value)}
                rows={2}
                placeholder="Optional note (Enter → Save button, Shift+Enter → new line)…"
                className="sa-vch-input w-full resize-none"
              />
              {totalAmountPaise > 0 && (
                <div className="mt-1.5 text-[12px] text-[var(--sa-muted)]">
                  {printWords(totalAmountPaise)}
                </div>
              )}
            </div>

            <div className="shrink-0 min-w-[260px] text-[13.5px]">
              {mode === 'inventory' && INVOICE_CAPABLE.has(voucherType) ? (
                <div className="space-y-1.5">
                  {(totalTaxPaise > 0 || computedInv.addCharges > 0 || computedInv.roundOff !== 0) && (
                    <>
                      <div className="flex justify-between gap-8 text-[13px]">
                        <span className="text-[var(--sa-muted)]">Subtotal</span>
                        <span className="font-mono tabular-nums">
                          {formatMoney(
                            isFxActive ? Math.round(computedInv.taxableSum / fxScale) : computedInv.taxableSum,
                            { symbol: displayCurrencySymbol, showZero: true }
                          )}
                        </span>
                      </div>
                      {totalTaxPaise > 0 && (
                        <div className="flex justify-between gap-8 text-[13px]">
                          <span className="text-[var(--sa-muted)]">
                            {supplyType === 'VAT'
                              ? 'VAT'
                              : supplyType === 'Excise'
                                ? 'Excise Duty'
                                : supplyType === 'Service Tax'
                                  ? 'Service Tax'
                                  : `GST (${supplyType === 'Local' ? 'CGST + SGST' : 'IGST'})`}
                          </span>
                          <span className="font-mono tabular-nums">
                            {formatMoney(
                              isFxActive ? Math.round(totalTaxPaise / fxScale) : totalTaxPaise,
                              { symbol: displayCurrencySymbol, showZero: true }
                            )}
                          </span>
                        </div>
                      )}
                      {computedInv.addCharges > 0 && (
                        <div className="flex justify-between gap-8 text-[13px]">
                          <span className="text-[var(--sa-muted)]">Add. charges</span>
                          <span className="font-mono tabular-nums">
                            {formatMoney(
                              isFxActive ? Math.round(computedInv.addCharges / fxScale) : computedInv.addCharges,
                              { symbol: displayCurrencySymbol, showZero: true }
                            )}
                          </span>
                        </div>
                      )}
                      {computedInv.roundOff !== 0 && (
                        <div className="flex justify-between gap-8 text-[13px]">
                          <span className="text-[var(--sa-muted)]">Round off</span>
                          <span className="font-mono tabular-nums text-[var(--sa-muted)]">
                            {formatMoney(
                              isFxActive ? Math.round(computedInv.roundOff / fxScale) : computedInv.roundOff,
                              { symbol: displayCurrencySymbol, showZero: true }
                            )}
                          </span>
                        </div>
                      )}
                    </>
                  )}
                  <div className="sa-voucher-total-rule mt-1 py-2 flex justify-between items-baseline gap-8 font-bold">
                    <span className="text-[14px]">Total</span>
                    <div className="text-right">
                      <span className="font-mono text-[20px] tabular-nums">
                        {formatMoney(
                          isFxActive ? Math.round(computedInv.grandTotal / fxScale) : computedInv.grandTotal,
                          { symbol: displayCurrencySymbol, showZero: true }
                        )}
                      </span>
                      {isFxActive && (
                        <div className="font-mono text-[11.5px] font-medium text-[var(--sa-muted)] tabular-nums">
                          {formatMoney(computedInv.grandTotal, { symbol: company.currencySymbol, showZero: true })} @ {fxRateNum}
                        </div>
                      )}
                    </div>
                  </div>
                  {appliedAutoTdsPaise > 0 && autoTdsEval && (
                    <>
                      <div className="flex justify-between gap-8 text-[12.5px] text-[var(--sa-warning)] font-semibold">
                        <span>Less: TDS u/s {autoTdsEval.section.code} ({autoTdsEval.effectiveRate}%)</span>
                        <span className="font-mono tabular-nums">
                          −{formatMoney(appliedAutoTdsPaise, { symbol: company.currencySymbol, showZero: true })}
                        </span>
                      </div>
                      <div className="flex justify-between gap-8 text-[13.5px] font-bold text-[var(--sa-navy)] dark:text-[var(--sa-accent-text)] pt-1 border-t border-[var(--sa-border)]">
                        <span>Net Payable</span>
                        <span className="font-mono tabular-nums">
                          {formatMoney(Math.max(0, computedInv.grandTotal - appliedAutoTdsPaise), { symbol: company.currencySymbol, showZero: true })}
                        </span>
                      </div>
                    </>
                  )}
                </div>
              ) : isFlatParticularsTable ? (
                <div className="space-y-1">
                  <div className="sa-voucher-total-rule py-2 flex justify-between items-baseline gap-8 font-bold">
                    <span className="text-[14px]">Total</span>
                    <span className="font-mono text-[20px] tabular-nums">
                      {formatMoney(accTotals.dr, { symbol: company.currencySymbol, showZero: true })}
                    </span>
                  </div>
                  {appliedAutoTdsPaise > 0 && autoTdsEval && (
                    <>
                      <div className="flex justify-between gap-8 text-[12.5px] text-[var(--sa-warning)] font-semibold">
                        <span>Less: TDS u/s {autoTdsEval.section.code} ({autoTdsEval.effectiveRate}%)</span>
                        <span className="font-mono tabular-nums">
                          −{formatMoney(appliedAutoTdsPaise, { symbol: company.currencySymbol, showZero: true })}
                        </span>
                      </div>
                      <div className="flex justify-between gap-8 text-[13.5px] font-bold text-[var(--sa-navy)] dark:text-[var(--sa-accent-text)]">
                        <span>Net Payable</span>
                        <span className="font-mono tabular-nums">
                          {formatMoney(Math.max(0, accTotals.dr - appliedAutoTdsPaise), { symbol: company.currencySymbol, showZero: true })}
                        </span>
                      </div>
                    </>
                  )}
                </div>
              ) : (
                <div className="space-y-1.5">
                  <div className="flex justify-between gap-8 text-[13px]">
                    <span className="text-[var(--sa-muted)]">Total debit</span>
                    <span className="font-mono font-semibold tabular-nums">
                      {formatMoney(accTotals.dr, { symbol: company.currencySymbol, showZero: true })}
                    </span>
                  </div>
                  <div className="flex justify-between gap-8 text-[13px]">
                    <span className="text-[var(--sa-muted)]">Total credit</span>
                    <span className="font-mono font-semibold tabular-nums">
                      {formatMoney(accTotals.cr, { symbol: company.currencySymbol, showZero: true })}
                    </span>
                  </div>
                  <div className="sa-voucher-total-rule pt-1.5 pb-1.5 flex justify-between items-center gap-8 text-[12.5px] font-semibold">
                    <span className="text-[var(--sa-muted)]">Status</span>
                    {accTotals.diff === 0 ? (
                      <span className="inline-flex items-center gap-1 text-[var(--sa-success)]">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Balanced
                      </span>
                    ) : (
                      <span className="font-mono tabular-nums text-[var(--sa-warning)]">
                        Diff: {formatMoney(Math.abs(accTotals.diff), { symbol: company.currencySymbol, showZero: true })}
                      </span>
                    )}
                  </div>
                </div>
              )}
              {fxCode && fxRateNum > 0 && totalAmountPaise > 0 && mode !== 'inventory' && (
                <div className="mt-1 flex justify-between gap-8 text-[12px] font-mono text-[var(--sa-accent-text)]">
                  <span>{fxCode} @ {fxRateNum}</span>
                  <span className="font-bold tabular-nums">
                    {fxSymbol}{' '}
                    {(
                      Number(fxAmountInput) > 0
                        ? Number(fxAmountInput)
                        : totalAmountPaise / 100 / fxRateNum
                    ).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
              )}
            </div>
          </section>
        </div>
      </div>

      {/* Calm Original Bottom Action Key Bar (Flat Slate Strip — High Contrast Light/Dark) */}
      <div className="bg-[var(--sa-surface-alt)] text-[var(--sa-text)] border-t border-[var(--sa-border-strong)] px-4 py-1.5 flex flex-wrap items-center justify-between gap-2 shrink-0 no-print">
        <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
          <button
            type="button"
            onClick={handleRequestCancel}
            className="h-7 px-2.5 rounded-[2px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] hover:bg-[var(--sa-surface-hover)] inline-flex items-center gap-1.5 font-semibold cursor-pointer"
            title="Close Voucher Entry (Esc)"
          >
            <span className="font-mono text-[10.5px] font-bold text-[var(--sa-accent-text)]">Esc</span>
            <span>Back</span>
          </button>

          {editingVoucher && (
            <>
              <button
                type="button"
                onClick={() => void handleSave(true, false)}
                disabled={saving}
                className="h-7 px-2.5 rounded-[2px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] hover:bg-[var(--sa-surface-hover)] inline-flex items-center gap-1.5 font-semibold cursor-pointer disabled:opacity-45"
                title="Duplicate Voucher (Ctrl+D)"
              >
                <span className="font-mono text-[10.5px] font-bold text-[var(--sa-accent-text)]">Ctrl+D</span>
                <span className="hidden sm:inline">Duplicate</span>
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="h-7 px-2.5 rounded-[2px] border border-red-300 dark:border-red-800 bg-[var(--sa-surface)] hover:bg-red-50 dark:hover:bg-red-950/30 text-[var(--sa-danger)] inline-flex items-center gap-1.5 font-semibold cursor-pointer"
                title="Delete Voucher (Alt+D)"
              >
                <span className="font-mono text-[10.5px] font-bold">Alt+D</span>
                <span className="hidden sm:inline">Delete</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setShowPrintModal(true)}
            className="h-7 px-2.5 rounded-[2px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] hover:bg-[var(--sa-surface-hover)] inline-flex items-center gap-1.5 font-semibold cursor-pointer"
            title="Print Preview (Ctrl+P)"
          >
            <span className="font-mono text-[10.5px] font-bold text-[var(--sa-accent-text)]">Ctrl+P</span>
            <span className="hidden sm:inline">Print</span>
          </button>

          <span className="hidden xl:inline-flex items-center gap-1.5 pl-2 font-mono text-[11px] text-[var(--sa-muted)]">
            <span>Enter Next</span>
            <span>·</span>
            <span>Alt+C New Master</span>
            <span>·</span>
            <span>Alt+L Ledgers</span>
            <span>·</span>
            <span>PgUp/PgDn</span>
          </span>
        </div>

        <div className="flex items-center gap-2 ml-auto">
          <button
            type="button"
            onClick={() => void handleSave(false, true)}
            disabled={saving}
            className="h-7 px-3 rounded-[2px] border border-[var(--sa-accent)]/60 bg-[var(--sa-surface)] hover:bg-[var(--sa-accent-soft)] text-[var(--sa-accent-text)] text-[12.5px] font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
          >
            Save &amp; New
          </button>
          <button
            ref={saveButtonRef}
            data-vch-save="true"
            type="button"
            disabled={saving}
            onClick={() => void handleSave(false, false)}
            className="sa-btn-accent !min-h-[28px] !px-4 !text-[12.5px] focus:outline-none focus:ring-2 focus:ring-[var(--sa-navy)]"
            title="Save Voucher (Enter / Ctrl+A / Ctrl+S)"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{saving ? 'Saving…' : 'Save (Ctrl+A)'}</span>
          </button>
        </div>
      </div>
      </div>

      {/* Slim Collapsible Right-Edge Voucher Quick Rail (Classic Steel-Blue Action Sidebar) */}
      <aside
        className={`hidden md:flex flex-col shrink-0 bg-[#dce5f2] dark:bg-[#15243a] border-l border-[var(--sa-border-strong)] no-print transition-[width] duration-150 ${
          railCollapsed ? 'w-10' : 'w-[148px]'
        }`}
        aria-label="Voucher Quick Actions"
      >
        <div className="h-10 px-1.5 bg-[var(--sa-navy)] text-white border-b border-black/25 flex items-center justify-between shrink-0">
          {!railCollapsed && (
            <span className="text-[10.5px] font-bold uppercase tracking-[0.07em] text-white/85 pl-1 truncate">
              Quick Keys
            </span>
          )}
          <button
            type="button"
            onClick={toggleVoucherRail}
            title={railCollapsed ? 'Expand Quick Keys Rail' : 'Collapse Quick Keys Rail'}
            className="w-6 h-6 rounded-[2px] hover:bg-white/15 text-white inline-flex items-center justify-center cursor-pointer mx-auto"
          >
            {railCollapsed ? <PanelRightOpen className="w-3.5 h-3.5" /> : <PanelRightClose className="w-3.5 h-3.5" />}
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-1.5 space-y-1">
          <button
            type="button"
            disabled={restrictDateChange}
            onClick={() => {
              if (restrictDateChange) return;
              const el = dateInputRef.current;
              if (!el) return;
              el.focus();
              try {
                (el as HTMLInputElement & { showPicker?: () => void }).showPicker?.();
              } catch {
                // fallback
              }
            }}
            title="Change Date (F2)"
            className={`w-full rounded-[2px] border border-[var(--sa-border)] bg-[var(--sa-surface)] hover:bg-[var(--sa-select-bg)] text-left cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed flex items-center ${
              railCollapsed ? 'justify-center py-1.5 px-0.5' : 'justify-between gap-1 px-2 py-1'
            }`}
          >
            <span className="font-mono text-[10.5px] font-bold text-[var(--sa-accent-text)]">F2</span>
            {!railCollapsed && <span className="text-[12px] font-medium truncate">Date</span>}
          </button>

          {onOpenCompanies && (
            <button
              type="button"
              onClick={onOpenCompanies}
              title="Select Company (F3)"
              className={`w-full rounded-[2px] border border-[var(--sa-border)] bg-[var(--sa-surface)] hover:bg-[var(--sa-select-bg)] text-left cursor-pointer flex items-center ${
                railCollapsed ? 'justify-center py-1.5 px-0.5' : 'justify-between gap-1 px-2 py-1'
              }`}
            >
              <span className="font-mono text-[10.5px] font-bold text-[var(--sa-accent-text)]">F3</span>
              {!railCollapsed && <span className="text-[12px] font-medium truncate">Company</span>}
            </button>
          )}

          <div className="my-1.5 border-t border-[var(--sa-border)]" />

          {(
            [
              { k: 'F4', vt: 'Contra' },
              { k: 'F5', vt: 'Payment' },
              { k: 'F6', vt: 'Receipt' },
              { k: 'F7', vt: 'Journal' },
              { k: 'F8', vt: 'Sales' },
              { k: 'F9', vt: 'Purchase' },
            ] as { k: string; vt: VoucherKind }[]
          ).map(({ k, vt }) => {
            const active = voucherType === vt;
            return (
              <button
                key={vt}
                type="button"
                onClick={() => onChangeType(vt)}
                title={`${vt} Voucher (${k})`}
                className={`w-full rounded-[2px] border text-left cursor-pointer transition-colors flex items-center ${
                  railCollapsed ? 'justify-center py-1.5 px-0.5' : 'justify-between gap-1 px-2 py-1'
                } ${
                  active
                    ? 'bg-[var(--sa-accent)] border-[var(--sa-accent)] text-white font-bold'
                    : 'bg-[var(--sa-surface)] border-[var(--sa-border)] text-[var(--sa-text)] hover:bg-[var(--sa-select-bg)] hover:border-[var(--sa-accent)]'
                }`}
              >
                <span className={`font-mono text-[10.5px] font-bold ${active ? 'text-teal-100' : 'text-[var(--sa-accent-text)]'}`}>
                  {k}
                </span>
                {!railCollapsed && <span className="text-[12px] truncate">{vt}</span>}
              </button>
            );
          })}

          {onOpenOtherVouchers && (
            <button
              type="button"
              onClick={onOpenOtherVouchers}
              title="Other Vouchers (F10)"
              className={`w-full rounded-[2px] border border-[var(--sa-border)] bg-[var(--sa-surface)] hover:bg-[var(--sa-select-bg)] text-left cursor-pointer flex items-center ${
                railCollapsed ? 'justify-center py-1.5 px-0.5' : 'justify-between gap-1 px-2 py-1'
              }`}
            >
              <span className="font-mono text-[10.5px] font-bold text-[var(--sa-accent-text)]">F10</span>
              {!railCollapsed && <span className="text-[12px] font-medium truncate">Other Vch</span>}
            </button>
          )}

          {/* Dedicated Voucher Mode Selector Section */}
          <div className="my-1.5 border-t border-[var(--sa-border)] pt-1.5 space-y-1">
            {!railCollapsed && (
              <div className="px-1 flex items-center justify-between text-[10px] font-bold uppercase tracking-[0.06em] text-[var(--sa-muted)]">
                <span>Voucher Mode</span>
                <span className="font-mono text-[var(--sa-accent-text)]">^H</span>
              </div>
            )}

            {isFinancialInvoiceVch ? (
              railCollapsed ? (
                <button
                  type="button"
                  onClick={toggleVoucherModeCycle}
                  title={`Voucher Mode: ${
                    mode === 'inventory'
                      ? 'Item Invoice'
                      : isAccountingInvoiceActive
                        ? 'Accounting Inv'
                        : 'As Voucher'
                  } (Ctrl+H)`}
                  className="w-full rounded-[2px] border border-[var(--sa-navy)] bg-[var(--sa-navy)] text-white py-1.5 px-0.5 flex items-center justify-center font-mono text-[10px] font-bold cursor-pointer"
                >
                  {mode === 'inventory' ? 'INV' : isAccountingInvoiceActive ? 'A-INV' : 'VCH'}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => switchInvoiceMode('inventory')}
                    title="Item Invoice Mode (Ctrl+H)"
                    className={`w-full rounded-[2px] border px-2 py-1 text-left text-[12px] cursor-pointer flex items-center justify-between gap-1 ${
                      mode === 'inventory'
                        ? 'bg-[var(--sa-navy)] border-[var(--sa-navy)] text-white font-bold'
                        : 'bg-[var(--sa-surface)] border-[var(--sa-border)] text-[var(--sa-text)] hover:bg-[var(--sa-select-bg)]'
                    }`}
                  >
                    <span className="truncate">Item Invoice</span>
                    {mode === 'inventory' && <span className="text-[10px] text-teal-200 font-mono">●</span>}
                  </button>
                  <button
                    type="button"
                    onClick={() => switchInvoiceMode('accounting_invoice')}
                    title="Accounting Invoice Mode (Party + Particulars) (Ctrl+H)"
                    className={`w-full rounded-[2px] border px-2 py-1 text-left text-[12px] cursor-pointer flex items-center justify-between gap-1 ${
                      isAccountingInvoiceActive
                        ? 'bg-[var(--sa-navy)] border-[var(--sa-navy)] text-white font-bold'
                        : 'bg-[var(--sa-surface)] border-[var(--sa-border)] text-[var(--sa-text)] hover:bg-[var(--sa-select-bg)]'
                    }`}
                  >
                    <span className="truncate">Accounting Inv</span>
                    {isAccountingInvoiceActive && <span className="text-[10px] text-teal-200 font-mono">●</span>}
                  </button>
                  <button
                    type="button"
                    onClick={() => switchInvoiceMode('as_voucher')}
                    title="As Voucher Mode (Dr / Cr) (Ctrl+H)"
                    className={`w-full rounded-[2px] border px-2 py-1 text-left text-[12px] cursor-pointer flex items-center justify-between gap-1 ${
                      isAsVoucherActive
                        ? 'bg-[var(--sa-navy)] border-[var(--sa-navy)] text-white font-bold'
                        : 'bg-[var(--sa-surface)] border-[var(--sa-border)] text-[var(--sa-text)] hover:bg-[var(--sa-select-bg)]'
                    }`}
                  >
                    <span className="truncate">As Voucher</span>
                    {isAsVoucherActive && <span className="text-[10px] text-teal-200 font-mono">●</span>}
                  </button>
                </>
              )
            ) : INVOICE_CAPABLE.has(voucherType) ? (
              railCollapsed ? (
                <button
                  type="button"
                  onClick={toggleVoucherModeCycle}
                  title={`Voucher Mode: ${mode === 'inventory' ? 'Item Invoice' : 'As Voucher'} (Ctrl+H)`}
                  className="w-full rounded-[2px] border border-[var(--sa-navy)] bg-[var(--sa-navy)] text-white py-1.5 px-0.5 flex items-center justify-center font-mono text-[10px] font-bold cursor-pointer"
                >
                  {mode === 'inventory' ? 'INV' : 'VCH'}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => switchInvoiceMode('inventory')}
                    title="Item Invoice Mode (Ctrl+H)"
                    className={`w-full rounded-[2px] border px-2 py-1 text-left text-[12px] cursor-pointer flex items-center justify-between gap-1 ${
                      mode === 'inventory'
                        ? 'bg-[var(--sa-navy)] border-[var(--sa-navy)] text-white font-bold'
                        : 'bg-[var(--sa-surface)] border-[var(--sa-border)] text-[var(--sa-text)] hover:bg-[var(--sa-select-bg)]'
                    }`}
                  >
                    <span className="truncate">Item Invoice</span>
                    {mode === 'inventory' && <span className="text-[10px] text-teal-200 font-mono">●</span>}
                  </button>
                  <button
                    type="button"
                    onClick={() => switchInvoiceMode('as_voucher')}
                    title="As Voucher Mode (Dr / Cr) (Ctrl+H)"
                    className={`w-full rounded-[2px] border px-2 py-1 text-left text-[12px] cursor-pointer flex items-center justify-between gap-1 ${
                      isAsVoucherActive
                        ? 'bg-[var(--sa-navy)] border-[var(--sa-navy)] text-white font-bold'
                        : 'bg-[var(--sa-surface)] border-[var(--sa-border)] text-[var(--sa-text)] hover:bg-[var(--sa-select-bg)]'
                    }`}
                  >
                    <span className="truncate">As Voucher</span>
                    {isAsVoucherActive && <span className="text-[10px] text-teal-200 font-mono">●</span>}
                  </button>
                </>
              )
            ) : SINGLE_ENTRY_VCH.has(voucherType) ? (
              railCollapsed ? (
                <button
                  type="button"
                  onClick={() => switchEntryMode(entryMode === 'single' ? 'double' : 'single')}
                  title={`Voucher Mode: ${entryMode === 'single' ? 'Single Entry' : 'Double Entry'} (Ctrl+H)`}
                  className="w-full rounded-[2px] border border-[var(--sa-navy)] bg-[var(--sa-navy)] text-white py-1.5 px-0.5 flex items-center justify-center font-mono text-[10px] font-bold cursor-pointer"
                >
                  {entryMode === 'single' ? 'SGL' : 'DBL'}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => switchEntryMode('single')}
                    title="Single Entry Mode (Ctrl+H)"
                    className={`w-full rounded-[2px] border px-2 py-1 text-left text-[12px] cursor-pointer flex items-center justify-between gap-1 ${
                      entryMode === 'single'
                        ? 'bg-[var(--sa-navy)] border-[var(--sa-navy)] text-white font-bold'
                        : 'bg-[var(--sa-surface)] border-[var(--sa-border)] text-[var(--sa-text)] hover:bg-[var(--sa-select-bg)]'
                    }`}
                  >
                    <span className="truncate">Single Entry</span>
                    {entryMode === 'single' && <span className="text-[10px] text-teal-200 font-mono">●</span>}
                  </button>
                  <button
                    type="button"
                    onClick={() => switchEntryMode('double')}
                    title="Double Entry Mode (Ctrl+H)"
                    className={`w-full rounded-[2px] border px-2 py-1 text-left text-[12px] cursor-pointer flex items-center justify-between gap-1 ${
                      entryMode === 'double'
                        ? 'bg-[var(--sa-navy)] border-[var(--sa-navy)] text-white font-bold'
                        : 'bg-[var(--sa-surface)] border-[var(--sa-border)] text-[var(--sa-text)] hover:bg-[var(--sa-select-bg)]'
                    }`}
                  >
                    <span className="truncate">Double Entry</span>
                    {entryMode === 'double' && <span className="text-[10px] text-teal-200 font-mono">●</span>}
                  </button>
                </>
              )
            ) : railCollapsed ? (
              <div
                title="Voucher Mode: Double Entry"
                className="w-full rounded-[2px] border border-[var(--sa-navy)] bg-[var(--sa-navy)] text-white py-1.5 px-0.5 flex items-center justify-center font-mono text-[10px] font-bold"
              >
                DBL
              </div>
            ) : (
              <div className="w-full rounded-[2px] border border-[var(--sa-navy)] bg-[var(--sa-navy)] text-white px-2 py-1 text-[12px] font-bold flex items-center justify-between gap-1">
                <span className="truncate">Double Entry</span>
                <span className="text-[10px] text-teal-200 font-mono">●</span>
              </div>
            )}
          </div>

          <div className="my-1.5 border-t border-[var(--sa-border)]" />

          <button
            type="button"
            onClick={() => setIsOptional((v) => !v)}
            title="Toggle Optional Draft"
            className={`w-full rounded-[2px] border text-left cursor-pointer flex items-center ${
              railCollapsed ? 'justify-center py-1.5 px-0.5' : 'justify-between gap-1 px-2 py-1'
            } ${
              isOptional
                ? 'bg-[var(--sa-navy)] border-[var(--sa-navy)] text-white font-semibold'
                : 'border-[var(--sa-border)] bg-[var(--sa-surface)] hover:bg-[var(--sa-select-bg)]'
            }`}
          >
            <span className={`font-mono text-[10.5px] font-bold ${isOptional ? 'text-teal-200' : 'text-[var(--sa-accent-text)]'}`}>
              Drf
            </span>
            {!railCollapsed && <span className="text-[12px] truncate">{isOptional ? 'Optional ✓' : 'Optional'}</span>}
          </button>

          <button
            type="button"
            onClick={() => setShowExtraCols((v) => !v)}
            title="Toggle Extra Columns"
            className={`w-full rounded-[2px] border border-[var(--sa-border)] bg-[var(--sa-surface)] hover:bg-[var(--sa-select-bg)] text-left cursor-pointer flex items-center ${
              railCollapsed ? 'justify-center py-1.5 px-0.5' : 'justify-between gap-1 px-2 py-1'
            }`}
          >
            <span className="font-mono text-[10.5px] font-bold text-[var(--sa-accent-text)]">Col</span>
            {!railCollapsed && (
              <span className="text-[12px] font-medium truncate">
                {showExtraCols ? 'Hide Extra' : 'More Cols'}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setShowMoreDetails(true)}
            title="Additional Document Details"
            className={`w-full rounded-[2px] border border-[var(--sa-border)] bg-[var(--sa-surface)] hover:bg-[var(--sa-select-bg)] text-left cursor-pointer flex items-center ${
              railCollapsed ? 'justify-center py-1.5 px-0.5' : 'justify-between gap-1 px-2 py-1'
            }`}
          >
            <span className="font-mono text-[10.5px] font-bold text-[var(--sa-accent-text)]">Dtl</span>
            {!railCollapsed && <span className="text-[12px] font-medium truncate">More Details</span>}
          </button>
        </div>

        {onOpenSettings && (
          <div className="p-1.5 border-t border-[var(--sa-border)] shrink-0">
            <button
              type="button"
              onClick={onOpenSettings}
              title="Settings & Preferences (F12)"
              className={`w-full rounded-[2px] border border-[var(--sa-border)] bg-[var(--sa-surface)] hover:bg-[var(--sa-select-bg)] text-left cursor-pointer flex items-center ${
                railCollapsed ? 'justify-center py-1.5 px-0.5' : 'justify-between gap-1 px-2 py-1'
              }`}
            >
              <span className="font-mono text-[10.5px] font-bold text-[var(--sa-accent-text)]">F12</span>
              {!railCollapsed && <span className="text-[12px] font-medium truncate">Settings</span>}
            </button>
          </div>
        )}
      </aside>

      {/* Right-click Grid Row Context Menu */}
      {rowMenu && (
        <DesktopContextMenu
          x={rowMenu.x}
          y={rowMenu.y}
          items={buildRowContextMenuItems()}
          onClose={() => setRowMenu(null)}
        />
      )}

      {/* More Details Modal */}
      {showMoreDetails && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 no-print">
          <div className="sa-classic-sheet sa-classic-sheet-sm shadow-xl overflow-hidden">
            <div className="sa-classic-titlebar">
              <span className="sa-classic-title text-[14px]">Additional Document Details</span>
              <button
                type="button"
                onClick={() => setShowMoreDetails(false)}
                className="p-1 rounded-[2px] opacity-80 hover:opacity-100 cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 text-[13px]">
              <div className="sa-form-row">
                <label className="sa-form-label">Payment Terms</label>
                <input
                  className="sa-input w-full"
                  placeholder="e.g. Immediate / Net 30"
                  value={paymentTerms}
                  onChange={(e) => setPaymentTerms(e.target.value)}
                />
              </div>
              <div className="sa-form-row">
                <label className="sa-form-label">Additional Charges</label>
                <input
                  className="sa-input w-40 font-mono text-right"
                  value={additionalCharges}
                  onChange={(e) => setAdditionalCharges(e.target.value)}
                />
              </div>
              {mode === 'inventory' && (
                <>
                  <div className="sa-classic-group-title mt-4">Dispatch &amp; Tax Options</div>
                  <div className="sa-form-row">
                    <label className="sa-form-label">Billing Address</label>
                    <input
                      className="sa-input w-full"
                      value={billingAddress}
                      onChange={(e) => setBillingAddress(e.target.value)}
                    />
                  </div>
                  <div className="sa-form-row">
                    <label className="sa-form-label">Shipping Address</label>
                    <input
                      className="sa-input w-full"
                      value={shippingAddress}
                      onChange={(e) => setShippingAddress(e.target.value)}
                    />
                  </div>
                  <div className="mt-3 pt-2.5 border-t border-[var(--sa-border)] flex flex-wrap items-center gap-5 text-[13px]">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={reverseCharge}
                        onChange={(e) => setReverseCharge(e.target.checked)}
                        className="w-4 h-4 accent-[var(--sa-accent)]"
                      />
                      <span>Reverse Charge Applicable (RCM)</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={autoRoundOff}
                        onChange={(e) => setAutoRoundOff(e.target.checked)}
                        className="w-4 h-4 accent-[var(--sa-accent)]"
                      />
                      <span>Auto Round Off</span>
                    </label>
                  </div>
                </>
              )}
            </div>
            <div className="sa-classic-footer">
              <span className="text-[12px] text-[var(--sa-muted)]">Applies to current voucher</span>
              <button type="button" onClick={() => setShowMoreDetails(false)} className="sa-btn-primary">
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Classic Desktop Ledger Selection Popup */}
      <LedgerPickerModal
        open={ledgerPicker !== null}
        title={
          ledgerPicker?.target === 'singleHeader'
            ? 'Select Cash / Bank Account'
            : ledgerPicker?.target === 'party'
              ? 'Select Party Account'
              : 'Select Ledger Account'
        }
        company={company}
        ledgers={dataset.ledgers}
        groups={dataset.groups}
        balanceMap={ledgerBalanceMap}
        selectedLedgerId={
          ledgerPicker?.target === 'party'
            ? partyLedgerId
            : ledgerPicker?.target === 'singleHeader'
              ? singleAccountId
              : ledgerPicker?.target === 'singleRow'
                ? singleLines[ledgerPicker.rowIdx ?? 0]?.ledgerId
                : ledgerPicker?.target === 'doubleRow'
                  ? entries[ledgerPicker.rowIdx ?? 0]?.ledgerId
                  : undefined
        }
        onSelect={(ledger) => {
          if (!ledgerPicker) return;
          const t = ledgerPicker;
          if (t.target === 'party') {
            handlePartyChange(ledger.id);
            scheduleVoucherFocus(
              mode === 'inventory'
                ? '[data-inv-item="0"]'
                : isAccountingInvoiceActive
                  ? '[data-se-ledger="0"]'
                  : '[data-de-ledger="0"]'
            );
          } else if (t.target === 'singleHeader') {
            setSingleAccountId(ledger.id);
            scheduleVoucherFocus('[data-se-ledger="0"]');
          } else if (t.target === 'singleRow') {
            const rIdx = t.rowIdx ?? activeSingleIdx;
            setSingleLines((prev) =>
              prev.map((r, i) => (i === rIdx ? { ...r, ledgerId: ledger.id } : r))
            );
            scheduleVoucherFocus(`[data-se-end="${rIdx}"]`);
          } else {
            const rIdx = t.rowIdx ?? activeEntryIdx;
            setEntries((prev) =>
              prev.map((r, i) => (i === rIdx ? { ...r, ledgerId: ledger.id } : r))
            );
            scheduleVoucherFocus(`[data-de-end="${rIdx}"]`);
          }
          setLedgerPicker(null);
        }}
        onCreateNew={(initialName) => {
          const target = ledgerPicker;
          setLedgerPicker(null);
          if (target?.target === 'singleRow' && target.rowIdx !== undefined) {
            setActiveSection('accounting');
            setActiveSingleIdx(target.rowIdx);
            openQuickLedgerModal(initialName ? { name: initialName } : {}, {
              kind: 'singleRow',
              rowIdx: target.rowIdx,
            });
          } else if (target?.target === 'doubleRow' && target.rowIdx !== undefined) {
            setActiveSection('accounting');
            setActiveEntryIdx(target.rowIdx);
            openQuickLedgerModal(initialName ? { name: initialName } : {}, {
              kind: 'doubleRow',
              rowIdx: target.rowIdx,
            });
          } else if (target?.target === 'singleHeader' || target?.target === 'party') {
            setActiveSection('party');
            openQuickLedgerModal(initialName ? { name: initialName } : {}, { kind: target.target });
          } else {
            openQuickLedgerModal(initialName ? { name: initialName } : {});
          }
        }}
        onClose={() => {
          const t = ledgerPicker;
          setLedgerPicker(null);
          if (t?.target === 'singleRow') {
            scheduleVoucherFocus(`[data-se-ledger="${t.rowIdx ?? activeSingleIdx}"]`);
          } else if (t?.target === 'doubleRow') {
            scheduleVoucherFocus(`[data-de-ledger="${t.rowIdx ?? activeEntryIdx}"]`);
          } else {
            scheduleVoucherFocus(
              mode === 'inventory' || isFlatParticularsTable ? '[data-vch-party="true"]' : '[data-de-ledger="0"]'
            );
          }
        }}
      />

      {/* TallyPrime-style Agst Ref Pending Bills Popup */}
      <PendingBillsModal
        open={billPicker !== null}
        company={company}
        ledger={billPickerLedger}
        pendingBills={billPicker ? pendingBillsByLedger.get(billPicker.ledgerId) || [] : []}
        alreadyAllocated={billPickerAlreadyAllocated}
        currentBillRef={activeBillPickerRow?.billRefName || ''}
        currentAmountPaise={activeBillPickerRow ? toMinor(activeBillPickerRow.amount) : 0}
        onApply={applySelectedBills}
        onClose={() => {
          const prev = billPicker;
          setBillPicker(null);
          if (prev) {
            scheduleVoucherFocus(
              prev.table === 'single' ? `[data-se-end="${prev.rowIdx}"]` : `[data-de-end="${prev.rowIdx}"]`
            );
          }
        }}
      />

      {/* Quick Ledger Create/Alter Modal */}
      {quickLedgerModal !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 no-print">
          <div className="w-full max-w-4xl max-h-[90vh] overflow-auto rounded-[3px] border border-[var(--sa-border-strong)] bg-[var(--sa-bg)] shadow-xl">
            <LedgerForm
              initial={quickLedgerModal}
              company={company}
              groups={dataset.groups}
              tdsSections={dataset.tdsSections}
              onSave={async (data, label) => {
                const newId = await onQuickSaveLedger(data, label);
                const t = quickLedgerTargetRef.current;
                if (t.kind === 'party' && mode === 'inventory') {
                  handlePartyChange(newId);
                  setActiveSection('inventory');
                  setActiveInvIdx(0);
                  scheduleVoucherFocus('[data-inv-item="0"]');
                } else if (t.kind === 'party' && isAccountingInvoiceActive) {
                  handlePartyChange(newId);
                  setActiveSection('accounting');
                  setActiveSingleIdx(0);
                  scheduleVoucherFocus('[data-se-ledger="0"]');
                } else if (t.kind === 'singleHeader' || (isSingleEntryActive && !singleAccountId)) {
                  setSingleAccountId(newId);
                  setActiveSection('accounting');
                  setActiveSingleIdx(0);
                  scheduleVoucherFocus('[data-se-ledger="0"]');
                } else if (t.kind === 'singleRow' && isFlatParticularsTable) {
                  const rIdx = t.rowIdx ?? activeSingleIdx;
                  setSingleLines((prev) =>
                    prev.map((r, i) => (i === rIdx ? { ...r, ledgerId: newId } : r))
                  );
                  setActiveSection('accounting');
                  setActiveSingleIdx(rIdx);
                  scheduleVoucherFocus(`[data-se-end="${rIdx}"]`);
                } else if (t.kind === 'party' && !isFlatParticularsTable) {
                  handlePartyChange(newId);
                  setActiveSection('accounting');
                  setActiveEntryIdx(0);
                  scheduleVoucherFocus('[data-de-ledger="0"]');
                } else if (mode === 'accounting') {
                  const rIdx = t.rowIdx ?? activeEntryIdx;
                  setEntries((prev) =>
                    prev.map((r, i) => (i === rIdx ? { ...r, ledgerId: newId } : r))
                  );
                  setActiveSection('accounting');
                  setActiveEntryIdx(rIdx);
                  scheduleVoucherFocus(`[data-de-end="${rIdx}"]`);
                } else if (!partyLedgerId && mode === 'inventory') {
                  handlePartyChange(newId);
                  scheduleVoucherFocus('[data-inv-item="0"]');
                }
                setSavedNotice(`${quickLedgerModal.id ? 'Updated' : 'Created'} ledger "${label}".`);
                setQuickLedgerModal(null);
              }}
              onCancel={() => {
                const t = quickLedgerTargetRef.current;
                setQuickLedgerModal(null);
                if (t.kind === 'singleRow') {
                  scheduleVoucherFocus(`[data-se-ledger="${t.rowIdx ?? activeSingleIdx}"]`);
                } else if (t.kind === 'doubleRow') {
                  scheduleVoucherFocus(`[data-de-ledger="${t.rowIdx ?? activeEntryIdx}"]`);
                } else {
                  scheduleVoucherFocus(
                    mode === 'inventory' || isFlatParticularsTable ? '[data-vch-party="true"]' : '[data-de-ledger="0"]'
                  );
                }
              }}
            />
          </div>
        </div>
      )}

      {/* Quick Stock Item Create/Alter Modal */}
      {quickStockItemModal !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 no-print">
          <div className="w-full max-w-4xl max-h-[90vh] overflow-auto rounded-[3px] border border-[var(--sa-border-strong)] bg-[var(--sa-bg)] shadow-xl">
            <StockItemForm
              initial={quickStockItemModal.item}
              company={company}
              dataset={dataset}
              onQuickSaveMaster={onQuickSaveMaster}
              onSave={async (data, label) => {
                const isEdit = Boolean(quickStockItemModal.item.id);
                const rowIdx = quickStockItemModal.rowIndex;
                const savedId = await onQuickSaveStockItem(data, label);
                const ratePaise = isZeroValue
                  ? 0
                  : isPurchaseSide
                    ? Number(data.purchaseRatePaise || 0)
                    : Number(data.salesRatePaise || 0);
                setInvLines((prev) =>
                  prev.map((r, i) => {
                    if (i !== rowIdx) return r;
                    if (isEdit) {
                      return {
                        ...r,
                        stockItemId: savedId,
                        gstRate: String(data.gstRate ?? r.gstRate),
                        cessRate: String(data.cessRate ?? r.cessRate),
                        rate: !r.rate || Number(r.rate) === 0 ? (ratePaise ? String(fromMinor(ratePaise)) : r.rate) : r.rate,
                      };
                    }
                    return {
                      ...r,
                      stockItemId: savedId,
                      rate: ratePaise ? String(fromMinor(ratePaise)) : r.rate,
                      gstRate: String(data.gstRate ?? r.gstRate),
                      cessRate: String(data.cessRate ?? 0),
                      batchNo: String(data.batchNo || r.batchNo),
                      godownId: String(data.godownId || r.godownId),
                    };
                  })
                );
                setActiveSection('inventory');
                setActiveInvIdx(rowIdx);
                setSavedNotice(`${isEdit ? 'Updated' : 'Created'} stock item "${label}".`);
                scheduleVoucherFocus(`[data-inv-qty="${rowIdx}"]`);
                setQuickStockItemModal(null);
              }}
              onCancel={() => {
                const rowIdx = quickStockItemModal.rowIndex;
                setQuickStockItemModal(null);
                scheduleVoucherFocus(`[data-inv-item="${rowIdx}"]`);
              }}
            />
          </div>
        </div>
      )}

      {/* Quick Godown Create Modal */}
      {quickGodownModal && onQuickSaveMaster && (
        <QuickGodownModal
          existingGodowns={availableGodowns}
          onSave={async (payload, label) => {
            const savedId = await onQuickSaveMaster('godowns', payload, label);
            setLocalGodowns((prev) => [
              ...prev,
              { id: savedId, name: String(payload.name || label), address: String(payload.address || '') },
            ]);
            applyHeaderGodown(savedId);
            setSavedNotice(`Created godown "${label}" and applied to this voucher.`);
            scheduleVoucherFocus(`[data-inv-item="${activeInvIdx}"]`);
            setQuickGodownModal(false);
          }}
          onClose={() => {
            setQuickGodownModal(false);
            scheduleVoucherFocus('#vch-godown-select');
          }}
        />
      )}

      {/* Direct Print Fallback */}
      {!showPrintModal && (
        <div className="print-only print-surface">{printableBody}</div>
      )}

      {/* Print Preview Modal */}
      {showPrintModal && (
        <div className="print-modal-backdrop fixed inset-0 z-50 bg-slate-950/55 flex items-center justify-center p-4">
          <div className="w-full max-w-4xl max-h-[92vh] overflow-auto rounded-[3px] border border-[var(--sa-border-strong)] bg-white print-surface shadow-2xl">
            <div className="bg-[var(--sa-surface)] text-[var(--sa-text)] border-b border-[var(--sa-border)] px-4 py-3 text-sm flex flex-wrap justify-between items-center gap-3 no-print">
              <div className="flex items-center gap-3">
                <span className="font-display font-bold text-base">
                  Print Preview · {voucherType} #{voucherNo || preview.nextNo}
                </span>
                <div className="inline-flex rounded-[3px] border border-[var(--sa-border-strong)] overflow-hidden">
                  <button
                    type="button"
                    onClick={() => changePrintFormat('simple')}
                    className={`px-3 py-1 text-sm font-medium cursor-pointer ${
                      printFormat === 'simple'
                        ? 'bg-[var(--sa-navy)] text-white'
                        : 'bg-[var(--sa-surface-alt)] text-[var(--sa-text)]'
                    }`}
                  >
                    Simple
                  </button>
                  <button
                    type="button"
                    onClick={() => changePrintFormat('professional')}
                    className={`px-3 py-1 text-sm font-medium border-l border-[var(--sa-border-strong)] cursor-pointer ${
                      printFormat === 'professional'
                        ? 'bg-[var(--sa-navy)] text-white'
                        : 'bg-[var(--sa-surface-alt)] text-[var(--sa-text)]'
                    }`}
                  >
                    Professional
                  </button>
                  <button
                    type="button"
                    onClick={() => changePrintFormat('thermal80')}
                    className={`px-3 py-1 text-sm font-medium border-l border-[var(--sa-border-strong)] cursor-pointer ${
                      printFormat === 'thermal80'
                        ? 'bg-[var(--sa-navy)] text-white'
                        : 'bg-[var(--sa-surface-alt)] text-[var(--sa-text)]'
                    }`}
                  >
                    POS 80mm
                  </button>
                  <button
                    type="button"
                    onClick={() => changePrintFormat('thermal58')}
                    className={`px-3 py-1 text-sm font-medium border-l border-[var(--sa-border-strong)] cursor-pointer ${
                      printFormat === 'thermal58'
                        ? 'bg-[var(--sa-navy)] text-white'
                        : 'bg-[var(--sa-surface-alt)] text-[var(--sa-text)]'
                    }`}
                  >
                    POS 58mm
                  </button>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <a
                  href={buildWhatsAppUrl(
                    selectedParty?.mobile,
                    invoiceShareText,
                    cashflowSettings.countryCode
                  )}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="sa-btn text-emerald-700 dark:text-emerald-400"
                  title="Share on WhatsApp"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>WhatsApp</span>
                </a>
                <a
                  href={buildMailtoUrl(
                    selectedParty?.email,
                    `${voucherType} #${activeDocNo} — ${company.name}`,
                    invoiceShareText
                  )}
                  className="sa-btn"
                  title="Share via Email"
                >
                  <Mail className="w-3.5 h-3.5" />
                  <span>Email</span>
                </a>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(invoiceShareText);
                  }}
                  className="sa-btn"
                  title="Copy invoice message"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
                <button type="button" onClick={handlePrintVoucher} className="sa-btn-primary">
                  Print / Save PDF
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadPrintableHtml(
                      printSheetRef.current,
                      `${company.name} - ${voucherType} #${voucherNo || preview.nextNo}`,
                      `${voucherType}_${printFormat}_${voucherNo || preview.nextNo}`,
                      {
                        thermalWidth:
                          printFormat === 'thermal58'
                            ? '58mm'
                            : printFormat === 'thermal80'
                            ? '80mm'
                            : undefined,
                      }
                    )
                  }
                  className="sa-btn"
                >
                  Save HTML
                </button>
                <button type="button" onClick={() => setShowPrintModal(false)} className="sa-btn">
                  Close
                </button>
              </div>
            </div>
            {printableBody}
          </div>
        </div>
      )}

      {confirmDelete && editingVoucher && (
        <SmartConfirmDialog
          title="Delete Transaction"
          message={`Delete ${editingVoucher.voucherType} #${editingVoucher.voucherNo}? This will reverse its accounting and inventory impact.`}
          confirmLabel="Delete"
          danger
          onConfirm={async () => {
            setConfirmDelete(false);
            onDirtyChange?.(false);
            await onDeleteVoucher(editingVoucher);
            onBack();
          }}
          onCancel={() => setConfirmDelete(false)}
        />
      )}

      {confirmDiscard && (
        <SmartConfirmDialog
          title="Discard Unsaved Transaction"
          message="You have unsaved changes in this voucher. Close without saving?"
          confirmLabel="Discard Changes"
          danger
          onConfirm={() => {
            setConfirmDiscard(false);
            onDirtyChange?.(false);
            onBack();
          }}
          onCancel={() => setConfirmDiscard(false)}
        />
      )}
    </div>
  );
}

function QuickGodownModal({
  existingGodowns,
  onSave,
  onClose,
}: {
  existingGodowns: { id: string; name: string }[];
  onSave: (payload: Record<string, unknown>, label: string) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const boxRef = useRef<HTMLDivElement>(null);

  const handleSave = async () => {
    if (savingRef.current) return;
    setError('');
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Godown name is required.');
      return;
    }
    if (existingGodowns.some((g) => g.name.trim().toLowerCase() === trimmed.toLowerCase())) {
      setError(`Godown "${trimmed}" already exists.`);
      return;
    }
    savingRef.current = true;
    setSaving(true);
    try {
      const id = makeSafeId('gdw');
      await onSave({ id, name: trimmed, address: address.trim() }, trimmed);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to create godown.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if ((e.ctrlKey || e.metaKey) && !e.altKey && (matchesCharKey(e, 's') || matchesCharKey(e, 'a'))) {
        e.preventDefault();
        e.stopPropagation();
        void handleSave();
      } else if (e.key === 'Enter' && boxRef.current?.contains(e.target as Node)) {
        const target = e.target as HTMLElement;
        if (target.tagName === 'BUTTON') return;
        e.preventDefault();
        e.stopPropagation();
        void handleSave();
      }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  });

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/55 p-4 no-print"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={boxRef}
        className="w-full max-w-md rounded-[3px] border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-[var(--sa-navy)] text-white px-4 py-2.5 flex items-center justify-between">
          <div>
            <div className="text-[13.5px] font-bold tracking-tight">Quick Create Godown</div>
            <div className="text-[11px] text-white/75">Creates warehouse &amp; applies to this voucher</div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-white/80 hover:text-white text-xs px-2 py-0.5 rounded-[2px] border border-white/25"
          >
            Esc
          </button>
        </div>

        <div className="p-4 space-y-3">
          {error && (
            <div className="px-2.5 py-1.5 rounded-[2px] bg-red-50 dark:bg-red-950/40 border border-red-300 dark:border-red-800 text-[12.5px] text-red-700 dark:text-red-300">
              {error}
            </div>
          )}
          <div className="sa-form-row">
            <span className="sa-form-label">Godown Name *</span>
            <input
              autoFocus
              className="sa-input w-full font-semibold"
              placeholder="e.g. Shop Floor, Warehouse 2, Surat Depot"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="sa-form-row">
            <span className="sa-form-label">Address</span>
            <input
              className="sa-input w-full"
              placeholder="Optional location / address"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
            />
          </div>
        </div>

        <div className="px-4 py-2.5 bg-[var(--sa-surface-alt)] border-t border-[var(--sa-border)] flex items-center justify-end gap-2">
          <span className="mr-auto text-[11.5px] text-[var(--sa-muted)]">Enter / Ctrl+S: Save</span>
          <button type="button" onClick={onClose} className="sa-btn">
            Cancel
          </button>
          <button type="button" disabled={saving} onClick={() => void handleSave()} className="sa-btn-primary">
            {saving ? 'Saving...' : 'Create & Select'}
          </button>
        </div>
      </div>
    </div>
  );
}
