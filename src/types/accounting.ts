import type { Timestamp } from 'firebase/firestore';

export type DrCr = 'Dr' | 'Cr';
export type UserRole = 'admin' | 'accountant' | 'staff';
export type ClassicTheme = 'classic-cream' | 'classic-slate' | 'classic-green';

export type NatureOfGroup = 'Assets' | 'Liabilities' | 'Income' | 'Expenses';

export type VoucherKind =
  | 'Contra'
  | 'Payment'
  | 'Receipt'
  | 'Journal'
  | 'Sales'
  | 'Purchase'
  | 'Credit Note'
  | 'Debit Note'
  | 'Reversing Journal'
  | 'Memorandum'
  | 'Optional'
  | 'Delivery Note'
  | 'Receipt Note'
  | 'Sales Order'
  | 'Purchase Order'
  | 'Stock Journal'
  | 'Physical Stock'
  | 'Material In'
  | 'Material Out'
  | 'Rejections In'
  | 'Rejections Out'
  | 'Payroll';

export type InvoiceMode = 'accounting' | 'inventory';
export type EntryMode = 'single' | 'double';
export type SupplyType =
  | 'Local'
  | 'Interstate'
  | 'VAT'
  | 'Excise'
  | 'Service Tax'
  | 'Exempt'
  | 'Nil Rated'
  | 'Zero Rated'
  | 'Export';
export type BillRefType = 'New Ref' | 'Agst Ref' | 'Advance' | 'On Account';

export interface BaseRecord {
  id: string;
  companyId: string;
  createdBy: string;
  createdAt?: Timestamp | string;
  updatedAt?: Timestamp | string;
}

export interface Company {
  id: string;
  ownerId: string;
  memberUids: string[];
  name: string;
  mailingName?: string;
  address?: string;
  city?: string;
  state?: string;
  country?: string;
  pinCode?: string;
  phone?: string;
  email?: string;
  gstin?: string;
  pan?: string;
  fyStart: string; // YYYY-MM-DD
  fyEnd: string;   // YYYY-MM-DD
  booksBegin: string;
  currencySymbol: string;
  decimalPlaces: number;
  dateFormat?: string;
  voucherNumbering?: 'automatic' | 'manual';
  gstEnabled?: boolean;
  inventoryEnabled?: boolean;
  payrollEnabled?: boolean;
  tdsEnabled?: boolean;
  billWiseEnabled?: boolean;
  costCenterEnabled?: boolean;
  maintainAccounts?: boolean;
  interestCalcEnabled?: boolean;
  integrateAccountsInventory?: boolean;
  priceLevelsEnabled?: boolean;
  batchesEnabled?: boolean;
  batchExpiryEnabled?: boolean;
  jobOrderEnabled?: boolean;
  costTrackingEnabled?: boolean;
  jobCostingEnabled?: boolean;
  discountColumnEnabled?: boolean;
  actualBilledQtyEnabled?: boolean;
  tcsEnabled?: boolean;
  vatEnabled?: boolean;
  exciseEnabled?: boolean;
  serviceTaxEnabled?: boolean;
  browserReportsEnabled?: boolean;
  remoteSyncEnabled?: boolean;
  payrollStatutoryEnabled?: boolean;
  paymentRequestEnabled?: boolean;
  multipleAddressEnabled?: boolean;
  markModifiedVouchers?: boolean;
  theme?: ClassicTheme;
  logoText?: string;
  logoDataUrl?: string;
  securityEnabled?: boolean;
  securityId?: string;
  securityPasswordHash?: string;
  securitySalt?: string;
  gstRates?: number[];
  voucherPrefixes?: Record<string, string>;
  seeded?: boolean;
  createdAt?: Timestamp | string;
  updatedAt?: Timestamp | string;
}

export interface CompanyMember {
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  canCreateVoucher: boolean;
  canAlterVoucher: boolean;
  canDeleteVoucher: boolean;
  canViewReports: boolean;
  createdAt?: Timestamp | string;
  updatedAt?: Timestamp | string;
}

export interface AccountGroup extends BaseRecord {
  name: string;
  alias?: string;
  parentGroupId: string; // '' for primary
  parentGroupName: string;
  nature: NatureOfGroup;
  affectsGrossProfit: boolean;
  isPrimary?: boolean;
  isReserved?: boolean;
}

export interface Ledger extends BaseRecord {
  name: string;
  alias?: string;
  underGroupId: string;
  underGroupName: string;
  openingBalancePaise: number; // always positive minor units
  openingBalanceType: DrCr;
  mailingName?: string;
  address?: string;
  state?: string;
  country?: string;
  pinCode?: string;
  gstRegType?: 'Regular' | 'Composition' | 'Unregistered' | 'Consumer' | 'Overseas';
  gstin?: string;
  pan?: string;
  email?: string;
  mobile?: string;
  bankName?: string;
  bankAccountNo?: string;
  bankIfsc?: string;
  bankBranch?: string;
  billWiseEnabled?: boolean;
  creditLimitPaise?: number;
  creditPeriodDays?: number;
  tdsApplicable?: boolean;
  tdsSectionId?: string;
  gstApplicable?: boolean;
  gstRate?: number;
  hsnSac?: string;
  costCenterApplicable?: boolean;
  chequeBooks?: ChequeBookRange[];
}

export interface CancelledChequeLeaf {
  chequeNo: string;
  reason?: string;
  date?: string;
}

export interface ChequeBookRange {
  id: string;
  bookName?: string;
  fromNumber: string;
  toNumber: string;
  receivedDate?: string;
  active?: boolean;
  cancelledCheques?: CancelledChequeLeaf[];
}

export interface VoucherTypeConfig extends BaseRecord {
  name: string;
  baseType: VoucherKind;
  abbreviation: string;
  numberingMethod: 'automatic' | 'manual';
  prefix: string;
  nextNumber: number;
  active: boolean;
}

export interface VoucherEntryLine {
  ledgerId: string;
  ledgerName: string;
  drCr: DrCr;
  amountPaise: number;
  costCentreId?: string;
  costCentreName?: string;
  billRefType?: BillRefType;
  billRefName?: string;
  billDueDate?: string;
  tdsSectionId?: string;
  tdsRate?: number;
  tdsAmountPaise?: number;
  chequeNo?: string;
  chequeDate?: string;
  bankDate?: string;
  narration?: string;
}

export interface InventoryLine {
  stockItemId: string;
  stockItemName: string;
  barcode?: string;
  hsnSac?: string;
  godownId?: string;
  godownName?: string;
  batchNo?: string;
  mfgDate?: string;
  expiryDate?: string;
  quantity: number;
  unitSymbol: string;
  ratePaise: number;
  discountPercent: number;
  taxablePaise: number;
  gstRate: number;
  gstInclusive?: boolean;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  cessPaise?: number;
  vatPaise?: number;
  excisePaise?: number;
  serviceTaxPaise?: number;
  totalPaise: number;
  direction: 'in' | 'out';
  bookQty?: number;
  physicalQty?: number;
}

export interface Voucher extends BaseRecord {
  voucherType: VoucherKind;
  voucherNo: string;
  date: string; // YYYY-MM-DD
  referenceNo?: string;
  referenceDate?: string;
  mode: InvoiceMode;
  entryMode?: EntryMode;
  partyLedgerId?: string;
  partyLedgerName?: string;
  partyGstin?: string;
  billingAddress?: string;
  shippingAddress?: string;
  orderReference?: string;
  paymentTerms?: string;
  supplyType?: SupplyType;
  reverseCharge?: boolean;
  priceLevel?: string;
  isCancelled?: boolean;
  isOptional?: boolean;
  entries: VoucherEntryLine[];
  inventoryLines?: InventoryLine[];
  additionalChargesPaise?: number;
  roundOffPaise?: number;
  totalDebitPaise: number;
  totalCreditPaise: number;
  taxableTotalPaise?: number;
  cgstTotalPaise?: number;
  sgstTotalPaise?: number;
  igstTotalPaise?: number;
  cessTotalPaise?: number;
  vatTotalPaise?: number;
  exciseTotalPaise?: number;
  serviceTaxTotalPaise?: number;
  narration?: string;
  reconciledBankDate?: string;
  revision?: number;
  // GST E-Invoice & E-Way Bill compliance metadata
  irn?: string;
  ackNo?: string;
  ackDate?: string;
  signedQrCode?: string;
  ewbNo?: string;
  ewbDate?: string;
  ewbValidTill?: string;
  transporterName?: string;
  transporterId?: string;
  vehicleNo?: string;
  transportMode?: 'Road' | 'Rail' | 'Air' | 'Ship';
  distanceKm?: number;
  placeOfSupply?: string;
  // Multi-currency voucher billing metadata
  currencyCode?: string;
  currencySymbol?: string;
  exchangeRate?: number;
  foreignAmount?: number;
  // Zero-value transaction metadata (free samples, warranty replacements, etc.)
  isZeroValue?: boolean;
  zeroValueReason?: string;
}

export interface StockGroup extends BaseRecord {
  name: string;
  parentGroupId?: string;
  parentGroupName?: string;
}

export interface StockCategory extends BaseRecord {
  name: string;
  parentCategoryName?: string;
}

export interface UnitOfMeasure extends BaseRecord {
  symbol: string;
  formalName: string;
  decimalPlaces: number;
  unitKind?: 'inventory' | 'payroll';
  compoundFirst?: string;
  compoundBase?: string;
  compoundRatio?: number;
}

export interface Godown extends BaseRecord {
  name: string;
  address?: string;
}

export interface BomComponent {
  stockItemId: string;
  stockItemName: string;
  unitSymbol: string;
  qty: number;
  godownId?: string;
  ratePaise?: number;
}

export interface StockItem extends BaseRecord {
  name: string;
  alias?: string;
  sku?: string;
  barcode?: string;
  stockGroupId?: string;
  stockGroupName?: string;
  stockCategoryId?: string;
  stockCategoryName?: string;
  unitId?: string;
  unitSymbol: string;
  godownId?: string;
  godownName?: string;
  hsnCode?: string;
  gstRate: number;
  cessRate?: number;
  purchaseRatePaise: number;
  salesRatePaise: number;
  mrpPaise?: number;
  openingQty: number;
  openingRatePaise: number;
  openingValuePaise: number;
  reorderLevel?: number;
  minStock?: number;
  maxStock?: number;
  batchNo?: string;
  mfgDate?: string;
  expiryDate?: string;
  valuationMethod?: 'FIFO' | 'Weighted Average';
  bomEnabled?: boolean;
  bomName?: string;
  bomOutputQty?: number;
  bomComponents?: BomComponent[];
  // Standard Cost & Selling Price revision history (date-effective)
  standardCostHistory?: StandardRateEntry[];
  standardPriceHistory?: StandardRateEntry[];
}

export interface StandardRateEntry {
  effectiveFrom: string; // YYYY-MM-DD
  ratePaise: number;
  note?: string;
}

export interface CostCategory extends BaseRecord {
  name: string;
}

export interface CostCentre extends BaseRecord {
  name: string;
  categoryId?: string;
  categoryName?: string;
}

export interface CurrencyMaster extends BaseRecord {
  symbol: string;
  formalName: string;
  exchangeRate: number;
  decimalPlaces: number;
}

export interface PriceListSlab {
  fromQty: number;
  toQty?: number | null;
  ratePaise: number;
  discountPercent: number;
}

export interface PriceList extends BaseRecord {
  name: string;
  stockItemId: string;
  stockItemName: string;
  ratePaise: number;
  discountPercent: number;
  effectiveFrom: string;
  slabs?: PriceListSlab[];
}

export type PayHeadType =
  | 'Earnings'
  | 'Deductions'
  | 'Statutory'
  | 'Employer'
  | 'EmployerOther'
  | 'Bonus'
  | 'Gratuity'
  | 'LoansAndAdvances'
  | 'Reimbursements';

export type PayHeadCalcType =
  | 'Flat'
  | 'PercentOfBasic'
  | 'PercentOfBasicDA'
  | 'PercentOfGross'
  | 'Attendance'
  | 'Production'
  | 'UserDefined';

export interface PayHeadSlab {
  effectiveFrom: string;
  greaterThan: number;
  upto: number;
  slabType: 'Percentage' | 'Value';
  value: number;
}

export interface EmployeePayHeadLine {
  payHeadId: string;
  payHeadName: string;
  payslipName?: string;
  type: PayHeadType;
  calculationType: PayHeadCalcType;
  rateOrAmount: number;
  attendanceTypeName?: string;
  affectNetSalary?: boolean;
  roundingMethod?: 'Not Applicable' | 'Normal Rounding' | 'Upward Rounding' | 'Downward Rounding';
  roundingLimit?: number;
  slabs?: PayHeadSlab[];
}

export interface Employee extends BaseRecord {
  name: string;
  code: string;
  categoryName?: string;
  groupName: string;
  designation: string;
  dateOfJoining: string;
  location?: string;
  gender?: string;
  pan?: string;
  aadhaar?: string;
  uan?: string;
  esiNo?: string;
  bankAccountNo?: string;
  ifscCode?: string;
  basicSalaryPaise: number;
  daPaise?: number;
  hraPaise: number;
  allowancesPaise: number;
  pfRate: number;
  pfFixedPaise?: number;
  esiRate: number;
  esiFixedPaise?: number;
  ptPaise: number;
  ptRate?: number;
  tdsPaise: number;
  tdsRate?: number;
  salaryStructure?: EmployeePayHeadLine[];
}

export interface PayHead extends BaseRecord {
  name: string;
  alias?: string;
  type: PayHeadType;
  incomeType?: 'Fixed' | 'Variable';
  underGroupId?: string;
  underGroupName?: string;
  affectNetSalary?: boolean;
  payslipName?: string;
  useForGratuity?: boolean;
  incomeTaxDetails?: {
    enabled: boolean;
    taxability?: string;
    exemptionLimit?: number;
  };
  calculationType: PayHeadCalcType;
  defaultValue: number;
  attendanceTypeName?: string;
  calculationPeriod?: 'Days' | 'Fortnights' | 'Months' | 'Weeks';
  perDayBasis?: 'CalendarPeriod' | 'UserDefined';
  computeOn?:
    | 'OnSpecifiedFormula'
    | 'OnCurrentEarningsTotal'
    | 'OnCurrentDeductionsTotal'
    | 'OnCurrentSubTotal';
  formulaPayHeadNames?: string[];
  slabs?: PayHeadSlab[];
  roundingMethod?: 'Not Applicable' | 'Normal Rounding' | 'Upward Rounding' | 'Downward Rounding';
  roundingLimit?: number;
  openingBalancePaise?: number;
  openingBalanceType?: 'Dr' | 'Cr';
}

export interface PayrollCategory extends BaseRecord {
  name: string;
  kind?: 'category' | 'group';
  parentCategory?: string;
}

export interface AttendanceType extends BaseRecord {
  name: string;
  type: 'Present' | 'Leave with Pay' | 'Leave without Pay' | 'Overtime' | 'Production';
  unit?: string;
}

export interface PayrollRecord extends BaseRecord {
  employeeId: string;
  employeeName: string;
  month: string; // YYYY-MM
  voucherNo: string;
  date: string;
  daysPresent: number;
  totalDays: number;
  overtimeHours: number;
  basicPaise: number;
  daPaise?: number;
  hraPaise: number;
  allowancesPaise: number;
  overtimePaise: number;
  bonusPaise?: number;
  productionPayPaise?: number;
  grossPaise: number;
  pfPaise: number;
  esiPaise: number;
  ptPaise: number;
  tdsPaise: number;
  otherDeductionPaise: number;
  netPayPaise: number;
  payHeadLines?: { name: string; type: PayHeadType; amountPaise: number }[];
  paidVoucherNo?: string;
  paidDate?: string;
  paidBankLedgerName?: string;
}

export interface TdsSection extends BaseRecord {
  code: string; // e.g. 194C, 194J, 206C
  name: string;
  nature: 'TDS' | 'TCS';
  ratePercent: number;
  thresholdPaise: number;
}

export interface BankReconciliationEntry extends BaseRecord {
  bankLedgerId: string;
  bankLedgerName: string;
  voucherId?: string;
  voucherDate: string;
  bankDate: string;
  chequeNo?: string;
  reference?: string;
  particulars: string;
  drCr: DrCr;
  amountPaise: number;
  reconciled: boolean;
}

export interface BudgetMaster extends BaseRecord {
  name: string;
  periodStart: string;
  periodEnd: string;
  ledgerId: string;
  ledgerName: string;
  budgetAmountPaise: number;
  type: 'Expenses' | 'Income';
}

export interface AuditLog extends BaseRecord {
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  userEmail: string;
  userName: string;
  timestampIso: string;
}

export interface BackupMeta extends BaseRecord {
  fileName: string;
  voucherCount: number;
  ledgerCount: number;
  itemCount: number;
  timestampIso: string;
}

export interface CompanyDataset {
  groups: AccountGroup[];
  ledgers: Ledger[];
  voucherTypes: VoucherTypeConfig[];
  vouchers: Voucher[];
  stockGroups: StockGroup[];
  stockCategories: StockCategory[];
  units: UnitOfMeasure[];
  godowns: Godown[];
  stockItems: StockItem[];
  costCategories: CostCategory[];
  costCentres: CostCentre[];
  currencies: CurrencyMaster[];
  priceLists: PriceList[];
  employees: Employee[];
  payHeads: PayHead[];
  payrollCategories: PayrollCategory[];
  attendanceTypes: AttendanceType[];
  payrollRecords: PayrollRecord[];
  tdsSections: TdsSection[];
  bankReconciliations: BankReconciliationEntry[];
  budgets: BudgetMaster[];
  auditLogs: AuditLog[];
  backups: BackupMeta[];
  members: CompanyMember[];
}

export type ScreenId =
  | 'gateway'
  | 'dashboard'
  | 'companies'
  | 'company_form'
  | 'company_features'
  | 'company_config'
  | 'company_users'
  | 'masters_create'
  | 'masters_alter'
  | 'chart_of_accounts'
  | 'voucher_entry'
  | 'day_book'
  | 'report_balance_sheet'
  | 'report_pnl'
  | 'report_trial_balance'
  | 'report_group_summary'
  | 'report_ledger'
  | 'report_cash_bank'
  | 'report_register'
  | 'report_stock_summary'
  | 'report_stock_ledger'
  | 'report_outstanding'
  | 'report_ageing'
  | 'report_cash_flow'
  | 'report_funds_flow'
  | 'report_ratio'
  | 'report_cost_centre'
  | 'report_budget'
  | 'report_gst'
  | 'report_gstr2b'
  | 'einvoice_eway'
  | 'party_cashflow'
  | 'banking_cheques'
  | 'inventory_assets'
  | 'automation_tools'
  | 'report_tds'
  | 'report_vat'
  | 'report_excise'
  | 'report_service_tax'
  | 'report_payroll'
  | 'bank_reconciliation'
  | 'payroll_entry'
  | 'import_export'
  | 'backup_restore'
  | 'audit_logs'
  | 'exception_audit'
  | 'advanced_inventory'
  | 'power_reports'
  | 'statutory_utilities'
  | 'reports_hub'
  | 'settings';
