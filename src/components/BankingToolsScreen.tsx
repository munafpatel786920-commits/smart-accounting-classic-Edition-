import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  FileSpreadsheet,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Search,
  X,
} from 'lucide-react';
import type { Company, CompanyDataset, Voucher } from '../types/accounting';
import { exportRowsToExcel } from '../utils/exportUtils';
import {
  CHEQUE_PRESETS,
  dateToDigitsDDMMYYYY,
  extractPdcRows,
  getBankLedgers,
  loadChequeTemplate,
  printChequeLeaf,
  saveChequeTemplate,
  splitAmountWordsTwoLines,
  type ChequeTemplate,
  type PdcRow,
} from '../utils/chequeLayouts';
import { formatDateDisplay, formatMoney, numberToWordsINR, toMinor } from '../utils/money';

interface BankingToolsScreenProps {
  company: Company;
  dataset: CompanyDataset;
  onSaveVoucher: (voucher: Voucher) => Promise<void>;
  onOpenVoucher: (v: Voucher) => void;
  onNotify: (msg: string) => void;
  onBack: () => void;
}

export function BankingToolsScreen({
  company,
  dataset,
  onSaveVoucher,
  onOpenVoucher,
  onNotify,
  onBack,
}: BankingToolsScreenProps) {
  const todayIso = new Date().toISOString().slice(0, 10);
  const [tab, setTab] = useState<'cheque_print' | 'pdc_register'>('cheque_print');

  const bankLedgers = useMemo(() => getBankLedgers(dataset), [dataset]);
  const [selectedBankId, setSelectedBankId] = useState(bankLedgers[0]?.id || '');

  useEffect(() => {
    if (!selectedBankId && bankLedgers.length > 0) {
      setSelectedBankId(bankLedgers[0].id);
    }
  }, [bankLedgers, selectedBankId]);

  // Cheque Print State
  const [template, setTemplate] = useState<ChequeTemplate>(() =>
    loadChequeTemplate(company.id, bankLedgers[0]?.id || 'default')
  );
  const [selectedVoucherId, setSelectedVoucherId] = useState('');
  const [payeeName, setPayeeName] = useState('');
  const [chequeDate, setChequeDate] = useState(todayIso);
  const [chequeAmount, setChequeAmount] = useState('');
  const [chequeNo, setChequeNo] = useState('');
  const [showAcPayee, setShowAcPayee] = useState(true);
  const [showGuideBorder, setShowGuideBorder] = useState(false);

  // PDC Register State
  const [pdcFilter, setPdcFilter] = useState<'all' | 'upcoming' | 'due_today' | 'overdue' | 'cleared'>('all');
  const [pdcDir, setPdcDir] = useState<'all' | 'issued' | 'received'>('all');
  const [pdcSearch, setPdcSearch] = useState('');
  const [showNewPdc, setShowNewPdc] = useState(false);
  const [savingPdc, setSavingPdc] = useState(false);

  // New PDC Form
  const [newPdcType, setNewPdcType] = useState<'Payment' | 'Receipt'>('Payment');
  const [newPdcPartyId, setNewPdcPartyId] = useState('');
  const [newPdcBankId, setNewPdcBankId] = useState(bankLedgers[0]?.id || '');
  const [newPdcChequeNo, setNewPdcChequeNo] = useState('');
  const [newPdcDate, setNewPdcDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 15);
    return d.toISOString().slice(0, 10);
  });
  const [newPdcAmount, setNewPdcAmount] = useState('');
  const [newPdcNote, setNewPdcNote] = useState('');

  useEffect(() => {
    setTemplate(loadChequeTemplate(company.id, selectedBankId || 'default'));
  }, [company.id, selectedBankId]);

  const paymentVouchers = useMemo(
    () =>
      dataset.vouchers
        .filter(
          (v) =>
            !v.isCancelled &&
            (v.voucherType === 'Payment' || v.voucherType === 'Contra')
        )
        .sort((a, b) => (b.date || '').localeCompare(a.date || '')),
    [dataset.vouchers]
  );

  const pdcRows = useMemo(() => extractPdcRows(dataset, todayIso), [dataset, todayIso]);

  const pdcStats = useMemo(() => {
    let issuedPaise = 0;
    let receivedPaise = 0;
    let dueCount = 0;
    let clearedCount = 0;
    for (const r of pdcRows) {
      if (r.status === 'cleared') clearedCount += 1;
      else {
        if (r.direction === 'issued') issuedPaise += r.amountPaise;
        else receivedPaise += r.amountPaise;
        if (r.status === 'due_today' || r.status === 'overdue') dueCount += 1;
      }
    }
    return { issuedPaise, receivedPaise, dueCount, clearedCount };
  }, [pdcRows]);

  const filteredPdc = useMemo(() => {
    return pdcRows.filter((r) => {
      if (pdcFilter !== 'all' && r.status !== pdcFilter) return false;
      if (pdcDir !== 'all' && r.direction !== pdcDir) return false;
      if (pdcSearch.trim()) {
        const q = pdcSearch.toLowerCase();
        return (
          r.partyName.toLowerCase().includes(q) ||
          r.chequeNo.toLowerCase().includes(q) ||
          r.bankLedgerName.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [pdcRows, pdcFilter, pdcDir, pdcSearch]);

  const fmt = (p: number) =>
    formatMoney(p, {
      symbol: company.currencySymbol,
      decimals: company.decimalPlaces,
      showZero: true,
    });

  const handleLoadVoucherForCheque = (vId: string) => {
    setSelectedVoucherId(vId);
    const v = paymentVouchers.find((x) => x.id === vId);
    if (!v) return;
    const bankIds = new Set(bankLedgers.map((b) => b.id));
    const bankLine = v.entries.find((e) => bankIds.has(e.ledgerId));
    const partyLine = v.entries.find((e) => e.ledgerId !== bankLine?.ledgerId);
    const chqLine = v.entries.find((e) => e.chequeNo || e.chequeDate);
    if (bankLine?.ledgerId) setSelectedBankId(bankLine.ledgerId);
    setPayeeName(partyLine?.ledgerName || v.partyLedgerName || '');
    setChequeDate(chqLine?.chequeDate || v.date);
    setChequeNo(chqLine?.chequeNo || '');
    const paise = bankLine?.amountPaise || partyLine?.amountPaise || v.totalDebitPaise || 0;
    setChequeAmount((paise / 100).toFixed(2));
  };

  const amountPaise = toMinor(chequeAmount);
  const amountDigits = (amountPaise / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const wordsFull = amountPaise > 0 ? numberToWordsINR(amountPaise) : '';
  const [wordsLine1, wordsLine2] = splitAmountWordsTwoLines(wordsFull, 48);
  const dateDigits = dateToDigitsDDMMYYYY(chequeDate);

  const handlePrintCheque = () => {
    if (!payeeName.trim() || amountPaise <= 0) {
      onNotify('Enter Payee Name and a valid Cheque Amount first.');
      return;
    }
    printChequeLeaf({
      template,
      payeeName: payeeName.trim(),
      dateIso: chequeDate,
      amountFormatted: amountDigits,
      wordsLine1,
      wordsLine2,
      showAcPayee,
      showGuideBorder,
    });
  };

  const handleSaveTemplate = () => {
    saveChequeTemplate(company.id, selectedBankId || 'default', template);
    onNotify('Cheque layout offsets saved for this bank ledger.');
  };

  const handleApplyPreset = (presetId: string) => {
    const found = CHEQUE_PRESETS.find((p) => p.presetId === presetId);
    if (found) setTemplate({ ...found });
  };

  const handleRegularizePdc = async (row: PdcRow) => {
    try {
      const updated: Voucher = {
        ...row.voucher,
        isOptional: false,
        date: row.chequeDate <= todayIso ? row.chequeDate : todayIso,
        reconciledBankDate: row.chequeDate <= todayIso ? row.chequeDate : todayIso,
      };
      await onSaveVoucher(updated);
      onNotify(`Regularized & posted cheque #${row.chequeNo} (${row.partyName}).`);
    } catch (e) {
      onNotify(e instanceof Error ? e.message : 'Failed to regularize PDC.');
    }
  };

  const handleJumpToChequePrint = (row: PdcRow) => {
    if (row.bankLedgerId) setSelectedBankId(row.bankLedgerId);
    setSelectedVoucherId(row.voucher.id);
    setPayeeName(row.partyName);
    setChequeDate(row.chequeDate);
    setChequeNo(row.chequeNo === '—' ? '' : row.chequeNo);
    setChequeAmount((row.amountPaise / 100).toFixed(2));
    setTab('cheque_print');
  };

  const handleCreatePdc = async () => {
    const party = dataset.ledgers.find((l) => l.id === newPdcPartyId);
    const bank = bankLedgers.find((b) => b.id === newPdcBankId) || bankLedgers[0];
    const amtPaise = toMinor(newPdcAmount);
    if (!party || !bank || amtPaise <= 0 || !newPdcChequeNo.trim()) {
      onNotify('Select Party, Bank, Cheque No, and enter valid Amount.');
      return;
    }
    setSavingPdc(true);
    try {
      const vNo = `PDC-${newPdcChequeNo.trim().slice(-6)}`;
      const voucher: Voucher = {
        id: `vch_pdc_${Date.now()}`,
        companyId: company.id,
        createdBy: '',
        voucherType: newPdcType,
        voucherNo: vNo,
        date: newPdcDate,
        mode: 'accounting',
        entryMode: 'double',
        partyLedgerId: party.id,
        partyLedgerName: party.name,
        isOptional: true,
        isCancelled: false,
        totalDebitPaise: amtPaise,
        totalCreditPaise: amtPaise,
        narration: newPdcNote.trim() || `PDC Cheque #${newPdcChequeNo.trim()} dated ${newPdcDate}`,
        entries:
          newPdcType === 'Payment'
            ? [
                {
                  ledgerId: party.id,
                  ledgerName: party.name,
                  drCr: 'Dr',
                  amountPaise: amtPaise,
                  chequeNo: newPdcChequeNo.trim(),
                  chequeDate: newPdcDate,
                },
                {
                  ledgerId: bank.id,
                  ledgerName: bank.name,
                  drCr: 'Cr',
                  amountPaise: amtPaise,
                  chequeNo: newPdcChequeNo.trim(),
                  chequeDate: newPdcDate,
                },
              ]
            : [
                {
                  ledgerId: bank.id,
                  ledgerName: bank.name,
                  drCr: 'Dr',
                  amountPaise: amtPaise,
                  chequeNo: newPdcChequeNo.trim(),
                  chequeDate: newPdcDate,
                },
                {
                  ledgerId: party.id,
                  ledgerName: party.name,
                  drCr: 'Cr',
                  amountPaise: amtPaise,
                  chequeNo: newPdcChequeNo.trim(),
                  chequeDate: newPdcDate,
                },
              ],
      };
      await onSaveVoucher(voucher);
      setShowNewPdc(false);
      setNewPdcChequeNo('');
      setNewPdcAmount('');
      setNewPdcNote('');
      onNotify(`Saved PDC #${newPdcChequeNo.trim()} (${newPdcType}) dated ${newPdcDate}.`);
    } catch (e) {
      onNotify(e instanceof Error ? e.message : 'Failed to save PDC.');
    } finally {
      setSavingPdc(false);
    }
  };

  const handleExportPdc = () => {
    const out = filteredPdc.map((r) => ({
      Direction: r.direction.toUpperCase(),
      Status: r.status.replace('_', ' ').toUpperCase(),
      ChequeNo: r.chequeNo,
      ChequeDate: r.chequeDate,
      Bank: r.bankLedgerName,
      Party: r.partyName,
      Amount: Number((r.amountPaise / 100).toFixed(2)),
      VoucherNo: r.voucher.voucherNo,
    }));
    exportRowsToExcel(out, 'PDC_Register', `PDC_Register_${todayIso}`);
    onNotify('Exported PDC Register to Excel.');
  };

  const updatePos = (
    field: 'payee' | 'date' | 'words1' | 'words2' | 'amount' | 'acPayee',
    axis: 'x' | 'y',
    val: number
  ) => {
    setTemplate((t) => ({
      ...t,
      [field]: { ...t[field], [axis]: Number.isFinite(val) ? val : 0 },
    }));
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
              Cheque Printing &amp; Post-Dated Cheques (PDC)
            </h1>
            <p className="text-[12px] text-[var(--sa-muted)]">
              CTS-2010 bank cheque leaf printing with mm calibration &amp; future-dated PDC tracking/regularization
            </p>
          </div>
        </div>
        <div className="inline-flex border border-[var(--sa-border-strong)] rounded-[2px] bg-[var(--sa-surface-alt)] p-0.5">
          <button
            type="button"
            onClick={() => setTab('cheque_print')}
            className={`px-3 py-1 text-[12.5px] font-semibold rounded-[2px] cursor-pointer ${
              tab === 'cheque_print'
                ? 'bg-[var(--sa-navy)] text-white'
                : 'text-[var(--sa-muted)] hover:text-[var(--sa-text)]'
            }`}
          >
            Cheque Printing
          </button>
          <button
            type="button"
            onClick={() => setTab('pdc_register')}
            className={`px-3 py-1 text-[12.5px] font-semibold rounded-[2px] cursor-pointer ${
              tab === 'pdc_register'
                ? 'bg-[var(--sa-navy)] text-white'
                : 'text-[var(--sa-muted)] hover:text-[var(--sa-text)]'
            }`}
          >
            PDC Register ({pdcRows.filter((r) => r.status !== 'cleared').length})
          </button>
        </div>
      </div>

      {/* TAB 1: CHEQUE PRINTING */}
      {tab === 'cheque_print' && (
        <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_340px] gap-3">
          <div className="space-y-3">
            {/* Cheque Data Inputs */}
            <div className="sa-card p-3 space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                <label className="space-y-1">
                  <span className="sa-form-label">Pick Payment / Contra Voucher</span>
                  <select
                    className="sa-input w-full"
                    value={selectedVoucherId}
                    onChange={(e) => handleLoadVoucherForCheque(e.target.value)}
                  >
                    <option value="">-- Manual Cheque Entry --</option>
                    {paymentVouchers.slice(0, 60).map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.voucherNo} · {v.partyLedgerName || v.voucherType} · {fmt(v.totalDebitPaise)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="sa-form-label">Bank Ledger</span>
                  <select
                    className="sa-input w-full"
                    value={selectedBankId}
                    onChange={(e) => setSelectedBankId(e.target.value)}
                  >
                    {bankLedgers.length === 0 ? (
                      <option value="default">Default Bank</option>
                    ) : (
                      bankLedgers.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))
                    )}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="sa-form-label">Bank Cheque Format (CTS-2010)</span>
                  <select
                    className="sa-input w-full"
                    value={template.presetId}
                    onChange={(e) => handleApplyPreset(e.target.value)}
                  >
                    {CHEQUE_PRESETS.map((p) => (
                      <option key={p.presetId} value={p.presetId}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="sa-form-label">Payee Name *</span>
                  <input
                    className="sa-input w-full font-semibold"
                    placeholder="Pay to the order of..."
                    value={payeeName}
                    onChange={(e) => setPayeeName(e.target.value)}
                  />
                </label>
                <label className="space-y-1">
                  <span className="sa-form-label">Cheque Date *</span>
                  <input
                    type="date"
                    className="sa-input w-full font-mono"
                    value={chequeDate}
                    onChange={(e) => setChequeDate(e.target.value)}
                  />
                </label>
                <label className="space-y-1">
                  <span className="sa-form-label">Amount ({company.currencySymbol}) *</span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    className="sa-input w-full font-mono text-right font-bold"
                    placeholder="0.00"
                    value={chequeAmount}
                    onChange={(e) => setChequeAmount(e.target.value)}
                  />
                </label>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-[var(--sa-border)]">
                <div className="flex flex-wrap items-center gap-4 text-[12.5px]">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showAcPayee}
                      onChange={(e) => setShowAcPayee(e.target.checked)}
                    />
                    <span>A/C PAYEE ONLY stamp</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showGuideBorder}
                      onChange={(e) => setShowGuideBorder(e.target.checked)}
                    />
                    <span>Print cut-border (test sheet)</span>
                  </label>
                  {chequeNo && (
                    <span className="font-mono text-[var(--sa-muted)]">
                      Cheque #: <strong>{chequeNo}</strong>
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <button type="button" onClick={handleSaveTemplate} className="sa-btn">
                    <Save className="w-3.5 h-3.5" />
                    <span>Save Layout</span>
                  </button>
                  <button type="button" onClick={handlePrintCheque} className="sa-btn-primary">
                    <Printer className="w-3.5 h-3.5" />
                    <span>Print Cheque</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Live Scaled Visual Cheque Leaf Preview */}
            <div className="sa-card p-4 overflow-x-auto">
              <div className="text-[11.5px] font-semibold text-[var(--sa-muted)] mb-2 uppercase tracking-wider">
                Live Cheque Leaf Preview ({template.widthMm}mm × {template.heightMm}mm)
              </div>
              <div
                className="relative bg-[#f5f9f6] border-2 border-slate-400 shadow-inner mx-auto select-none"
                style={{
                  width: `${template.widthMm}mm`,
                  height: `${template.heightMm}mm`,
                  color: '#0f172a',
                }}
              >
                {/* Background faint guide text */}
                <div
                  className="absolute text-[9px] font-semibold text-slate-400 uppercase tracking-wider"
                  style={{ left: '6mm', top: '6mm' }}
                >
                  {bankLedgers.find((b) => b.id === selectedBankId)?.name || 'BANK CHEQUE'}
                </div>
                <div
                  className="absolute border-b border-slate-300 text-[9px] text-slate-400"
                  style={{ left: '6mm', top: '28mm', right: '14mm' }}
                >
                  PAY
                </div>
                <div
                  className="absolute border-b border-slate-300 text-[9px] text-slate-400"
                  style={{ left: '6mm', top: '38mm', right: '52mm' }}
                >
                  RUPEES
                </div>
                <div
                  className="absolute border-b border-slate-300"
                  style={{ left: '6mm', top: '46mm', right: '52mm' }}
                />
                <div
                  className="absolute border border-slate-400 bg-white/70"
                  style={{ left: '150mm', top: '34mm', width: '44mm', height: '12mm' }}
                />
                {/* Date boxes preview */}
                {dateDigits.map((dg, idx) => (
                  <span
                    key={idx}
                    className="absolute border border-slate-300 bg-white/80 font-mono font-bold text-[12px] flex items-center justify-center"
                    style={{
                      left: `${template.date.x + idx * template.dateBoxSpacingMm}mm`,
                      top: `${template.date.y}mm`,
                      width: '4.6mm',
                      height: '6mm',
                    }}
                  >
                    {dg}
                  </span>
                ))}
                {/* A/c Payee */}
                {showAcPayee && (
                  <div
                    className="absolute font-bold text-[9px] border-t-2 border-b-2 border-slate-900 px-1.5 py-0.5 tracking-wider"
                    style={{
                      left: `${template.acPayee.x}mm`,
                      top: `${template.acPayee.y}mm`,
                      transform: 'rotate(-22deg)',
                    }}
                  >
                    A/C PAYEE ONLY
                  </div>
                )}
                {/* Payee */}
                <div
                  className="absolute font-bold text-[13.5px]"
                  style={{ left: `${template.payee.x}mm`, top: `${template.payee.y}mm` }}
                >
                  {payeeName || 'Payee Name Preview'}
                </div>
                {/* Amount in Words */}
                <div
                  className="absolute font-semibold text-[11.5px] max-w-[116mm] leading-tight"
                  style={{ left: `${template.words1.x}mm`, top: `${template.words1.y}mm` }}
                >
                  {wordsLine1 || 'Rupees Zero Only'}
                </div>
                {wordsLine2 && (
                  <div
                    className="absolute font-semibold text-[11.5px] max-w-[128mm] leading-tight"
                    style={{ left: `${template.words2.x}mm`, top: `${template.words2.y}mm` }}
                  >
                    {wordsLine2}
                  </div>
                )}
                {/* Amount Figures */}
                <div
                  className="absolute font-mono font-bold text-[14px]"
                  style={{ left: `${template.amount.x}mm`, top: `${template.amount.y}mm` }}
                >
                  **{amountDigits}/-
                </div>
                {/* Bottom MICR visual band */}
                <div className="absolute bottom-0 inset-x-0 h-[10mm] bg-white/85 border-t border-slate-300 flex items-center justify-center font-mono text-[10px] tracking-[4px] text-slate-400">
                  ⑆{chequeNo || '000001'}⑆ 400002010⑆ 000012⑈ 29
                </div>
              </div>
            </div>
          </div>

          {/* Right Offset Calibration Panel */}
          <div className="sa-card p-3 space-y-2.5 h-fit">
            <div className="flex items-center justify-between pb-1.5 border-b border-[var(--sa-border)]">
              <span className="font-bold text-[13.5px] text-[var(--sa-text)]">
                Position Calibration (mm)
              </span>
              <button
                type="button"
                onClick={() => handleApplyPreset(template.presetId)}
                className="text-[11.5px] text-[var(--sa-muted)] hover:text-[var(--sa-text)] inline-flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" /> Reset
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-0.5">
                <span className="text-[11px] text-[var(--sa-muted)]">Width (mm)</span>
                <input
                  type="number"
                  className="sa-input w-full font-mono text-[12px]"
                  value={template.widthMm}
                  onChange={(e) => setTemplate((t) => ({ ...t, widthMm: Number(e.target.value) || 202 }))}
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[11px] text-[var(--sa-muted)]">Height (mm)</span>
                <input
                  type="number"
                  className="sa-input w-full font-mono text-[12px]"
                  value={template.heightMm}
                  onChange={(e) => setTemplate((t) => ({ ...t, heightMm: Number(e.target.value) || 93 }))}
                />
              </label>
            </div>
            {(
              [
                ['date', 'Date Boxes'],
                ['payee', 'Payee Name'],
                ['words1', 'Words Line 1'],
                ['words2', 'Words Line 2'],
                ['amount', 'Amount Box'],
                ['acPayee', 'A/C Payee Stamp'],
              ] as const
            ).map(([key, label]) => (
              <div key={key} className="grid grid-cols-[1fr_68px_68px] items-center gap-1.5 text-[12px]">
                <span className="text-[var(--sa-text-secondary)] font-medium">{label}</span>
                <input
                  type="number"
                  step="0.5"
                  aria-label={`${label} X`}
                  className="sa-input font-mono text-[11.5px] px-1.5 py-0.5"
                  value={template[key].x}
                  onChange={(e) => updatePos(key, 'x', Number(e.target.value))}
                  title="Left offset (mm)"
                />
                <input
                  type="number"
                  step="0.5"
                  aria-label={`${label} Y`}
                  className="sa-input font-mono text-[11.5px] px-1.5 py-0.5"
                  value={template[key].y}
                  onChange={(e) => updatePos(key, 'y', Number(e.target.value))}
                  title="Top offset (mm)"
                />
              </div>
            ))}
            <div className="text-[10.5px] text-[var(--sa-muted)] pt-1 border-t border-[var(--sa-border)]">
              Tip: First print on plain A4 paper with <strong>cut-border</strong> enabled to align against your bank cheque leaf.
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: PDC REGISTER */}
      {tab === 'pdc_register' && (
        <div className="space-y-3">
          {/* KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
            <div className="sa-card px-3 py-2">
              <div className="text-[11px] uppercase tracking-wider text-[var(--sa-muted)] font-semibold">
                Pending Issued PDC
              </div>
              <div className="text-[18px] font-mono font-bold text-[var(--sa-danger)] tabular-nums">
                {fmt(pdcStats.issuedPaise)}
              </div>
            </div>
            <div className="sa-card px-3 py-2">
              <div className="text-[11px] uppercase tracking-wider text-[var(--sa-muted)] font-semibold">
                Pending Received PDC
              </div>
              <div className="text-[18px] font-mono font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                {fmt(pdcStats.receivedPaise)}
              </div>
            </div>
            <div className="sa-card px-3 py-2">
              <div className="text-[11px] uppercase tracking-wider text-[var(--sa-muted)] font-semibold">
                Due Today / Overdue
              </div>
              <div className="text-[18px] font-mono font-bold text-amber-700 dark:text-amber-400 tabular-nums">
                {pdcStats.dueCount}
              </div>
            </div>
            <div className="sa-card px-3 py-2">
              <div className="text-[11px] uppercase tracking-wider text-[var(--sa-muted)] font-semibold">
                Regularized / Cleared
              </div>
              <div className="text-[18px] font-mono font-bold text-[var(--sa-text)] tabular-nums">
                {pdcStats.clearedCount}
              </div>
            </div>
          </div>

          {/* Filter Bar */}
          <div className="sa-card p-2.5 flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--sa-muted)]" />
              <input
                className="sa-input w-full pl-8"
                placeholder="Search party, cheque no, or bank..."
                value={pdcSearch}
                onChange={(e) => setPdcSearch(e.target.value)}
              />
            </div>
            <select
              className="sa-input"
              value={pdcDir}
              onChange={(e) => setPdcDir(e.target.value as 'all' | 'issued' | 'received')}
            >
              <option value="all">Issued &amp; Received</option>
              <option value="issued">Issued (Payments)</option>
              <option value="received">Received (Receipts)</option>
            </select>
            <select
              className="sa-input"
              value={pdcFilter}
              onChange={(e) =>
                setPdcFilter(
                  e.target.value as 'all' | 'upcoming' | 'due_today' | 'overdue' | 'cleared'
                )
              }
            >
              <option value="all">All Status</option>
              <option value="upcoming">Upcoming</option>
              <option value="due_today">Due Today</option>
              <option value="overdue">Overdue (Ready to Post)</option>
              <option value="cleared">Cleared / Posted</option>
            </select>
            <button type="button" onClick={handleExportPdc} className="sa-btn">
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Excel</span>
            </button>
            <button type="button" onClick={() => setShowNewPdc(true)} className="sa-btn-primary">
              <Plus className="w-3.5 h-3.5" />
              <span>New PDC Entry</span>
            </button>
          </div>

          {/* PDC Table */}
          <div className="sa-card overflow-x-auto">
            <table className="w-full border-collapse text-[13px]">
              <thead>
                <tr className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] text-[var(--sa-text-secondary)]">
                  <th className="px-3 py-2 text-left">Cheque Date</th>
                  <th className="px-3 py-2 text-left">Cheque No / Type</th>
                  <th className="px-3 py-2 text-left">Party &amp; Bank</th>
                  <th className="px-3 py-2 text-right">Amount</th>
                  <th className="px-3 py-2 text-left">Status</th>
                  <th className="px-3 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--sa-border)]">
                {filteredPdc.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-3 py-8 text-center text-[var(--sa-muted)]">
                      No post-dated cheques found. Click <strong>New PDC Entry</strong> to track an issued or received future-dated cheque.
                    </td>
                  </tr>
                ) : (
                  filteredPdc.map((r) => (
                    <tr key={r.voucher.id} className="hover:bg-[var(--sa-surface-hover)]">
                      <td className="px-3 py-2 font-mono whitespace-nowrap">
                        {formatDateDisplay(r.chequeDate, company.dateFormat)}
                        {r.status !== 'cleared' && (
                          <div className="text-[10.5px] text-[var(--sa-muted)]">
                            {r.daysDiff > 0
                              ? `in ${r.daysDiff}d`
                              : r.daysDiff === 0
                              ? 'Today'
                              : `${Math.abs(r.daysDiff)}d ago`}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <button
                          type="button"
                          onClick={() => onOpenVoucher(r.voucher)}
                          className="font-mono font-semibold text-[var(--sa-navy)] dark:text-[var(--sa-primary)] hover:underline cursor-pointer"
                        >
                          {r.chequeNo}
                        </button>
                        <div className="text-[11px] text-[var(--sa-muted)]">
                          {r.direction === 'issued' ? 'Issued (Payment)' : 'Received (Receipt)'}
                        </div>
                      </td>
                      <td className="px-3 py-2">
                        <div className="font-medium text-[var(--sa-text)]">{r.partyName}</div>
                        <div className="text-[11px] text-[var(--sa-muted)]">{r.bankLedgerName}</div>
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold">
                        {fmt(r.amountPaise)}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        {r.status === 'cleared' ? (
                          <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-emerald-700 dark:text-emerald-400">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Regularized
                          </span>
                        ) : r.status === 'overdue' ? (
                          <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-[var(--sa-danger)]">
                            <CalendarClock className="w-3.5 h-3.5" /> Ready / Overdue
                          </span>
                        ) : r.status === 'due_today' ? (
                          <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-amber-700 dark:text-amber-400">
                            <CalendarClock className="w-3.5 h-3.5" /> Due Today
                          </span>
                        ) : (
                          <span className="text-[11.5px] font-medium text-blue-700 dark:text-blue-400">
                            Upcoming PDC
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {r.direction === 'issued' && (
                            <button
                              type="button"
                              onClick={() => handleJumpToChequePrint(r)}
                              className="sa-btn py-1 px-2 text-[11.5px]"
                              title="Print this cheque leaf"
                            >
                              <Printer className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {r.voucher.isOptional && (
                            <button
                              type="button"
                              onClick={() => void handleRegularizePdc(r)}
                              className="sa-btn-primary py-1 px-2 text-[11.5px]"
                            >
                              Regularize
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* New PDC Entry Modal */}
      {showNewPdc && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/55 flex items-center justify-center p-4"
          onClick={() => setShowNewPdc(false)}
        >
          <div
            className="w-full max-w-md bg-[var(--sa-surface)] border border-[var(--sa-border-strong)] rounded-[3px] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-[var(--sa-navy)] text-white px-4 py-2.5 flex items-center justify-between">
              <span className="font-display font-bold text-[14px]">New Post-Dated Cheque (PDC)</span>
              <button
                type="button"
                onClick={() => setShowNewPdc(false)}
                className="p-0.5 hover:bg-white/15 rounded-[2px] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-2.5">
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="sa-form-label">PDC Type</span>
                  <select
                    className="sa-input w-full"
                    value={newPdcType}
                    onChange={(e) => setNewPdcType(e.target.value as 'Payment' | 'Receipt')}
                  >
                    <option value="Payment">Issued (Payment)</option>
                    <option value="Receipt">Received (Receipt)</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="sa-form-label">Cheque Date *</span>
                  <input
                    type="date"
                    className="sa-input w-full font-mono"
                    value={newPdcDate}
                    onChange={(e) => setNewPdcDate(e.target.value)}
                  />
                </label>
              </div>
              <label className="space-y-1 block">
                <span className="sa-form-label">Party Ledger *</span>
                <select
                  className="sa-input w-full"
                  value={newPdcPartyId}
                  onChange={(e) => setNewPdcPartyId(e.target.value)}
                >
                  <option value="">-- Select Party --</option>
                  {dataset.ledgers.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name} ({l.underGroupName})
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1 block">
                <span className="sa-form-label">Bank Account *</span>
                <select
                  className="sa-input w-full"
                  value={newPdcBankId}
                  onChange={(e) => setNewPdcBankId(e.target.value)}
                >
                  {bankLedgers.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="sa-form-label">Cheque Number *</span>
                  <input
                    className="sa-input w-full font-mono"
                    placeholder="e.g. 004512"
                    value={newPdcChequeNo}
                    onChange={(e) => setNewPdcChequeNo(e.target.value)}
                  />
                </label>
                <label className="space-y-1">
                  <span className="sa-form-label">Amount *</span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    className="sa-input w-full font-mono text-right"
                    value={newPdcAmount}
                    onChange={(e) => setNewPdcAmount(e.target.value)}
                  />
                </label>
              </div>
              <label className="space-y-1 block">
                <span className="sa-form-label">Remarks / Narration</span>
                <input
                  className="sa-input w-full"
                  placeholder="Optional note"
                  value={newPdcNote}
                  onChange={(e) => setNewPdcNote(e.target.value)}
                />
              </label>
              <div className="text-[11px] text-[var(--sa-muted)]">
                Saved as an optional non-posting voucher until you click <strong>Regularize</strong> on or after the due date.
              </div>
            </div>
            <div className="px-4 py-2.5 bg-[var(--sa-surface-alt)] border-t border-[var(--sa-border)] flex justify-end gap-2">
              <button type="button" onClick={() => setShowNewPdc(false)} className="sa-btn">
                Cancel
              </button>
              <button
                type="button"
                disabled={savingPdc}
                onClick={() => void handleCreatePdc()}
                className="sa-btn-primary"
              >
                {savingPdc ? 'Saving...' : 'Save PDC'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
