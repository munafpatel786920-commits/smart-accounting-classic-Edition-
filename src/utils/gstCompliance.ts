import * as XLSX from 'xlsx';
import QRCode from 'qrcode';
import type { Company, CompanyDataset, Ledger, Voucher } from '../types/accounting';
import { isPostingVoucher } from './accountingEngine';

export type ThermalWidth = '58mm' | '80mm';

export interface CompliancePrefs {
  upiId: string;
  upiPayeeName: string;
  upiNotePrefix: string;
  showUpiQrOnInvoice: boolean;
  thermalWidth: ThermalWidth;
  thermalFooterNote: string;
}

const PREFS_KEY = (companyId: string) => `sa_compliance_prefs_${companyId}`;

export function loadCompliancePrefs(company: Company | null): CompliancePrefs {
  const fallback: CompliancePrefs = {
    upiId: '',
    upiPayeeName: company?.mailingName || company?.name || '',
    upiNotePrefix: 'Inv',
    showUpiQrOnInvoice: true,
    thermalWidth: '80mm',
    thermalFooterNote: 'Thank you! Visit again.',
  };
  if (!company?.id) return fallback;
  try {
    const raw = localStorage.getItem(PREFS_KEY(company.id));
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<CompliancePrefs>;
    return {
      upiId: typeof parsed.upiId === 'string' ? parsed.upiId.trim() : fallback.upiId,
      upiPayeeName:
        typeof parsed.upiPayeeName === 'string' && parsed.upiPayeeName.trim()
          ? parsed.upiPayeeName.trim()
          : fallback.upiPayeeName,
      upiNotePrefix:
        typeof parsed.upiNotePrefix === 'string' ? parsed.upiNotePrefix : fallback.upiNotePrefix,
      showUpiQrOnInvoice:
        typeof parsed.showUpiQrOnInvoice === 'boolean'
          ? parsed.showUpiQrOnInvoice
          : fallback.showUpiQrOnInvoice,
      thermalWidth: parsed.thermalWidth === '58mm' ? '58mm' : '80mm',
      thermalFooterNote:
        typeof parsed.thermalFooterNote === 'string'
          ? parsed.thermalFooterNote
          : fallback.thermalFooterNote,
    };
  } catch {
    return fallback;
  }
}

export function saveCompliancePrefs(companyId: string, prefs: CompliancePrefs): void {
  try {
    localStorage.setItem(PREFS_KEY(companyId), JSON.stringify(prefs));
  } catch {
    // ignore storage errors
  }
}

export function buildUpiUri(params: {
  upiId: string;
  payeeName: string;
  amountRupees: number;
  note?: string;
}): string {
  const pa = params.upiId.trim();
  if (!pa) return '';
  const pn = encodeURIComponent((params.payeeName || 'Merchant').trim().slice(0, 60));
  const tr = encodeURIComponent((params.note || '').trim().replace(/[^a-zA-Z0-9\-_]/g, '').slice(0, 35));
  const tn = encodeURIComponent((params.note || 'Invoice Payment').trim().slice(0, 60));
  const am = params.amountRupees > 0 ? `&am=${params.amountRupees.toFixed(2)}` : '';
  return `upi://pay?pa=${encodeURIComponent(pa)}&pn=${pn}${am}&cu=INR&tn=${tn}${tr ? `&tr=${tr}` : ''}`;
}

export async function generateQrDataUrl(text: string, width = 160): Promise<string> {
  if (!text.trim()) return '';
  return QRCode.toDataURL(text, {
    width,
    margin: 1,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#0f172a',
      light: '#ffffff',
    },
  });
}

// ---------------------------------------------------------------------------
// State codes (GST India)
// ---------------------------------------------------------------------------

export function extractStateCode(gstin?: string, stateName?: string): string {
  const cleanGstin = (gstin || '').trim();
  if (/^\d{2}/.test(cleanGstin)) return cleanGstin.slice(0, 2);
  const s = (stateName || '').toLowerCase();
  const map: Array<[string, string]> = [
    ['jammu', '01'], ['himachal', '02'], ['punjab', '03'], ['chandigarh', '04'],
    ['uttarakhand', '05'], ['haryana', '06'], ['delhi', '07'], ['rajasthan', '08'],
    ['uttar pradesh', '09'], ['bihar', '10'], ['sikkim', '11'], ['arunachal', '12'],
    ['nagaland', '13'], ['manipur', '14'], ['mizoram', '15'], ['tripura', '16'],
    ['meghalaya', '17'], ['assam', '18'], ['west bengal', '19'], ['jharkhand', '20'],
    ['odisha', '21'], ['orissa', '21'], ['chhattisgarh', '22'], ['madhya pradesh', '23'],
    ['gujarat', '24'], ['daman', '26'], ['dadra', '26'], ['maharashtra', '27'],
    ['karnataka', '29'], ['goa', '30'], ['lakshadweep', '31'], ['kerala', '32'],
    ['tamil nadu', '33'], ['puducherry', '34'], ['andaman', '35'], ['telangana', '36'],
    ['andhra', '37'], ['ladakh', '38'],
  ];
  for (const [k, code] of map) {
    if (s.includes(k)) return code;
  }
  return '24';
}

function toDDMMYYYY(iso?: string): string {
  if (!iso || iso.length < 10) return '';
  const [y, m, d] = iso.slice(0, 10).split('-');
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
}

function paiseToRupees(p?: number): number {
  return Number(((p || 0) / 100).toFixed(2));
}

function findPartyLedger(dataset: CompanyDataset, v: Voucher): Ledger | undefined {
  if (v.partyLedgerId) {
    return dataset.ledgers.find((l) => l.id === v.partyLedgerId);
  }
  return dataset.ledgers.find(
    (l) => l.name.toLowerCase() === (v.partyLedgerName || '').toLowerCase()
  );
}

export function getVoucherInvoiceTotalPaise(v: Voucher): number {
  return Math.max(v.totalDebitPaise || 0, v.totalCreditPaise || 0);
}

// ---------------------------------------------------------------------------
// E-Invoice (NIC INV-01 / v1.1 JSON)
// ---------------------------------------------------------------------------

export function buildEInvoiceJson(company: Company, dataset: CompanyDataset, v: Voucher) {
  const party = findPartyLedger(dataset, v);
  const sellerStateCode = extractStateCode(company.gstin, company.state);
  const buyerGstin = v.partyGstin || party?.gstin || 'URP';
  const buyerStateCode = extractStateCode(
    buyerGstin === 'URP' ? '' : buyerGstin,
    v.placeOfSupply || party?.state || company.state
  );

  const docTypeMap: Record<string, string> = {
    Sales: 'INV',
    'Credit Note': 'CRN',
    'Debit Note': 'DBN',
  };

  const lines = v.inventoryLines && v.inventoryLines.length > 0 ? v.inventoryLines : [];
  const itemList =
    lines.length > 0
      ? lines.map((line, idx) => {
          const assAmt = paiseToRupees(line.taxablePaise);
          const cgstAmt = paiseToRupees(line.cgstPaise);
          const sgstAmt = paiseToRupees(line.sgstPaise);
          const igstAmt = paiseToRupees(line.igstPaise);
          const cesAmt = paiseToRupees(line.cessPaise);
          const totItemVal = paiseToRupees(line.totalPaise);
          const qty = line.quantity || 1;
          const unitPrice = paiseToRupees(line.ratePaise);
          const grossAmt = Number((qty * unitPrice).toFixed(2));
          const discount = Math.max(0, Number((grossAmt - assAmt).toFixed(2)));
          return {
            SlNo: String(idx + 1),
            PrdDesc: line.stockItemName,
            IsServc: 'N',
            HsnCd: (line.hsnSac || '9999').replace(/[^0-9]/g, '') || '9999',
            Qty: qty,
            Unit: (line.unitSymbol || 'NOS').toUpperCase().slice(0, 8),
            UnitPrice: unitPrice,
            TotAmt: grossAmt,
            Discount: discount,
            AssAmt: assAmt,
            GstRt: line.gstRate || 0,
            IgstAmt: igstAmt,
            CgstAmt: cgstAmt,
            SgstAmt: sgstAmt,
            CesAmt: cesAmt,
            TotItemVal: totItemVal,
          };
        })
      : [
          {
            SlNo: '1',
            PrdDesc: v.narration || `${v.voucherType} Supply`,
            IsServc: 'Y',
            HsnCd: '9983',
            Qty: 1,
            Unit: 'NOS',
            UnitPrice: paiseToRupees(v.taxableTotalPaise || getVoucherInvoiceTotalPaise(v)),
            TotAmt: paiseToRupees(v.taxableTotalPaise || getVoucherInvoiceTotalPaise(v)),
            Discount: 0,
            AssAmt: paiseToRupees(v.taxableTotalPaise || getVoucherInvoiceTotalPaise(v)),
            GstRt: 0,
            IgstAmt: paiseToRupees(v.igstTotalPaise),
            CgstAmt: paiseToRupees(v.cgstTotalPaise),
            SgstAmt: paiseToRupees(v.sgstTotalPaise),
            CesAmt: paiseToRupees(v.cessTotalPaise),
            TotItemVal: paiseToRupees(getVoucherInvoiceTotalPaise(v)),
          },
        ];

  const assVal = paiseToRupees(
    v.taxableTotalPaise ??
      lines.reduce((s, l) => s + (l.taxablePaise || 0), 0)
  );
  const cgstVal = paiseToRupees(v.cgstTotalPaise ?? lines.reduce((s, l) => s + (l.cgstPaise || 0), 0));
  const sgstVal = paiseToRupees(v.sgstTotalPaise ?? lines.reduce((s, l) => s + (l.sgstPaise || 0), 0));
  const igstVal = paiseToRupees(v.igstTotalPaise ?? lines.reduce((s, l) => s + (l.igstPaise || 0), 0));
  const cesVal = paiseToRupees(v.cessTotalPaise ?? lines.reduce((s, l) => s + (l.cessPaise || 0), 0));
  const rndOffAmt = paiseToRupees(v.roundOffPaise);
  const totInvVal = paiseToRupees(getVoucherInvoiceTotalPaise(v));

  return [
    {
      Version: '1.1',
      TranDtls: {
        TaxSch: 'GST',
        SupTyp: v.supplyType === 'Export' ? 'EXPWOP' : 'B2B',
        RegRev: v.reverseCharge ? 'Y' : 'N',
        IgstOnIntra: 'N',
      },
      DocDtls: {
        Typ: docTypeMap[v.voucherType] || 'INV',
        No: (v.voucherNo || 'DRAFT').slice(0, 16),
        Dt: toDDMMYYYY(v.date),
      },
      SellerDtls: {
        Gstin: (company.gstin || '').trim().toUpperCase(),
        LglNm: company.name,
        TrdNm: company.mailingName || company.name,
        Addr1: (company.address || company.city || 'NA').slice(0, 100),
        Loc: company.city || company.state || 'NA',
        Pin: Number((company.pinCode || '').replace(/\D/g, '')) || 0,
        Stcd: sellerStateCode,
        Ph: company.phone || undefined,
        Em: company.email || undefined,
      },
      BuyerDtls: {
        Gstin: buyerGstin,
        LglNm: v.partyLedgerName || party?.name || 'Customer',
        Pos: buyerStateCode,
        Addr1: (v.billingAddress || party?.address || party?.state || 'NA').slice(0, 100),
        Loc: party?.state || v.placeOfSupply || company.city || 'NA',
        Pin: Number((party?.pinCode || '').replace(/\D/g, '')) || 0,
        Stcd: buyerStateCode,
      },
      ItemList: itemList,
      ValDtls: {
        AssVal: assVal,
        CgstVal: cgstVal,
        SgstVal: sgstVal,
        IgstVal: igstVal,
        CesVal: cesVal,
        RndOffAmt: rndOffAmt,
        TotInvVal: totInvVal,
      },
      ...(v.ewbNo
        ? {
            EwbDtls: {
              TransId: v.transporterId || undefined,
              TransName: v.transporterName || undefined,
              Distance: v.distanceKm || 0,
              TransMode:
                v.transportMode === 'Rail'
                  ? '2'
                  : v.transportMode === 'Air'
                  ? '3'
                  : v.transportMode === 'Ship'
                  ? '4'
                  : '1',
              VehNo: v.vehicleNo || undefined,
              VehType: 'R',
            },
          }
        : {}),
    },
  ];
}

// ---------------------------------------------------------------------------
// E-Way Bill JSON (v1.0.0421)
// ---------------------------------------------------------------------------

export function buildEWayBillJson(company: Company, dataset: CompanyDataset, v: Voucher) {
  const party = findPartyLedger(dataset, v);
  const fromState = Number(extractStateCode(company.gstin, company.state));
  const toGstin = v.partyGstin || party?.gstin || 'URP';
  const toState = Number(
    extractStateCode(toGstin === 'URP' ? '' : toGstin, v.placeOfSupply || party?.state || company.state)
  );
  const lines = v.inventoryLines || [];
  const totalValue = paiseToRupees(
    v.taxableTotalPaise ?? lines.reduce((s, l) => s + (l.taxablePaise || 0), 0)
  );
  const cgstValue = paiseToRupees(v.cgstTotalPaise ?? lines.reduce((s, l) => s + (l.cgstPaise || 0), 0));
  const sgstValue = paiseToRupees(v.sgstTotalPaise ?? lines.reduce((s, l) => s + (l.sgstPaise || 0), 0));
  const igstValue = paiseToRupees(v.igstTotalPaise ?? lines.reduce((s, l) => s + (l.igstPaise || 0), 0));
  const cessValue = paiseToRupees(v.cessTotalPaise ?? lines.reduce((s, l) => s + (l.cessPaise || 0), 0));

  const transModeCode =
    v.transportMode === 'Rail' ? 2 : v.transportMode === 'Air' ? 3 : v.transportMode === 'Ship' ? 4 : 1;

  return {
    version: '1.0.0421',
    billLists: [
      {
        userGstin: (company.gstin || '').trim().toUpperCase(),
        supplyType: v.voucherType === 'Purchase' ? 'I' : 'O',
        subSupplyType: 1,
        docType: v.voucherType === 'Delivery Note' ? 'CHL' : 'INV',
        docNo: v.voucherNo || 'DRAFT',
        docDate: toDDMMYYYY(v.date),
        fromGstin: (company.gstin || '').trim().toUpperCase(),
        fromTrdName: company.name,
        fromAddr1: (company.address || company.city || 'NA').slice(0, 120),
        fromPlace: company.city || company.state || 'NA',
        fromPincode: Number((company.pinCode || '').replace(/\D/g, '')) || 0,
        fromStateCode: fromState,
        actualFromStateCode: fromState,
        toGstin,
        toTrdName: v.partyLedgerName || party?.name || 'Customer',
        toAddr1: (v.shippingAddress || v.billingAddress || party?.address || 'NA').slice(0, 120),
        toPlace: party?.state || v.placeOfSupply || company.city || 'NA',
        toPincode: Number((party?.pinCode || '').replace(/\D/g, '')) || 0,
        toStateCode: toState,
        actualToStateCode: toState,
        totalValue,
        cgstValue,
        sgstValue,
        igstValue,
        cessValue,
        totInvValue: paiseToRupees(getVoucherInvoiceTotalPaise(v)),
        transMode: transModeCode,
        transDistance: v.distanceKm || 0,
        transporterName: v.transporterName || '',
        transporterId: v.transporterId || '',
        vehicleNo: (v.vehicleNo || '').toUpperCase(),
        vehicleType: 'R',
        itemList: lines.map((line, idx) => ({
          itemNo: idx + 1,
          productName: line.stockItemName,
          hsnCode: Number((line.hsnSac || '9999').replace(/\D/g, '')) || 9999,
          quantity: line.quantity || 1,
          qtyUnit: (line.unitSymbol || 'NOS').toUpperCase().slice(0, 8),
          taxableAmount: paiseToRupees(line.taxablePaise),
          sgstRate: line.sgstPaise > 0 ? line.gstRate / 2 : 0,
          cgstRate: line.cgstPaise > 0 ? line.gstRate / 2 : 0,
          igstRate: line.igstPaise > 0 ? line.gstRate : 0,
          cessRate: 0,
        })),
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// GSTR-2A / 2B Parser & Reconciliation Engine
// ---------------------------------------------------------------------------

export interface Gstr2PortalRecord {
  key: string;
  supplierGstin: string;
  supplierName: string;
  invoiceNo: string;
  invoiceDate: string; // YYYY-MM-DD
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  cessPaise: number;
  totalPaise: number;
}

export type ReconStatus =
  | 'matched'
  | 'mismatch'
  | 'missing_in_books'
  | 'missing_in_portal';

export interface Gstr2ReconRow {
  id: string;
  status: ReconStatus;
  supplierGstin: string;
  supplierName: string;
  invoiceNo: string;
  invoiceDate: string;
  bookVoucher?: Voucher;
  portalRecord?: Gstr2PortalRecord;
  bookTaxablePaise: number;
  portalTaxablePaise: number;
  bookTaxPaise: number;
  portalTaxPaise: number;
  bookTotalPaise: number;
  portalTotalPaise: number;
  diffPaise: number;
  note: string;
}

function normalizeInvNo(s?: string): string {
  return (s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^0+/, '');
}

function normalizeGstin(s?: string): string {
  return (s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function parsePortalDate(s: unknown): string {
  const str = String(s || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) return str.slice(0, 10);
  const dmy = str.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  return str;
}

function rupeesToPaise(val: unknown): number {
  const n = Number(String(val ?? '0').replace(/[^0-9.\-]/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

function parseGstr2JsonObject(raw: Record<string, unknown>): Gstr2PortalRecord[] {
  const out: Gstr2PortalRecord[] = [];
  // Official GST Portal GSTR-2B format: data.docdata.b2b[] OR b2b[]
  const docData = (raw.data as Record<string, unknown> | undefined)?.docdata as
    | Record<string, unknown>
    | undefined;
  const b2bList =
    (docData?.b2b as Array<Record<string, unknown>> | undefined) ||
    (raw.b2b as Array<Record<string, unknown>> | undefined) ||
    [];

  if (Array.isArray(b2bList) && b2bList.length > 0) {
    for (const sup of b2bList) {
      const ctin = normalizeGstin(String(sup.ctin || sup.gstin || ''));
      const trdnm = String(sup.trdnm || sup.supplierName || ctin);
      const invs = (sup.inv as Array<Record<string, unknown>> | undefined) || [];
      for (const inv of invs) {
        const inum = String(inv.inum || inv.invoiceNo || '').trim();
        const idt = parsePortalDate(inv.dt || inv.idt || inv.invoiceDate);
        let taxable = 0;
        let cgst = 0;
        let sgst = 0;
        let igst = 0;
        let cess = 0;
        const items = (inv.items as Array<Record<string, unknown>> | undefined) || (inv.itms as Array<Record<string, unknown>> | undefined) || [];
        if (items.length > 0) {
          for (const it of items) {
            const det = (it.itm_det as Record<string, unknown> | undefined) || it;
            taxable += rupeesToPaise(det.txval);
            cgst += rupeesToPaise(det.cgst ?? det.camt);
            sgst += rupeesToPaise(det.sgst ?? det.samt);
            igst += rupeesToPaise(det.igst ?? det.iamt);
            cess += rupeesToPaise(det.cess ?? det.csamt);
          }
        } else {
          taxable = rupeesToPaise(inv.txval ?? inv.taxable);
          cgst = rupeesToPaise(inv.cgst ?? inv.camt);
          sgst = rupeesToPaise(inv.sgst ?? inv.samt);
          igst = rupeesToPaise(inv.igst ?? inv.iamt);
          cess = rupeesToPaise(inv.cess ?? inv.csamt);
        }
        const total = rupeesToPaise(inv.val ?? inv.total) || taxable + cgst + sgst + igst + cess;
        if (!inum && !ctin) continue;
        out.push({
          key: `${ctin}__${normalizeInvNo(inum)}`,
          supplierGstin: ctin,
          supplierName: trdnm,
          invoiceNo: inum,
          invoiceDate: idt,
          taxablePaise: taxable,
          cgstPaise: cgst,
          sgstPaise: sgst,
          igstPaise: igst,
          cessPaise: cess,
          totalPaise: total,
        });
      }
    }
    return out;
  }

  // Flat JSON array support
  const flatArr = Array.isArray(raw) ? (raw as Array<Record<string, unknown>>) : [];
  for (const row of flatArr) {
    out.push(mapFlatRowToPortalRecord(row));
  }
  return out.filter((r) => r.invoiceNo || r.supplierGstin);
}

function mapFlatRowToPortalRecord(row: Record<string, unknown>): Gstr2PortalRecord {
  const get = (...keys: string[]) => {
    for (const k of keys) {
      const hit = Object.keys(row).find((rk) => rk.toLowerCase().replace(/[^a-z0-9]/g, '') === k.toLowerCase());
      if (hit) return row[hit];
    }
    return '';
  };
  const ctin = normalizeGstin(String(get('gstin', 'ctin', 'suppliergstin', 'partygstin')));
  const name = String(get('suppliername', 'tradename', 'partyname', 'name', 'trdnm') || ctin);
  const inum = String(get('invoiceno', 'invno', 'inum', 'billno', 'refno', 'documentno') || '').trim();
  const idt = parsePortalDate(get('invoicedate', 'invdate', 'dt', 'idt', 'date'));
  const taxable = rupeesToPaise(get('taxablevalue', 'taxable', 'txval', 'basevalue'));
  const cgst = rupeesToPaise(get('cgst', 'cgstamount', 'camt'));
  const sgst = rupeesToPaise(get('sgst', 'sgstamount', 'samt'));
  const igst = rupeesToPaise(get('igst', 'igstamount', 'iamt'));
  const cess = rupeesToPaise(get('cess', 'cessamount', 'csamt'));
  const total = rupeesToPaise(get('invoicevalue', 'total', 'totalamount', 'val')) || taxable + cgst + sgst + igst + cess;
  return {
    key: `${ctin}__${normalizeInvNo(inum)}`,
    supplierGstin: ctin,
    supplierName: name,
    invoiceNo: inum,
    invoiceDate: idt,
    taxablePaise: taxable,
    cgstPaise: cgst,
    sgstPaise: sgst,
    igstPaise: igst,
    cessPaise: cess,
    totalPaise: total,
  };
}

export async function parseGstr2File(file: File): Promise<Gstr2PortalRecord[]> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.json')) {
    const txt = await file.text();
    const parsed = JSON.parse(txt);
    if (Array.isArray(parsed)) {
      return parsed.map((r) => mapFlatRowToPortalRecord(r as Record<string, unknown>)).filter((r) => r.invoiceNo || r.supplierGstin);
    }
    return parseGstr2JsonObject(parsed as Record<string, unknown>);
  }
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });
  const sheetName = wb.SheetNames[0];
  if (!sheetName) return [];
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[sheetName], { defval: '' });
  return rows.map(mapFlatRowToPortalRecord).filter((r) => r.invoiceNo || r.supplierGstin);
}

export function reconcileGstr2b(
  dataset: CompanyDataset,
  portalRecords: Gstr2PortalRecord[],
  fromDate: string,
  toDate: string,
  toleranceRupees = 2
): Gstr2ReconRow[] {
  const tolerancePaise = Math.max(0, Math.round(toleranceRupees * 100));
  const purchaseVouchers = dataset.vouchers.filter(
    (v) =>
      !v.isCancelled &&
      !v.isOptional &&
      (v.voucherType === 'Purchase' || v.voucherType === 'Debit Note') &&
      v.date >= fromDate &&
      v.date <= toDate
  );

  const usedPortal = new Set<number>();
  const rows: Gstr2ReconRow[] = [];

  for (const v of purchaseVouchers) {
    const party = findPartyLedger(dataset, v);
    const vGstin = normalizeGstin(v.partyGstin || party?.gstin);
    const vInvNorm = normalizeInvNo(v.referenceNo || v.voucherNo);
    const vVoucherNoNorm = normalizeInvNo(v.voucherNo);
    const bookTaxable = v.taxableTotalPaise || 0;
    const bookTax = (v.cgstTotalPaise || 0) + (v.sgstTotalPaise || 0) + (v.igstTotalPaise || 0) + (v.cessTotalPaise || 0);
    const bookTotal = getVoucherInvoiceTotalPaise(v);

    // Match by GSTIN + normalized invoice/reference number (or fallback to just ref no if GSTIN absent)
    let matchIdx = portalRecords.findIndex((p, idx) => {
      if (usedPortal.has(idx)) return false;
      const pInv = normalizeInvNo(p.invoiceNo);
      const gstinMatch = vGstin && p.supplierGstin && vGstin === p.supplierGstin;
      const invMatch = pInv && (pInv === vInvNorm || pInv === vVoucherNoNorm);
      return gstinMatch && invMatch;
    });

    if (matchIdx === -1) {
      matchIdx = portalRecords.findIndex((p, idx) => {
        if (usedPortal.has(idx)) return false;
        const pInv = normalizeInvNo(p.invoiceNo);
        return Boolean(pInv && (pInv === vInvNorm || pInv === vVoucherNoNorm));
      });
    }

    if (matchIdx >= 0) {
      usedPortal.add(matchIdx);
      const p = portalRecords[matchIdx];
      const pTax = p.cgstPaise + p.sgstPaise + p.igstPaise + p.cessPaise;
      const totalDiff = Math.abs(bookTotal - p.totalPaise);
      const taxDiff = Math.abs(bookTax - pTax);
      const isMatched = totalDiff <= tolerancePaise && taxDiff <= tolerancePaise;
      rows.push({
        id: `b_${v.id}`,
        status: isMatched ? 'matched' : 'mismatch',
        supplierGstin: p.supplierGstin || vGstin || '—',
        supplierName: v.partyLedgerName || party?.name || p.supplierName || '—',
        invoiceNo: v.referenceNo || v.voucherNo,
        invoiceDate: v.date,
        bookVoucher: v,
        portalRecord: p,
        bookTaxablePaise: bookTaxable,
        portalTaxablePaise: p.taxablePaise,
        bookTaxPaise: bookTax,
        portalTaxPaise: pTax,
        bookTotalPaise: bookTotal,
        portalTotalPaise: p.totalPaise,
        diffPaise: bookTotal - p.totalPaise,
        note: isMatched
          ? 'Exact match within tolerance'
          : `Diff Total: ₹${((bookTotal - p.totalPaise) / 100).toFixed(2)}, Tax Diff: ₹${((bookTax - pTax) / 100).toFixed(2)}`,
      });
    } else {
      rows.push({
        id: `b_${v.id}`,
        status: 'missing_in_portal',
        supplierGstin: vGstin || '—',
        supplierName: v.partyLedgerName || party?.name || '—',
        invoiceNo: v.referenceNo || v.voucherNo,
        invoiceDate: v.date,
        bookVoucher: v,
        bookTaxablePaise: bookTaxable,
        portalTaxablePaise: 0,
        bookTaxPaise: bookTax,
        portalTaxPaise: 0,
        bookTotalPaise: bookTotal,
        portalTotalPaise: 0,
        diffPaise: bookTotal,
        note: 'Supplier has not filed in GSTR-2A/2B',
      });
    }
  }

  portalRecords.forEach((p, idx) => {
    if (usedPortal.has(idx)) return;
    const pTax = p.cgstPaise + p.sgstPaise + p.igstPaise + p.cessPaise;
    rows.push({
      id: `p_${idx}_${p.key}`,
      status: 'missing_in_books',
      supplierGstin: p.supplierGstin || '—',
      supplierName: p.supplierName || '—',
      invoiceNo: p.invoiceNo || '—',
      invoiceDate: p.invoiceDate || '—',
      portalRecord: p,
      bookTaxablePaise: 0,
      portalTaxablePaise: p.taxablePaise,
      bookTaxPaise: 0,
      portalTaxPaise: pTax,
      bookTotalPaise: 0,
      portalTotalPaise: p.totalPaise,
      diffPaise: -p.totalPaise,
      note: 'Present on GST Portal — enter purchase bill in books',
    });
  });

  return rows;
}

export function buildSampleGstr2bJson(dataset: CompanyDataset, fromDate: string, toDate: string) {
  const purchases = dataset.vouchers.filter(
    (v) =>
      !v.isCancelled &&
      !v.isOptional &&
      v.voucherType === 'Purchase' &&
      v.date >= fromDate &&
      v.date <= toDate
  );

  const b2b = purchases.slice(0, 6).map((v, i) => {
    const party = findPartyLedger(dataset, v);
    const ctin = normalizeGstin(v.partyGstin || party?.gstin) || `24AABCU9603R1Z${(i % 9) + 1}`;
    const taxable = paiseToRupees(v.taxableTotalPaise || Math.round(getVoucherInvoiceTotalPaise(v) / 1.18));
    const cgst = paiseToRupees(v.cgstTotalPaise);
    const sgst = paiseToRupees(v.sgstTotalPaise);
    const igst = paiseToRupees(v.igstTotalPaise);
    // Deliberately make one bill have a small mismatch so user can see auto-detection
    const fudge = i === 1 ? 150 : 0;
    return {
      ctin,
      trdnm: v.partyLedgerName || party?.name || `Supplier ${i + 1}`,
      inv: [
        {
          inum: v.referenceNo || v.voucherNo,
          dt: toDDMMYYYY(v.date),
          val: Number((paiseToRupees(getVoucherInvoiceTotalPaise(v)) + fudge).toFixed(2)),
          items: [
            {
              txval: Number((taxable + fudge).toFixed(2)),
              cgst,
              sgst,
              igst,
              cess: 0,
            },
          ],
        },
      ],
    };
  });

  // Add one extra portal-only entry so user sees "Missing in Books"
  b2b.push({
    ctin: '27AADCB2230M1Z2',
    trdnm: 'Sample Portal Supplier Pvt Ltd',
    inv: [
      {
        inum: 'PORTAL-901',
        dt: toDDMMYYYY(toDate),
        val: 11800,
        items: [{ txval: 10000, cgst: 0, sgst: 0, igst: 1800, cess: 0 }],
      },
    ],
  });

  return {
    data: {
      gstin: dataset.vouchers[0]?.partyGstin || '24ABCDE1234F1Z5',
      rtnprd: toDate.slice(5, 7) + toDate.slice(0, 4),
      docdata: { b2b },
    },
  };
}

// ---------------------------------------------------------------------------
// Official GST Portal GSTR-1 JSON Export (v3.0.4 Offline Tool / Direct Upload)
// ---------------------------------------------------------------------------

export interface Gstr1ValidationIssue {
  severity: 'error' | 'warning';
  section: string;
  voucherNo?: string;
  message: string;
}

export interface Gstr1TableStat {
  key: string;
  label: string;
  count: number;
  taxable: number;
  tax: number;
}

export interface Gstr1RateBucket {
  rt: number;
  txval: number;
  iamt: number;
  camt: number;
  samt: number;
  csamt: number;
}

export interface Gstr1ExportResult {
  payload: Record<string, unknown>;
  fp: string;
  companyGstin: string;
  fileName: string;
  summary: Gstr1TableStat[];
  totalTaxable: number;
  totalTax: number;
  totalInvoices: number;
  issues: Gstr1ValidationIssue[];
  errorCount: number;
  warningCount: number;
}

const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

export function isValidGstin(gstin?: string): boolean {
  const clean = normalizeGstin(gstin);
  return GSTIN_REGEX.test(clean);
}

function toDashDate(iso?: string): string {
  if (!iso || iso.length < 10) return '';
  const [y, m, d] = iso.slice(0, 10).split('-');
  if (!y || !m || !d) return iso;
  return `${d}-${m}-${y}`;
}

export function toFilingPeriodMMYYYY(dateIso?: string): string {
  if (!dateIso || dateIso.length < 7) {
    const now = new Date();
    return `${String(now.getMonth() + 1).padStart(2, '0')}${now.getFullYear()}`;
  }
  const [y, m] = dateIso.slice(0, 7).split('-');
  return `${(m || '01').padStart(2, '0')}${y}`;
}

function round2(n: number): number {
  return Number((Number.isFinite(n) ? n : 0).toFixed(2));
}

function normalizeGstUqc(unitSymbol?: string): string {
  const u = (unitSymbol || '').trim().toUpperCase().replace(/[^A-Z]/g, '');
  if (!u) return 'NOS-NUMBERS';
  const map: Record<string, string> = {
    NOS: 'NOS-NUMBERS',
    NO: 'NOS-NUMBERS',
    NUM: 'NOS-NUMBERS',
    PCS: 'PCS-PIECES',
    PC: 'PCS-PIECES',
    KG: 'KGS-KILOGRAMS',
    KGS: 'KGS-KILOGRAMS',
    GM: 'GMS-GRAMMES',
    GMS: 'GMS-GRAMMES',
    LTR: 'LTR-LITRES',
    L: 'LTR-LITRES',
    ML: 'MLT-MILILITRE',
    MLT: 'MLT-MILILITRE',
    MTR: 'MTR-METERS',
    M: 'MTR-METERS',
    BOX: 'BOX-BOX',
    BX: 'BOX-BOX',
    SET: 'SET-SETS',
    BAG: 'BAG-BAGS',
    BTL: 'BTL-BOTTLES',
    DOZ: 'DOZ-DOZENS',
    DZ: 'DOZ-DOZENS',
    PKT: 'PKT-PACKS',
    PAC: 'PAC-PACKS',
    UNT: 'UNT-UNITS',
    UNIT: 'UNT-UNITS',
    SQF: 'SQF-SQUARE FEET',
    SQM: 'SQM-SQUARE METERS',
    QTL: 'QTL-QUINTAL',
    TON: 'TON-TONNES',
    PRS: 'PRS-PAIRS',
    PAIR: 'PRS-PAIRS',
    ROL: 'ROL-ROLLS',
    CAN: 'CAN-CANS',
    CTN: 'CTN-CARTONS',
    NA: 'NA',
  };
  return map[u] || 'OTH-OTHERS';
}

function extractVoucherRateBuckets(v: Voucher): Gstr1RateBucket[] {
  const bucketMap = new Map<number, Gstr1RateBucket>();
  const lines = v.inventoryLines || [];

  if (lines.length > 0) {
    for (const line of lines) {
      const rt = round2(Number(line.gstRate || 0));
      const cur = bucketMap.get(rt) || { rt, txval: 0, iamt: 0, camt: 0, samt: 0, csamt: 0 };
      cur.txval += paiseToRupees(line.taxablePaise);
      cur.iamt += paiseToRupees(line.igstPaise);
      cur.camt += paiseToRupees(line.cgstPaise);
      cur.samt += paiseToRupees(line.sgstPaise);
      cur.csamt += paiseToRupees(line.cessPaise);
      bucketMap.set(rt, cur);
    }
  } else {
    const txval = paiseToRupees(v.taxableTotalPaise || getVoucherInvoiceTotalPaise(v));
    const iamt = paiseToRupees(v.igstTotalPaise);
    const camt = paiseToRupees(v.cgstTotalPaise);
    const samt = paiseToRupees(v.sgstTotalPaise);
    const csamt = paiseToRupees(v.cessTotalPaise);
    const totalTax = iamt + camt + samt;
    const inferredRt = txval > 0 && totalTax > 0 ? round2((totalTax / txval) * 100) : 0;
    // Snap to closest standard Indian GST slab if within 0.25%
    const stdSlabs = [0, 0.25, 3, 5, 12, 18, 28];
    let rt = inferredRt;
    for (const s of stdSlabs) {
      if (Math.abs(inferredRt - s) <= 0.25) {
        rt = s;
        break;
      }
    }
    bucketMap.set(rt, { rt, txval, iamt, camt, samt, csamt });
  }

  return Array.from(bucketMap.values())
    .sort((a, b) => a.rt - b.rt)
    .map((b) => ({
      rt: b.rt,
      txval: round2(b.txval),
      iamt: round2(b.iamt),
      camt: round2(b.camt),
      samt: round2(b.samt),
      csamt: round2(b.csamt),
    }));
}

function toPortalItms(buckets: Gstr1RateBucket[], includeCgstSgst: boolean) {
  return buckets.map((b, idx) => {
    const num = Math.max(1, Math.round(b.rt * 100) + idx + 1);
    const det: Record<string, number> = {
      rt: b.rt,
      txval: b.txval,
      iamt: includeCgstSgst ? 0 : round2(b.iamt),
      ...(includeCgstSgst ? { camt: round2(b.camt), samt: round2(b.samt) } : {}),
      csamt: round2(b.csamt),
    };
    return { num, itm_det: det };
  });
}

function getBucketTotals(buckets: Gstr1RateBucket[]) {
  return buckets.reduce(
    (acc, b) => ({
      taxable: acc.taxable + b.txval,
      tax: acc.tax + b.iamt + b.camt + b.samt + b.csamt,
      iamt: acc.iamt + b.iamt,
      camt: acc.camt + b.camt,
      samt: acc.samt + b.samt,
      csamt: acc.csamt + b.csamt,
    }),
    { taxable: 0, tax: 0, iamt: 0, camt: 0, samt: 0, csamt: 0 }
  );
}

function buildDocIssueSeries(docNum: number, vouchers: Voucher[]) {
  if (vouchers.length === 0) return null;
  const sorted = [...vouchers].sort((a, b) => {
    const d = a.date.localeCompare(b.date);
    return d !== 0 ? d : a.voucherNo.localeCompare(b.voucherNo, undefined, { numeric: true });
  });
  const totnum = sorted.length;
  const cancel = sorted.filter((v) => v.isCancelled).length;
  return {
    doc_num: docNum,
    docs: [
      {
        num: 1,
        from: (sorted[0].voucherNo || '').slice(0, 16),
        to: (sorted[sorted.length - 1].voucherNo || '').slice(0, 16),
        totnum,
        cancel,
        net_issue: Math.max(0, totnum - cancel),
      },
    ],
  };
}

export function buildGstr1PortalJson(params: {
  company: Company;
  dataset: CompanyDataset;
  fromDate: string;
  toDate: string;
  filingPeriodOverride?: string; // MMYYYY
  b2clThresholdRupees?: number;
  grossTurnoverRupees?: number;
}): Gstr1ExportResult {
  const {
    company,
    dataset,
    fromDate,
    toDate,
    filingPeriodOverride,
    b2clThresholdRupees = 100000,
    grossTurnoverRupees = 0,
  } = params;

  const companyGstin = normalizeGstin(company.gstin);
  const sellerStateCode = extractStateCode(companyGstin, company.state);
  const fp =
    filingPeriodOverride && /^\d{6}$/.test(filingPeriodOverride.trim())
      ? filingPeriodOverride.trim()
      : toFilingPeriodMMYYYY(toDate || fromDate);

  const issues: Gstr1ValidationIssue[] = [];
  if (!companyGstin) {
    issues.push({
      severity: 'error',
      section: 'HEADER',
      message: 'Company GSTIN is missing. Set a valid 15-character GSTIN in Company settings before uploading to GST Portal.',
    });
  } else if (!isValidGstin(companyGstin)) {
    issues.push({
      severity: 'error',
      section: 'HEADER',
      message: `Company GSTIN "${companyGstin}" does not match the official 15-character format.`,
    });
  }

  // Filter period outward vouchers
  const allPeriodDocs = dataset.vouchers.filter(
    (v) =>
      !v.isOptional &&
      v.date >= fromDate &&
      v.date <= toDate &&
      (v.voucherType === 'Sales' || v.voucherType === 'Credit Note' || v.voucherType === 'Debit Note')
  );
  const postingDocs = allPeriodDocs.filter((v) => isPostingVoucher(v) && !v.isZeroValue);

  if (postingDocs.length === 0) {
    issues.push({
      severity: 'warning',
      section: 'SUMMARY',
      message: 'No Sales, Credit Note, or Debit Note vouchers found in the selected period.',
    });
  }

  // Check duplicate invoice numbers per voucher type
  const seenDocNos = new Set<string>();

  // Section accumulators
  const b2bMap = new Map<string, Array<Record<string, unknown>>>();
  const b2clMap = new Map<string, Array<Record<string, unknown>>>();
  const b2csMap = new Map<
    string,
    { sply_ty: 'INTRA' | 'INTER'; pos: string; typ: 'OE'; rt: number; txval: number; iamt: number; camt: number; samt: number; csamt: number }
  >();
  const cdnrMap = new Map<string, Array<Record<string, unknown>>>();
  const cdnurList: Array<Record<string, unknown>> = [];
  const expMap = new Map<'WPAY' | 'WOPAY', Array<Record<string, unknown>>>();
  const hsnMap = new Map<
    string,
    { hsn_sc: string; desc: string; uqc: string; qty: number; txval: number; rt: number; iamt: number; camt: number; samt: number; csamt: number }
  >();

  const stats = {
    b2b: { count: 0, taxable: 0, tax: 0 },
    b2cl: { count: 0, taxable: 0, tax: 0 },
    b2cs: { count: 0, taxable: 0, tax: 0 },
    cdnr: { count: 0, taxable: 0, tax: 0 },
    cdnur: { count: 0, taxable: 0, tax: 0 },
    exp: { count: 0, taxable: 0, tax: 0 },
    hsn: { count: 0, taxable: 0, tax: 0 },
  };

  let curGt = 0;

  for (const v of postingDocs) {
    const invNoRaw = (v.voucherNo || '').trim();
    const invNo = invNoRaw.slice(0, 16);
    const dupKey = `${v.voucherType}__${invNoRaw.toUpperCase()}`;

    if (!invNoRaw) {
      issues.push({
        severity: 'error',
        section: v.voucherType.toUpperCase(),
        voucherNo: '(Blank)',
        message: 'Voucher number is blank — GST Portal requires a unique document number.',
      });
    } else if (invNoRaw.length > 16) {
      issues.push({
        severity: 'error',
        section: v.voucherType.toUpperCase(),
        voucherNo: invNoRaw,
        message: `Document number exceeds GSTN 16-character limit (${invNoRaw.length} chars). Truncated to "${invNo}" in JSON.`,
      });
    }
    if (invNoRaw && seenDocNos.has(dupKey)) {
      issues.push({
        severity: 'error',
        section: v.voucherType.toUpperCase(),
        voucherNo: invNoRaw,
        message: `Duplicate ${v.voucherType} number "${invNoRaw}" detected in this filing period.`,
      });
    }
    seenDocNos.add(dupKey);

    const party = findPartyLedger(dataset, v);
    const buyerGstin = normalizeGstin(v.partyGstin || party?.gstin);
    const hasBuyerGstin = Boolean(buyerGstin);
    const validBuyerGstin = hasBuyerGstin && isValidGstin(buyerGstin);
    if (hasBuyerGstin && !validBuyerGstin) {
      issues.push({
        severity: 'error',
        section: v.voucherType === 'Sales' ? 'B2B' : 'CDNR',
        voucherNo: invNoRaw,
        message: `Invalid buyer GSTIN "${buyerGstin}" for ${v.partyLedgerName || party?.name || 'Party'}.`,
      });
    }

    const pos = extractStateCode(
      hasBuyerGstin ? buyerGstin : '',
      v.placeOfSupply || party?.state || company.state
    );
    const isExport = v.supplyType === 'Export';
    const isInterstate =
      isExport ||
      v.supplyType === 'Interstate' ||
      (v.igstTotalPaise || 0) > 0 ||
      pos !== sellerStateCode;

    const buckets = extractVoucherRateBuckets(v);
    const bTotals = getBucketTotals(buckets);
    const valPaise = getVoucherInvoiceTotalPaise(v);
    const val = round2(valPaise > 0 ? paiseToRupees(valPaise) : bTotals.taxable + bTotals.tax);
    const rchrg = v.reverseCharge ? 'Y' : 'N';
    const dt = toDashDate(v.date);

    if (val <= 0) {
      issues.push({
        severity: 'warning',
        section: v.voucherType.toUpperCase(),
        voucherNo: invNoRaw,
        message: 'Voucher value is zero or negative — verify before GST Portal upload.',
      });
    }

    if (v.voucherType === 'Sales') {
      curGt += bTotals.taxable;
    } else if (v.voucherType === 'Credit Note') {
      curGt -= bTotals.taxable;
    }

    // HSN accumulation (Credit Note subtracts, Sales & Debit Note add)
    const hsnSign = v.voucherType === 'Credit Note' ? -1 : 1;
    const invLines = v.inventoryLines || [];
    if (invLines.length > 0) {
      for (const line of invLines) {
        const rawHsn = (line.hsnSac || '').replace(/[^0-9]/g, '');
        if (!rawHsn) {
          issues.push({
            severity: 'warning',
            section: 'HSN',
            voucherNo: invNoRaw,
            message: `Missing HSN/SAC on item "${line.stockItemName}". Exported under fallback "9999".`,
          });
        }
        const hsn_sc = rawHsn || '9999';
        const uqc = normalizeGstUqc(line.unitSymbol);
        const rt = round2(Number(line.gstRate || 0));
        const key = `${hsn_sc}__${uqc}__${rt}`;
        const cur = hsnMap.get(key) || {
          hsn_sc,
          desc: (line.stockItemName || hsn_sc).slice(0, 30),
          uqc,
          qty: 0,
          txval: 0,
          rt,
          iamt: 0,
          camt: 0,
          samt: 0,
          csamt: 0,
        };
        cur.qty += hsnSign * Number(line.quantity || 0);
        cur.txval += hsnSign * paiseToRupees(line.taxablePaise);
        cur.iamt += hsnSign * paiseToRupees(line.igstPaise);
        cur.camt += hsnSign * paiseToRupees(line.cgstPaise);
        cur.samt += hsnSign * paiseToRupees(line.sgstPaise);
        cur.csamt += hsnSign * paiseToRupees(line.cessPaise);
        hsnMap.set(key, cur);
      }
    } else {
      issues.push({
        severity: 'warning',
        section: 'HSN',
        voucherNo: invNoRaw,
        message: 'Accounting-mode voucher has no inventory lines — HSN summary uses SAC "9983" / "OTH-OTHERS".',
      });
      for (const b of buckets) {
        const key = `9983__OTH-OTHERS__${b.rt}`;
        const cur = hsnMap.get(key) || {
          hsn_sc: '9983',
          desc: 'Services / Accounting Entry',
          uqc: 'OTH-OTHERS',
          qty: 0,
          txval: 0,
          rt: b.rt,
          iamt: 0,
          camt: 0,
          samt: 0,
          csamt: 0,
        };
        cur.qty += hsnSign * 1;
        cur.txval += hsnSign * b.txval;
        cur.iamt += hsnSign * b.iamt;
        cur.camt += hsnSign * b.camt;
        cur.samt += hsnSign * b.samt;
        cur.csamt += hsnSign * b.csamt;
        hsnMap.set(key, cur);
      }
    }

    // Route into official GSTR-1 table
    if (v.voucherType === 'Sales') {
      if (isExport) {
        const expTyp: 'WPAY' | 'WOPAY' = bTotals.iamt > 0 ? 'WPAY' : 'WOPAY';
        const arr = expMap.get(expTyp) || [];
        arr.push({
          inum: invNo,
          idt: dt,
          val,
          itms: buckets.map((b) => ({
            txval: b.txval,
            rt: b.rt,
            iamt: round2(b.iamt),
            csamt: round2(b.csamt),
          })),
        });
        expMap.set(expTyp, arr);
        stats.exp.count += 1;
        stats.exp.taxable += bTotals.taxable;
        stats.exp.tax += bTotals.tax;
      } else if (hasBuyerGstin) {
        const arr = b2bMap.get(buyerGstin) || [];
        arr.push({
          inum: invNo,
          idt: dt,
          val,
          pos,
          rchrg,
          inv_typ: 'R',
          itms: toPortalItms(buckets, !isInterstate),
        });
        b2bMap.set(buyerGstin, arr);
        stats.b2b.count += 1;
        stats.b2b.taxable += bTotals.taxable;
        stats.b2b.tax += bTotals.tax;
      } else if (isInterstate && val > b2clThresholdRupees) {
        const arr = b2clMap.get(pos) || [];
        arr.push({
          inum: invNo,
          idt: dt,
          val,
          itms: toPortalItms(buckets, false),
        });
        b2clMap.set(pos, arr);
        stats.b2cl.count += 1;
        stats.b2cl.taxable += bTotals.taxable;
        stats.b2cl.tax += bTotals.tax;
      } else {
        const splyTy: 'INTRA' | 'INTER' = isInterstate ? 'INTER' : 'INTRA';
        for (const b of buckets) {
          const key = `${splyTy}__${pos}__${b.rt}`;
          const cur = b2csMap.get(key) || {
            sply_ty: splyTy,
            pos,
            typ: 'OE' as const,
            rt: b.rt,
            txval: 0,
            iamt: 0,
            camt: 0,
            samt: 0,
            csamt: 0,
          };
          cur.txval += b.txval;
          cur.iamt += isInterstate ? b.iamt : 0;
          cur.camt += isInterstate ? 0 : b.camt;
          cur.samt += isInterstate ? 0 : b.samt;
          cur.csamt += b.csamt;
          b2csMap.set(key, cur);
        }
        stats.b2cs.count += 1;
        stats.b2cs.taxable += bTotals.taxable;
        stats.b2cs.tax += bTotals.tax;
      }
    } else {
      // Credit Note / Debit Note
      const ntty = v.voucherType === 'Credit Note' ? 'C' : 'D';
      const noteSign = ntty === 'C' ? -1 : 1;
      if (hasBuyerGstin) {
        const arr = cdnrMap.get(buyerGstin) || [];
        arr.push({
          ntty,
          nt_num: invNo,
          nt_dt: dt,
          p_gst: 'N',
          pos,
          rchrg,
          inv_typ: 'R',
          val,
          itms: toPortalItms(buckets, !isInterstate),
        });
        cdnrMap.set(buyerGstin, arr);
        stats.cdnr.count += 1;
        stats.cdnr.taxable += noteSign * bTotals.taxable;
        stats.cdnr.tax += noteSign * bTotals.tax;
      } else if (isExport || (isInterstate && val > b2clThresholdRupees)) {
        const typ = isExport ? (bTotals.iamt > 0 ? 'EXPWP' : 'EXPWOP') : 'B2CL';
        cdnurList.push({
          typ,
          ntty,
          nt_num: invNo,
          nt_dt: dt,
          p_gst: 'N',
          pos,
          val,
          itms: toPortalItms(buckets, false),
        });
        stats.cdnur.count += 1;
        stats.cdnur.taxable += noteSign * bTotals.taxable;
        stats.cdnur.tax += noteSign * bTotals.tax;
      } else {
        // GSTN rule: Unregistered intra-state / small inter-state CN/DN are netted inside B2CS
        const splyTy: 'INTRA' | 'INTER' = isInterstate ? 'INTER' : 'INTRA';
        for (const b of buckets) {
          const key = `${splyTy}__${pos}__${b.rt}`;
          const cur = b2csMap.get(key) || {
            sply_ty: splyTy,
            pos,
            typ: 'OE' as const,
            rt: b.rt,
            txval: 0,
            iamt: 0,
            camt: 0,
            samt: 0,
            csamt: 0,
          };
          cur.txval += noteSign * b.txval;
          cur.iamt += isInterstate ? noteSign * b.iamt : 0;
          cur.camt += isInterstate ? 0 : noteSign * b.camt;
          cur.samt += isInterstate ? 0 : noteSign * b.samt;
          cur.csamt += noteSign * b.csamt;
          b2csMap.set(key, cur);
        }
        stats.b2cs.taxable += noteSign * bTotals.taxable;
        stats.b2cs.tax += noteSign * bTotals.tax;
      }
    }
  }

  const b2b = Array.from(b2bMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([ctin, inv]) => ({ ctin, inv }));

  const b2cl = Array.from(b2clMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([pos, inv]) => ({ pos, inv }));

  const b2cs = Array.from(b2csMap.values())
    .map((r) => ({
      sply_ty: r.sply_ty,
      pos: r.pos,
      typ: r.typ,
      rt: r.rt,
      txval: round2(r.txval),
      ...(r.sply_ty === 'INTER'
        ? { iamt: round2(r.iamt) }
        : { camt: round2(r.camt), samt: round2(r.samt) }),
      csamt: round2(r.csamt),
    }))
    .sort((a, b) => a.pos.localeCompare(b.pos) || a.rt - b.rt);

  const cdnr = Array.from(cdnrMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([ctin, nt]) => ({ ctin, nt }));

  const exp = Array.from(expMap.entries()).map(([exp_typ, inv]) => ({ exp_typ, inv }));

  const hsnData = Array.from(hsnMap.values())
    .sort((a, b) => a.hsn_sc.localeCompare(b.hsn_sc) || a.rt - b.rt)
    .map((h, idx) => {
      const txval = round2(h.txval);
      const iamt = round2(h.iamt);
      const camt = round2(h.camt);
      const samt = round2(h.samt);
      const csamt = round2(h.csamt);
      stats.hsn.count += 1;
      stats.hsn.taxable += txval;
      stats.hsn.tax += iamt + camt + samt + csamt;
      return {
        num: idx + 1,
        hsn_sc: h.hsn_sc,
        desc: h.desc,
        uqc: h.uqc,
        qty: round2(h.qty),
        rt: h.rt,
        txval,
        iamt,
        camt,
        samt,
        csamt,
      };
    });

  // Document Issue (Table 13)
  const docDet = [
    buildDocIssueSeries(1, allPeriodDocs.filter((v) => v.voucherType === 'Sales')),
    buildDocIssueSeries(4, allPeriodDocs.filter((v) => v.voucherType === 'Debit Note')),
    buildDocIssueSeries(5, allPeriodDocs.filter((v) => v.voucherType === 'Credit Note')),
  ].filter(Boolean);

  const payload: Record<string, unknown> = {
    gstin: companyGstin || 'UNREGISTERED',
    fp,
    gt: round2(grossTurnoverRupees),
    cur_gt: round2(curGt),
    version: 'GST3.0.4',
    hash: 'hash',
    ...(b2b.length > 0 ? { b2b } : {}),
    ...(b2cl.length > 0 ? { b2cl } : {}),
    ...(b2cs.length > 0 ? { b2cs } : {}),
    ...(cdnr.length > 0 ? { cdnr } : {}),
    ...(cdnurList.length > 0 ? { cdnur: cdnurList } : {}),
    ...(exp.length > 0 ? { exp } : {}),
    ...(hsnData.length > 0 ? { hsn: { data: hsnData } } : {}),
    ...(docDet.length > 0 ? { doc_issue: { doc_det: docDet } } : {}),
  };

  const summary: Gstr1TableStat[] = [
    { key: 'b2b', label: 'B2B Invoices (4A,4B,6B,6C)', count: stats.b2b.count, taxable: round2(stats.b2b.taxable), tax: round2(stats.b2b.tax) },
    { key: 'b2cl', label: `B2CL Large (>₹${(b2clThresholdRupees / 100000).toFixed(b2clThresholdRupees % 100000 === 0 ? 0 : 1)}L)`, count: stats.b2cl.count, taxable: round2(stats.b2cl.taxable), tax: round2(stats.b2cl.tax) },
    { key: 'b2cs', label: 'B2CS Small (7)', count: stats.b2cs.count, taxable: round2(stats.b2cs.taxable), tax: round2(stats.b2cs.tax) },
    { key: 'cdnr', label: 'CDNR Notes Reg. (9B)', count: stats.cdnr.count, taxable: round2(stats.cdnr.taxable), tax: round2(stats.cdnr.tax) },
    { key: 'cdnur', label: 'CDNUR Notes Unreg. (9B)', count: stats.cdnur.count, taxable: round2(stats.cdnur.taxable), tax: round2(stats.cdnur.tax) },
    { key: 'exp', label: 'Exports (6A)', count: stats.exp.count, taxable: round2(stats.exp.taxable), tax: round2(stats.exp.tax) },
    { key: 'hsn', label: 'HSN Summary (12)', count: stats.hsn.count, taxable: round2(stats.hsn.taxable), tax: round2(stats.hsn.tax) },
    { key: 'doc_issue', label: 'Doc. Issued Series (13)', count: docDet.length, taxable: 0, tax: 0 },
  ];

  const totalTaxable = round2(
    stats.b2b.taxable + stats.b2cl.taxable + stats.b2cs.taxable + stats.cdnr.taxable + stats.cdnur.taxable + stats.exp.taxable
  );
  const totalTax = round2(
    stats.b2b.tax + stats.b2cl.tax + stats.b2cs.tax + stats.cdnr.tax + stats.cdnur.tax + stats.exp.tax
  );
  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;
  const fileName = `GSTR1_${companyGstin || 'COMPANY'}_${fp}.json`;

  return {
    payload,
    fp,
    companyGstin,
    fileName,
    summary,
    totalTaxable,
    totalTax,
    totalInvoices: postingDocs.length,
    issues,
    errorCount,
    warningCount,
  };
}

