import * as XLSX from 'xlsx';
import QRCode from 'qrcode';
import type { Company, CompanyDataset, Ledger, Voucher } from '../types/accounting';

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
