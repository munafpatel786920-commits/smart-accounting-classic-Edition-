import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Download,
  FileJson,
  FileSpreadsheet,
  QrCode,
  Search,
  Truck,
  Upload,
  X,
} from 'lucide-react';
import type { Company, CompanyDataset, Voucher } from '../types/accounting';
import { exportJsonFile, exportRowsToExcel } from '../utils/exportUtils';
import {
  buildEInvoiceJson,
  buildEWayBillJson,
  buildSampleGstr2bJson,
  buildUpiUri,
  generateQrDataUrl,
  getVoucherInvoiceTotalPaise,
  loadCompliancePrefs,
  parseGstr2File,
  reconcileGstr2b,
  saveCompliancePrefs,
  type CompliancePrefs,
  type Gstr2PortalRecord,
  type ReconStatus,
  type ThermalWidth,
} from '../utils/gstCompliance';
import { formatDateDisplay, formatMoney } from '../utils/money';

// ---------------------------------------------------------------------------
// 1. E-Invoice, E-Way Bill & UPI/Thermal Print Setup Desk
// ---------------------------------------------------------------------------

interface EInvoiceEWayScreenProps {
  isActive: boolean;
  company: Company;
  dataset: CompanyDataset;
  periodFrom: string;
  periodTo: string;
  onSaveVoucher: (voucher: Voucher) => Promise<void>;
  onOpenVoucher: (v: Voucher) => void;
  onNotify: (msg: string) => void;
  onBack: () => void;
}

export function EInvoiceEWayScreen({
  isActive,
  company,
  dataset,
  periodFrom,
  periodTo,
  onSaveVoucher,
  onOpenVoucher,
  onNotify,
  onBack,
}: EInvoiceEWayScreenProps) {
  const [deskTab, setDeskTab] = useState<'einvoice' | 'eway' | 'upi_pos'>('einvoice');
  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'done' | 'pending'>('all');
  const [fromDate, setFromDate] = useState(periodFrom || company.fyStart);
  const [toDate, setToDate] = useState(periodTo || company.fyEnd);
  const [editing, setEditing] = useState<Voucher | null>(null);
  const [saving, setSaving] = useState(false);

  // Edit form fields
  const [irn, setIrn] = useState('');
  const [ackNo, setAckNo] = useState('');
  const [ackDate, setAckDate] = useState('');
  const [placeOfSupply, setPlaceOfSupply] = useState('');
  const [ewbNo, setEwbNo] = useState('');
  const [ewbDate, setEwbDate] = useState('');
  const [ewbValidTill, setEwbValidTill] = useState('');
  const [transporterName, setTransporterName] = useState('');
  const [transporterId, setTransporterId] = useState('');
  const [vehicleNo, setVehicleNo] = useState('');
  const [transportMode, setTransportMode] = useState<'Road' | 'Rail' | 'Air' | 'Ship'>('Road');
  const [distanceKm, setDistanceKm] = useState('');

  const [qrPreview, setQrPreview] = useState<{ title: string; url: string; caption: string } | null>(null);

  // UPI & Thermal POS settings
  const [prefs, setPrefs] = useState<CompliancePrefs>(() => loadCompliancePrefs(company));
  const [sampleUpiQr, setSampleUpiQr] = useState('');

  useEffect(() => {
    setPrefs(loadCompliancePrefs(company));
  }, [company]);

  useEffect(() => {
    if (!prefs.upiId.trim()) {
      setSampleUpiQr('');
      return;
    }
    let cancelled = false;
    const uri = buildUpiUri({
      upiId: prefs.upiId,
      payeeName: prefs.upiPayeeName || company.name,
      amountRupees: 100,
      note: `${prefs.upiNotePrefix || 'Inv'}-TEST`,
    });
    generateQrDataUrl(uri, 160)
      .then((url) => {
        if (!cancelled) setSampleUpiQr(url);
      })
      .catch(() => {
        if (!cancelled) setSampleUpiQr('');
      });
    return () => {
      cancelled = true;
    };
  }, [prefs.upiId, prefs.upiPayeeName, prefs.upiNotePrefix, company.name]);

  useEffect(() => {
    if (!isActive) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (qrPreview) {
          e.preventDefault();
          setQrPreview(null);
        } else if (editing) {
          e.preventDefault();
          setEditing(null);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isActive, editing, qrPreview]);

  const fmt = (p: number) =>
    formatMoney(p, {
      symbol: company.currencySymbol,
      decimals: company.decimalPlaces,
      showZero: true,
    });

  const eligibleVouchers = useMemo(() => {
    const allowedTypes =
      deskTab === 'einvoice'
        ? new Set(['Sales', 'Credit Note', 'Debit Note'])
        : new Set(['Sales', 'Purchase', 'Delivery Note', 'Credit Note', 'Debit Note']);
    return dataset.vouchers
      .filter((v) => {
        if (v.isCancelled || v.isOptional) return false;
        if (!allowedTypes.has(v.voucherType)) return false;
        if (v.date < fromDate || v.date > toDate) return false;
        if (deskTab === 'einvoice') {
          if (filterMode === 'done' && !v.irn) return false;
          if (filterMode === 'pending' && v.irn) return false;
        } else if (deskTab === 'eway') {
          if (filterMode === 'done' && !v.ewbNo) return false;
          if (filterMode === 'pending' && v.ewbNo) return false;
        }
        if (search.trim()) {
          const q = search.toLowerCase();
          return (
            (v.voucherNo || '').toLowerCase().includes(q) ||
            (v.partyLedgerName || '').toLowerCase().includes(q) ||
            (v.partyGstin || '').toLowerCase().includes(q) ||
            (v.irn || '').toLowerCase().includes(q) ||
            (v.ewbNo || '').toLowerCase().includes(q)
          );
        }
        return true;
      })
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  }, [dataset.vouchers, deskTab, filterMode, fromDate, toDate, search]);

  const stats = useMemo(() => {
    const salesScope = dataset.vouchers.filter(
      (v) =>
        !v.isCancelled &&
        !v.isOptional &&
        v.date >= fromDate &&
        v.date <= toDate &&
        (v.voucherType === 'Sales' || v.voucherType === 'Credit Note' || v.voucherType === 'Debit Note')
    );
    const ewbScope = dataset.vouchers.filter(
      (v) =>
        !v.isCancelled &&
        !v.isOptional &&
        v.date >= fromDate &&
        v.date <= toDate &&
        (v.voucherType === 'Sales' || v.voucherType === 'Purchase' || v.voucherType === 'Delivery Note')
    );
    return {
      einvTotal: salesScope.length,
      einvDone: salesScope.filter((v) => Boolean(v.irn)).length,
      ewbTotal: ewbScope.length,
      ewbDone: ewbScope.filter((v) => Boolean(v.ewbNo)).length,
      ewbThresholdPending: ewbScope.filter(
        (v) => !v.ewbNo && getVoucherInvoiceTotalPaise(v) >= 5000000
      ).length,
    };
  }, [dataset.vouchers, fromDate, toDate]);

  const openEditor = (v: Voucher) => {
    setEditing(v);
    setIrn(v.irn || '');
    setAckNo(v.ackNo || '');
    setAckDate(v.ackDate || v.date);
    setPlaceOfSupply(v.placeOfSupply || '');
    setEwbNo(v.ewbNo || '');
    setEwbDate(v.ewbDate || v.date);
    setEwbValidTill(v.ewbValidTill || '');
    setTransporterName(v.transporterName || '');
    setTransporterId(v.transporterId || '');
    setVehicleNo(v.vehicleNo || '');
    setTransportMode(v.transportMode || 'Road');
    setDistanceKm(v.distanceKm ? String(v.distanceKm) : '');
  };

  const handleSaveDetails = async () => {
    if (!editing) return;
    setSaving(true);
    try {
      const updated: Voucher = {
        ...editing,
        irn: irn.trim() || undefined,
        ackNo: ackNo.trim() || undefined,
        ackDate: ackDate.trim() || undefined,
        placeOfSupply: placeOfSupply.trim() || undefined,
        ewbNo: ewbNo.trim() || undefined,
        ewbDate: ewbDate.trim() || undefined,
        ewbValidTill: ewbValidTill.trim() || undefined,
        transporterName: transporterName.trim() || undefined,
        transporterId: transporterId.trim().toUpperCase() || undefined,
        vehicleNo: vehicleNo.trim().toUpperCase() || undefined,
        transportMode,
        distanceKm: Number(distanceKm) > 0 ? Number(distanceKm) : undefined,
        signedQrCode: irn.trim()
          ? JSON.stringify({
              SellerGstin: company.gstin || '',
              BuyerGstin: editing.partyGstin || 'URP',
              DocNo: editing.voucherNo,
              DocDt: editing.date,
              TotInvVal: (getVoucherInvoiceTotalPaise(editing) / 100).toFixed(2),
              Irn: irn.trim(),
            })
          : undefined,
      };
      await onSaveVoucher(updated);
      onNotify(`Compliance details saved for ${editing.voucherType} #${editing.voucherNo}.`);
      setEditing(null);
    } catch (e) {
      onNotify(e instanceof Error ? e.message : 'Failed to save compliance details.');
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadEInv = (v: Voucher) => {
    const payload = buildEInvoiceJson(company, dataset, v);
    exportJsonFile(payload, `EInvoice_${v.voucherNo.replace(/[^a-zA-Z0-9_-]/g, '_')}`);
    onNotify(`Downloaded NIC v1.1 E-Invoice JSON for #${v.voucherNo}.`);
  };

  const handleDownloadEwb = (v: Voucher) => {
    const payload = buildEWayBillJson(company, dataset, v);
    exportJsonFile(payload, `EWayBill_${v.voucherNo.replace(/[^a-zA-Z0-9_-]/g, '_')}`);
    onNotify(`Downloaded E-Way Bill JSON for #${v.voucherNo}.`);
  };

  const handlePreviewIrnQr = async (v: Voucher) => {
    const data = v.signedQrCode || (v.irn ? `IRN:${v.irn}|Doc:${v.voucherNo}|Amt:${(getVoucherInvoiceTotalPaise(v) / 100).toFixed(2)}` : '');
    if (!data) {
      onNotify('Record an IRN first to preview its QR code.');
      return;
    }
    const url = await generateQrDataUrl(data, 200);
    setQrPreview({
      title: `IRN QR — ${v.voucherType} #${v.voucherNo}`,
      url,
      caption: `IRN: ${v.irn || '—'}${v.ackNo ? ` · Ack: ${v.ackNo}` : ''}`,
    });
  };

  const handleSavePrefs = () => {
    saveCompliancePrefs(company.id, {
      ...prefs,
      upiId: prefs.upiId.trim(),
      upiPayeeName: prefs.upiPayeeName.trim() || company.name,
    });
    onNotify('UPI QR & Thermal POS receipt settings saved.');
  };

  return (
    <div className="p-3 sm:p-4 space-y-3 w-full">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--sa-border-strong)]">
        <div className="flex items-center gap-2.5">
          <button type="button" onClick={onBack} className="sa-btn py-1 px-2">
            <ArrowLeft className="w-3.5 h-3.5" />
          </button>
          <div>
            <h1 className="font-display text-[17px] font-bold text-[var(--sa-text)]">
              E-Invoice, E-Way Bill &amp; POS / UPI Setup
            </h1>
            <p className="text-[12px] text-[var(--sa-muted)]">
              Portal-ready JSON export (NIC v1.1 &amp; EWB v1.0), IRN/EWB tracking, UPI QR &amp; thermal receipt config
            </p>
          </div>
        </div>
        <div className="inline-flex border border-[var(--sa-border-strong)] rounded-[2px] bg-[var(--sa-surface-alt)] p-0.5">
          {(
            [
              ['einvoice', 'E-Invoice (IRN)'],
              ['eway', 'E-Way Bill'],
              ['upi_pos', 'UPI QR & Thermal Print'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setDeskTab(id);
                setFilterMode('all');
              }}
              className={`px-3 py-1 text-[12.5px] font-semibold rounded-[2px] cursor-pointer whitespace-nowrap ${
                deskTab === id
                  ? 'bg-[var(--sa-navy)] text-white'
                  : 'text-[var(--sa-muted)] hover:text-[var(--sa-text)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <div className="sa-card px-3 py-2">
          <div className="text-[11px] uppercase tracking-wider text-[var(--sa-muted)] font-semibold">
            E-Invoice Recorded
          </div>
          <div className="text-[18px] font-mono font-bold text-[var(--sa-text)]">
            {stats.einvDone} / {stats.einvTotal}
          </div>
        </div>
        <div className="sa-card px-3 py-2">
          <div className="text-[11px] uppercase tracking-wider text-[var(--sa-muted)] font-semibold">
            E-Way Bills Active
          </div>
          <div className="text-[18px] font-mono font-bold text-[var(--sa-accent-text)]">
            {stats.ewbDone} / {stats.ewbTotal}
          </div>
        </div>
        <div className="sa-card px-3 py-2">
          <div className="text-[11px] uppercase tracking-wider text-[var(--sa-muted)] font-semibold">
            EWB Pending (&ge; ₹50k)
          </div>
          <div className="text-[18px] font-mono font-bold text-[var(--sa-danger)]">
            {stats.ewbThresholdPending}
          </div>
        </div>
        <div className="sa-card px-3 py-2">
          <div className="text-[11px] uppercase tracking-wider text-[var(--sa-muted)] font-semibold">
            UPI QR on Print
          </div>
          <div className="text-[14px] font-semibold text-[var(--sa-text)] truncate mt-1">
            {prefs.upiId ? `${prefs.upiId} (${prefs.thermalWidth})` : 'Not configured'}
          </div>
        </div>
      </div>

      {deskTab === 'upi_pos' ? (
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_280px] gap-3">
          <div className="sa-card p-4 space-y-3">
            <div className="text-[14px] font-bold text-[var(--sa-text)] pb-1.5 border-b border-[var(--sa-border)]">
              Invoice UPI QR Code &amp; Thermal Receipt Configuration
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="sa-form-label">Merchant UPI ID (VPA) *</span>
                <input
                  className="sa-input w-full font-mono"
                  placeholder="e.g. myshop@okaxis or 9876543210@ybl"
                  value={prefs.upiId}
                  onChange={(e) => setPrefs((p) => ({ ...p, upiId: e.target.value }))}
                />
              </label>
              <label className="space-y-1">
                <span className="sa-form-label">Payee / Business Name</span>
                <input
                  className="sa-input w-full"
                  placeholder={company.name}
                  value={prefs.upiPayeeName}
                  onChange={(e) => setPrefs((p) => ({ ...p, upiPayeeName: e.target.value }))}
                />
              </label>
              <label className="space-y-1">
                <span className="sa-form-label">UPI Payment Note Prefix</span>
                <input
                  className="sa-input w-full"
                  placeholder="Inv"
                  value={prefs.upiNotePrefix}
                  onChange={(e) => setPrefs((p) => ({ ...p, upiNotePrefix: e.target.value }))}
                />
              </label>
              <label className="space-y-1">
                <span className="sa-form-label">Thermal / POS Paper Width</span>
                <select
                  className="sa-input w-full"
                  value={prefs.thermalWidth}
                  onChange={(e) =>
                    setPrefs((p) => ({ ...p, thermalWidth: e.target.value as ThermalWidth }))
                  }
                >
                  <option value="80mm">80mm (Standard Retail POS)</option>
                  <option value="58mm">58mm (Compact Bluetooth Printer)</option>
                </select>
              </label>
            </div>
            <label className="space-y-1 block">
              <span className="sa-form-label">Thermal Receipt Footer Note</span>
              <input
                className="sa-input w-full"
                placeholder="Thank you! Visit again."
                value={prefs.thermalFooterNote}
                onChange={(e) => setPrefs((p) => ({ ...p, thermalFooterNote: e.target.value }))}
              />
            </label>
            <label className="inline-flex items-center gap-2 text-[13px] font-medium cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={prefs.showUpiQrOnInvoice}
                onChange={(e) =>
                  setPrefs((p) => ({ ...p, showUpiQrOnInvoice: e.target.checked }))
                }
              />
              <span>Automatically show scannable UPI QR Code on Sales Invoices &amp; Thermal Receipts</span>
            </label>
            <div className="pt-2 flex items-center justify-end gap-2 border-t border-[var(--sa-border)]">
              <button type="button" onClick={handleSavePrefs} className="sa-btn-primary">
                Save UPI &amp; POS Settings
              </button>
            </div>
          </div>

          <div className="sa-card p-4 flex flex-col items-center justify-center text-center gap-2">
            <div className="text-[12px] font-bold uppercase tracking-wider text-[var(--sa-muted)]">
              Live Test Scan QR
            </div>
            {sampleUpiQr ? (
              <img
                src={sampleUpiQr}
                alt="UPI QR Preview"
                className="w-40 h-40 border border-[var(--sa-border)] bg-white p-1"
              />
            ) : (
              <div className="w-40 h-40 border border-dashed border-[var(--sa-border-strong)] flex flex-col items-center justify-center text-[var(--sa-muted)] p-3 text-[12px]">
                <QrCode className="w-8 h-8 mb-1 opacity-50" />
                Enter your UPI ID to preview QR
              </div>
            )}
            <div className="text-[12px] font-mono text-[var(--sa-text)] break-all">
              {prefs.upiId || '—'}
            </div>
            <div className="text-[11px] text-[var(--sa-muted)]">
              Test ₹100 UPI QR (GPay / PhonePe / Paytm compatible)
            </div>
          </div>
        </div>
      ) : (
        <>
          {/* Filter Bar */}
          <div className="sa-card p-2.5 flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--sa-muted)]" />
              <input
                className="sa-input w-full pl-8"
                placeholder="Search invoice no, party, GSTIN, IRN or EWB..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <input
              type="date"
              className="sa-input"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
            />
            <span className="text-[12px] text-[var(--sa-muted)]">to</span>
            <input
              type="date"
              className="sa-input"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
            />
            <select
              className="sa-input"
              value={filterMode}
              onChange={(e) => setFilterMode(e.target.value as 'all' | 'done' | 'pending')}
            >
              <option value="all">All Status</option>
              <option value="pending">
                {deskTab === 'einvoice' ? 'IRN Pending' : 'EWB Pending'}
              </option>
              <option value="done">
                {deskTab === 'einvoice' ? 'IRN Recorded' : 'EWB Generated'}
              </option>
            </select>
          </div>

          {/* Table */}
          <div className="sa-card overflow-x-auto">
            <table className="w-full border-collapse text-[13px]">
              <thead>
                <tr className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] text-[var(--sa-text-secondary)]">
                  <th className="px-3 py-2 text-left">Date</th>
                  <th className="px-3 py-2 text-left">Type / Doc No</th>
                  <th className="px-3 py-2 text-left">Party &amp; GSTIN</th>
                  <th className="px-3 py-2 text-right">Amount</th>
                  <th className="px-3 py-2 text-left">
                    {deskTab === 'einvoice' ? 'IRN / Ack Status' : 'E-Way Bill / Vehicle'}
                  </th>
                  <th className="px-3 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--sa-border)]">
                {eligibleVouchers.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-3 py-8 text-center text-[var(--sa-muted)]">
                      No matching vouchers found in this period.
                    </td>
                  </tr>
                ) : (
                  eligibleVouchers.map((v) => {
                    const tot = getVoucherInvoiceTotalPaise(v);
                    const needsEwb = deskTab === 'eway' && !v.ewbNo && tot >= 5000000;
                    return (
                      <tr key={v.id} className="hover:bg-[var(--sa-surface-hover)]">
                        <td className="px-3 py-2 font-mono whitespace-nowrap">
                          {formatDateDisplay(v.date, company.dateFormat)}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => onOpenVoucher(v)}
                            className="font-semibold text-[var(--sa-navy)] dark:text-[var(--sa-primary)] hover:underline cursor-pointer"
                          >
                            {v.voucherNo}
                          </button>
                          <div className="text-[11px] text-[var(--sa-muted)]">{v.voucherType}</div>
                        </td>
                        <td className="px-3 py-2">
                          <div className="font-medium text-[var(--sa-text)]">
                            {v.partyLedgerName || 'Cash / Counter Party'}
                          </div>
                          <div className="text-[11px] font-mono text-[var(--sa-muted)]">
                            {v.partyGstin || 'URP / Unregistered'}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold">
                          {fmt(tot)}
                        </td>
                        <td className="px-3 py-2">
                          {deskTab === 'einvoice' ? (
                            v.irn ? (
                              <div>
                                <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-emerald-700 dark:text-emerald-400">
                                  <CheckCircle2 className="w-3.5 h-3.5" /> IRN Recorded
                                </span>
                                <div className="text-[10.5px] font-mono text-[var(--sa-muted)] truncate max-w-[200px]">
                                  {v.irn}
                                </div>
                              </div>
                            ) : (
                              <span className="text-[11.5px] text-amber-700 dark:text-amber-400 font-medium">
                                Pending IRN
                              </span>
                            )
                          ) : v.ewbNo ? (
                            <div>
                              <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-emerald-700 dark:text-emerald-400">
                                <Truck className="w-3.5 h-3.5" /> {v.ewbNo}
                              </span>
                              <div className="text-[10.5px] text-[var(--sa-muted)]">
                                {v.vehicleNo || v.transporterName || v.transportMode || 'Road'}
                                {v.distanceKm ? ` · ${v.distanceKm} km` : ''}
                              </div>
                            </div>
                          ) : needsEwb ? (
                            <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-[var(--sa-danger)]">
                              <AlertTriangle className="w-3.5 h-3.5" /> Required (&ge; ₹50k)
                            </span>
                          ) : (
                            <span className="text-[11.5px] text-[var(--sa-muted)]">Not Generated</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditor(v)}
                              className="sa-btn py-1 px-2 text-[11.5px]"
                            >
                              Edit Details
                            </button>
                            {deskTab === 'einvoice' ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleDownloadEInv(v)}
                                  className="sa-btn py-1 px-2 text-[11.5px]"
                                  title="Download NIC E-Invoice v1.1 JSON"
                                >
                                  <FileJson className="w-3.5 h-3.5" />
                                  <span>JSON</span>
                                </button>
                                {v.irn && (
                                  <button
                                    type="button"
                                    onClick={() => void handlePreviewIrnQr(v)}
                                    className="sa-btn py-1 px-2 text-[11.5px]"
                                    title="Preview IRN QR Code"
                                  >
                                    <QrCode className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleDownloadEwb(v)}
                                className="sa-btn py-1 px-2 text-[11.5px]"
                                title="Download E-Way Bill JSON v1.0.0421"
                              >
                                <FileJson className="w-3.5 h-3.5" />
                                <span>EWB JSON</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* Editor Modal */}
      {editing && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/55 flex items-center justify-center p-4"
          onClick={() => setEditing(null)}
        >
          <div
            className="w-full max-w-2xl bg-[var(--sa-surface)] border border-[var(--sa-border-strong)] rounded-[3px] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-[var(--sa-navy)] text-white px-4 py-2.5 flex items-center justify-between">
              <div className="font-display font-bold text-[14px]">
                E-Invoice &amp; E-Way Bill Details — {editing.voucherType} #{editing.voucherNo}
              </div>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="p-0.5 hover:bg-white/15 rounded-[2px] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-4 max-h-[75vh] overflow-y-auto">
              <div>
                <div className="text-[12px] font-bold uppercase tracking-wider text-[var(--sa-muted)] mb-2">
                  E-Invoice (IRP Portal) Details
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="sm:col-span-2 space-y-1">
                    <span className="sa-form-label">IRN (Invoice Reference Number)</span>
                    <input
                      className="sa-input w-full font-mono text-[12px]"
                      placeholder="Paste 64-character IRN from IRP Portal"
                      value={irn}
                      onChange={(e) => setIrn(e.target.value)}
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="sa-form-label">Ack Number</span>
                    <input
                      className="sa-input w-full font-mono"
                      value={ackNo}
                      onChange={(e) => setAckNo(e.target.value)}
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="sa-form-label">Ack Date</span>
                    <input
                      type="date"
                      className="sa-input w-full"
                      value={ackDate}
                      onChange={(e) => setAckDate(e.target.value)}
                    />
                  </label>
                  <label className="sm:col-span-2 space-y-1">
                    <span className="sa-form-label">Place of Supply (State)</span>
                    <input
                      className="sa-input w-full"
                      placeholder="e.g. Gujarat (24)"
                      value={placeOfSupply}
                      onChange={(e) => setPlaceOfSupply(e.target.value)}
                    />
                  </label>
                </div>
              </div>

              <div className="border-t border-[var(--sa-border)] pt-3">
                <div className="text-[12px] font-bold uppercase tracking-wider text-[var(--sa-muted)] mb-2">
                  E-Way Bill &amp; Transport Details
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <label className="space-y-1">
                    <span className="sa-form-label">E-Way Bill No (12 digits)</span>
                    <input
                      className="sa-input w-full font-mono"
                      value={ewbNo}
                      onChange={(e) => setEwbNo(e.target.value)}
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="sa-form-label">EWB Date</span>
                    <input
                      type="date"
                      className="sa-input w-full"
                      value={ewbDate}
                      onChange={(e) => setEwbDate(e.target.value)}
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="sa-form-label">Valid Till</span>
                    <input
                      type="date"
                      className="sa-input w-full"
                      value={ewbValidTill}
                      onChange={(e) => setEwbValidTill(e.target.value)}
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="sa-form-label">Transporter Name</span>
                    <input
                      className="sa-input w-full"
                      value={transporterName}
                      onChange={(e) => setTransporterName(e.target.value)}
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="sa-form-label">Transporter ID / GSTIN</span>
                    <input
                      className="sa-input w-full font-mono uppercase"
                      value={transporterId}
                      onChange={(e) => setTransporterId(e.target.value)}
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="sa-form-label">Vehicle Number</span>
                    <input
                      className="sa-input w-full font-mono uppercase"
                      placeholder="GJ01AB1234"
                      value={vehicleNo}
                      onChange={(e) => setVehicleNo(e.target.value)}
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="sa-form-label">Transport Mode</span>
                    <select
                      className="sa-input w-full"
                      value={transportMode}
                      onChange={(e) =>
                        setTransportMode(e.target.value as 'Road' | 'Rail' | 'Air' | 'Ship')
                      }
                    >
                      <option value="Road">Road</option>
                      <option value="Rail">Rail</option>
                      <option value="Air">Air</option>
                      <option value="Ship">Ship</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="sa-form-label">Distance (km)</span>
                    <input
                      type="number"
                      min="0"
                      className="sa-input w-full font-mono"
                      value={distanceKm}
                      onChange={(e) => setDistanceKm(e.target.value)}
                    />
                  </label>
                </div>
              </div>
            </div>
            <div className="px-4 py-2.5 bg-[var(--sa-surface-alt)] border-t border-[var(--sa-border)] flex flex-wrap items-center justify-between gap-2">
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => handleDownloadEInv(editing)}
                  className="sa-btn text-[12px]"
                >
                  <Download className="w-3.5 h-3.5" /> E-Inv JSON
                </button>
                <button
                  type="button"
                  onClick={() => handleDownloadEwb(editing)}
                  className="sa-btn text-[12px]"
                >
                  <Download className="w-3.5 h-3.5" /> EWB JSON
                </button>
              </div>
              <div className="flex gap-2">
                <button type="button" onClick={() => setEditing(null)} className="sa-btn">
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveDetails()}
                  className="sa-btn-primary"
                >
                  {saving ? 'Saving...' : 'Save Details'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* QR Preview Modal */}
      {qrPreview && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          onClick={() => setQrPreview(null)}
        >
          <div
            className="bg-[var(--sa-surface)] border border-[var(--sa-border-strong)] rounded-[3px] p-4 max-w-sm w-full text-center space-y-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="font-bold text-[14px] text-[var(--sa-text)]">{qrPreview.title}</div>
            <img
              src={qrPreview.url}
              alt={qrPreview.title}
              className="w-48 h-48 mx-auto border border-[var(--sa-border)] bg-white p-1"
            />
            <div className="text-[11px] font-mono text-[var(--sa-muted)] break-all">
              {qrPreview.caption}
            </div>
            <button type="button" onClick={() => setQrPreview(null)} className="sa-btn-primary">
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 2. GSTR-2A / 2B Reconciliation Screen
// ---------------------------------------------------------------------------

interface Gstr2bReconciliationScreenProps {
  company: Company;
  dataset: CompanyDataset;
  periodFrom: string;
  periodTo: string;
  onOpenVoucher: (v: Voucher) => void;
  onNotify: (msg: string) => void;
  onBack: () => void;
}

export function Gstr2bReconciliationScreen({
  company,
  dataset,
  periodFrom,
  periodTo,
  onOpenVoucher,
  onNotify,
  onBack,
}: Gstr2bReconciliationScreenProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [fromDate, setFromDate] = useState(periodFrom || company.fyStart);
  const [toDate, setToDate] = useState(periodTo || company.fyEnd);
  const [tolerance, setTolerance] = useState(2);
  const [portalRecords, setPortalRecords] = useState<Gstr2PortalRecord[]>([]);
  const [uploadedName, setUploadedName] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | ReconStatus>('all');
  const [search, setSearch] = useState('');
  const [err, setErr] = useState('');

  const fmt = (p: number) =>
    formatMoney(p, {
      symbol: company.currencySymbol,
      decimals: company.decimalPlaces,
      showZero: true,
    });

  const rows = useMemo(
    () => reconcileGstr2b(dataset, portalRecords, fromDate, toDate, tolerance),
    [dataset, portalRecords, fromDate, toDate, tolerance]
  );

  const counts = useMemo(() => {
    const c = {
      matched: 0,
      mismatch: 0,
      missing_in_books: 0,
      missing_in_portal: 0,
      itcRiskPaise: 0,
    };
    for (const r of rows) {
      c[r.status] += 1;
      if (r.status === 'missing_in_portal') c.itcRiskPaise += r.bookTaxPaise;
      else if (r.status === 'mismatch') c.itcRiskPaise += Math.abs(r.bookTaxPaise - r.portalTaxPaise);
    }
    return c;
  }, [rows]);

  const filtered = useMemo(() => {
    return rows.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          r.supplierName.toLowerCase().includes(q) ||
          r.supplierGstin.toLowerCase().includes(q) ||
          r.invoiceNo.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [rows, statusFilter, search]);

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErr('');
    try {
      const parsed = await parseGstr2File(file);
      if (parsed.length === 0) {
        setErr('No valid GSTR-2A/2B invoices found in that file.');
        return;
      }
      setPortalRecords(parsed);
      setUploadedName(`${file.name} (${parsed.length} portal bills)`);
      onNotify(`Loaded ${parsed.length} GSTR-2A/2B records from ${file.name}.`);
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : 'Could not parse uploaded file.');
    }
  };

  const handleLoadSample = () => {
    const sample = buildSampleGstr2bJson(dataset, fromDate, toDate);
    exportJsonFile(sample, `Sample_GSTR2B_${company.name.replace(/[^a-zA-Z0-9]+/g, '_')}`);
    // Also auto-load it into the viewer so user gets instant demo feedback
    const recs: Gstr2PortalRecord[] = [];
    for (const sup of sample.data.docdata.b2b) {
      for (const inv of sup.inv) {
        const it = inv.items[0];
        recs.push({
          key: `${sup.ctin}__${inv.inum}`,
          supplierGstin: sup.ctin,
          supplierName: sup.trdnm,
          invoiceNo: inv.inum,
          invoiceDate: inv.dt,
          taxablePaise: Math.round((it?.txval || 0) * 100),
          cgstPaise: Math.round((it?.cgst || 0) * 100),
          sgstPaise: Math.round((it?.sgst || 0) * 100),
          igstPaise: Math.round((it?.igst || 0) * 100),
          cessPaise: 0,
          totalPaise: Math.round((inv.val || 0) * 100),
        });
      }
    }
    setPortalRecords(recs);
    setUploadedName(`Sample_GSTR2B.json (${recs.length} portal bills)`);
    onNotify(`Sample GSTR-2B loaded & downloaded (${recs.length} supplier bills).`);
  };

  const handleExport = () => {
    const exportData = filtered.map((r) => ({
      Status: r.status.replace(/_/g, ' ').toUpperCase(),
      SupplierGSTIN: r.supplierGstin,
      SupplierName: r.supplierName,
      InvoiceNo: r.invoiceNo,
      Date: r.invoiceDate,
      BooksTotal: Number((r.bookTotalPaise / 100).toFixed(2)),
      PortalTotal: Number((r.portalTotalPaise / 100).toFixed(2)),
      Difference: Number((r.diffPaise / 100).toFixed(2)),
      BooksTax: Number((r.bookTaxPaise / 100).toFixed(2)),
      PortalTax: Number((r.portalTaxPaise / 100).toFixed(2)),
      Remarks: r.note,
    }));
    exportRowsToExcel(exportData, 'GSTR2B_Recon', `GSTR2B_Reconciliation_${fromDate}_${toDate}`);
    onNotify('Exported GSTR-2A/2B reconciliation Excel report.');
  };

  const statusBadge = (s: ReconStatus) => {
    if (s === 'matched') {
      return (
        <span className="text-[11.5px] font-semibold text-emerald-700 dark:text-emerald-400">
          Matched
        </span>
      );
    }
    if (s === 'mismatch') {
      return (
        <span className="text-[11.5px] font-semibold text-amber-700 dark:text-amber-400">
          Mismatch
        </span>
      );
    }
    if (s === 'missing_in_books') {
      return (
        <span className="text-[11.5px] font-semibold text-blue-700 dark:text-blue-400">
          Missing in Books
        </span>
      );
    }
    return (
      <span className="text-[11.5px] font-semibold text-[var(--sa-danger)]">
        Missing in 2B
      </span>
    );
  };

  return (
    <div className="p-3 sm:p-4 space-y-3 w-full">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--sa-border-strong)]">
        <div className="flex items-center gap-2.5">
          <button type="button" onClick={onBack} className="sa-btn py-1 px-2">
            <ArrowLeft className="w-3.5 h-3.5" />
          </button>
          <div>
            <h1 className="font-display text-[17px] font-bold text-[var(--sa-text)]">
              GSTR-2A / 2B Reconciliation
            </h1>
            <p className="text-[12px] text-[var(--sa-muted)]">
              Upload GST Portal JSON, Excel (.xlsx) or CSV to auto-match supplier bills against your Purchase Register
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <input
            ref={fileRef}
            type="file"
            accept=".json,.xlsx,.xls,.csv"
            className="hidden"
            onChange={(e) => void handleFile(e)}
          />
          <button type="button" onClick={() => fileRef.current?.click()} className="sa-btn-primary">
            <Upload className="w-3.5 h-3.5" />
            <span>Upload GSTR-2A/2B</span>
          </button>
          <button type="button" onClick={handleLoadSample} className="sa-btn">
            <FileJson className="w-3.5 h-3.5" />
            <span>Test Sample 2B</span>
          </button>
          <button
            type="button"
            disabled={filtered.length === 0}
            onClick={handleExport}
            className="sa-btn"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>Export Excel</span>
          </button>
        </div>
      </div>

      {err && (
        <div className="px-3 py-2 rounded-[2px] border border-red-300 bg-red-50 text-red-700 text-[12.5px]">
          {err}
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-2.5">
        <button
          type="button"
          onClick={() => setStatusFilter('matched')}
          className="sa-card px-3 py-2 text-left hover:bg-[var(--sa-surface-hover)] cursor-pointer"
        >
          <div className="text-[11px] uppercase tracking-wider text-[var(--sa-muted)] font-semibold">
            Matched Bills
          </div>
          <div className="text-[18px] font-mono font-bold text-emerald-700 dark:text-emerald-400">
            {counts.matched}
          </div>
        </button>
        <button
          type="button"
          onClick={() => setStatusFilter('mismatch')}
          className="sa-card px-3 py-2 text-left hover:bg-[var(--sa-surface-hover)] cursor-pointer"
        >
          <div className="text-[11px] uppercase tracking-wider text-[var(--sa-muted)] font-semibold">
            Amount Mismatch
          </div>
          <div className="text-[18px] font-mono font-bold text-amber-700 dark:text-amber-400">
            {counts.mismatch}
          </div>
        </button>
        <button
          type="button"
          onClick={() => setStatusFilter('missing_in_books')}
          className="sa-card px-3 py-2 text-left hover:bg-[var(--sa-surface-hover)] cursor-pointer"
        >
          <div className="text-[11px] uppercase tracking-wider text-[var(--sa-muted)] font-semibold">
            Missing in Books
          </div>
          <div className="text-[18px] font-mono font-bold text-blue-700 dark:text-blue-400">
            {counts.missing_in_books}
          </div>
        </button>
        <button
          type="button"
          onClick={() => setStatusFilter('missing_in_portal')}
          className="sa-card px-3 py-2 text-left hover:bg-[var(--sa-surface-hover)] cursor-pointer"
        >
          <div className="text-[11px] uppercase tracking-wider text-[var(--sa-muted)] font-semibold">
            Missing in 2B
          </div>
          <div className="text-[18px] font-mono font-bold text-[var(--sa-danger)]">
            {counts.missing_in_portal}
          </div>
        </button>
        <div className="sa-card px-3 py-2 col-span-2 lg:col-span-1">
          <div className="text-[11px] uppercase tracking-wider text-[var(--sa-muted)] font-semibold">
            ITC at Risk
          </div>
          <div className="text-[17px] font-mono font-bold text-[var(--sa-danger)]">
            {fmt(counts.itcRiskPaise)}
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="sa-card p-2.5 flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--sa-muted)]" />
          <input
            className="sa-input w-full pl-8"
            placeholder="Filter by supplier, GSTIN, or invoice no..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <input
          type="date"
          className="sa-input"
          value={fromDate}
          onChange={(e) => setFromDate(e.target.value)}
        />
        <span className="text-[12px] text-[var(--sa-muted)]">to</span>
        <input
          type="date"
          className="sa-input"
          value={toDate}
          onChange={(e) => setToDate(e.target.value)}
        />
        <label className="inline-flex items-center gap-1.5 text-[12px] text-[var(--sa-muted)]">
          <span>Tolerance ₹</span>
          <input
            type="number"
            min="0"
            className="sa-input w-16 font-mono text-right"
            value={tolerance}
            onChange={(e) => setTolerance(Math.max(0, Number(e.target.value) || 0))}
          />
        </label>
        <select
          className="sa-input"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'all' | ReconStatus)}
        >
          <option value="all">All ({rows.length})</option>
          <option value="matched">Matched ({counts.matched})</option>
          <option value="mismatch">Mismatch ({counts.mismatch})</option>
          <option value="missing_in_books">Missing in Books ({counts.missing_in_books})</option>
          <option value="missing_in_portal">Missing in 2B ({counts.missing_in_portal})</option>
        </select>
        {uploadedName && (
          <span className="text-[11.5px] font-medium text-[var(--sa-accent-text)] ml-auto">
            Loaded: {uploadedName}
          </span>
        )}
      </div>

      {/* Table */}
      <div className="sa-card overflow-x-auto">
        <table className="w-full border-collapse text-[13px]">
          <thead>
            <tr className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] text-[var(--sa-text-secondary)]">
              <th className="px-3 py-2 text-left">Status</th>
              <th className="px-3 py-2 text-left">Supplier / GSTIN</th>
              <th className="px-3 py-2 text-left">Invoice No / Date</th>
              <th className="px-3 py-2 text-right">Books Total</th>
              <th className="px-3 py-2 text-right">Portal Total</th>
              <th className="px-3 py-2 text-right">Diff</th>
              <th className="px-3 py-2 text-right">Books Tax</th>
              <th className="px-3 py-2 text-right">Portal Tax</th>
              <th className="px-3 py-2 text-left">Remarks</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--sa-border)]">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={9} className="px-3 py-10 text-center text-[var(--sa-muted)]">
                  {portalRecords.length === 0
                    ? 'Upload a GST Portal GSTR-2A/2B JSON, Excel or CSV file (or click "Test Sample 2B") to begin auto-matching.'
                    : 'No rows match your current filters.'}
                </td>
              </tr>
            ) : (
              filtered.map((r) => (
                <tr key={r.id} className="hover:bg-[var(--sa-surface-hover)]">
                  <td className="px-3 py-2 whitespace-nowrap">{statusBadge(r.status)}</td>
                  <td className="px-3 py-2">
                    <div className="font-medium text-[var(--sa-text)]">{r.supplierName}</div>
                    <div className="text-[11px] font-mono text-[var(--sa-muted)]">{r.supplierGstin}</div>
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    {r.bookVoucher ? (
                      <button
                        type="button"
                        onClick={() => onOpenVoucher(r.bookVoucher!)}
                        className="font-semibold text-[var(--sa-navy)] dark:text-[var(--sa-primary)] hover:underline cursor-pointer"
                      >
                        {r.invoiceNo}
                      </button>
                    ) : (
                      <span className="font-semibold">{r.invoiceNo}</span>
                    )}
                    <div className="text-[11px] font-mono text-[var(--sa-muted)]">{r.invoiceDate}</div>
                  </td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">
                    {r.bookTotalPaise ? fmt(r.bookTotalPaise) : '—'}
                  </td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">
                    {r.portalTotalPaise ? fmt(r.portalTotalPaise) : '—'}
                  </td>
                  <td
                    className={`px-3 py-2 text-right font-mono tabular-nums font-semibold ${
                      Math.abs(r.diffPaise) > tolerance * 100
                        ? 'text-[var(--sa-danger)]'
                        : 'text-[var(--sa-muted)]'
                    }`}
                  >
                    {r.diffPaise === 0 ? '0.00' : fmt(r.diffPaise)}
                  </td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">
                    {r.bookTaxPaise ? fmt(r.bookTaxPaise) : '—'}
                  </td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">
                    {r.portalTaxPaise ? fmt(r.portalTaxPaise) : '—'}
                  </td>
                  <td className="px-3 py-2 text-[11.5px] text-[var(--sa-muted)]">{r.note}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
