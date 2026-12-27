import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Ban,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  FileSpreadsheet,
  Mail,
  MessageCircle,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { ChequeBookRange, Company, CompanyDataset, Ledger, Voucher } from '../types/accounting';
import { exportRowsToExcel, printElementHtml } from '../utils/exportUtils';
import { buildMailtoUrl, buildWhatsAppUrl } from '../utils/partyCashflow';
import {
  buildChequeRegister,
  CHEQUE_PRESETS,
  dateToDigitsDDMMYYYY,
  extractPdcRows,
  getBankLedgers,
  loadChequeTemplate,
  normalizeChequeMatchKey,
  printChequeLeaf,
  saveChequeTemplate,
  splitAmountWordsTwoLines,
  validateChequeBookRange,
  type ChequeLeafStatus,
  type ChequeRegisterLeafRow,
  type ChequeTemplate,
  type PdcRow,
} from '../utils/chequeLayouts';
import {
  addDaysIsoLocal,
  formatDateDisplay,
  formatMoney,
  makeSafeId,
  numberToWordsINR,
  todayIso as getTodayIso,
  toMinor,
} from '../utils/money';

type BankingTabId = 'cheque_print' | 'cheque_register' | 'pdc_register' | 'deposit_slip' | 'payment_advice';

interface BankingToolsScreenProps {
  company: Company;
  dataset: CompanyDataset;
  initialTab?: BankingTabId;
  onSaveVoucher: (voucher: Voucher) => Promise<void>;
  onSaveLedger?: (ledger: Ledger) => Promise<void>;
  onOpenVoucher: (v: Voucher) => void;
  onCreatePaymentVoucher?: (bankLedgerId: string) => void;
  onNotify: (msg: string) => void;
  onBack: () => void;
}

export function BankingToolsScreen({
  company,
  dataset,
  initialTab = 'cheque_print',
  onSaveVoucher,
  onSaveLedger,
  onOpenVoucher,
  onCreatePaymentVoucher,
  onNotify,
  onBack,
}: BankingToolsScreenProps) {
  const todayIso = getTodayIso();
  const [tab, setTab] = useState<BankingTabId>(initialTab);
  const depositSlipRef = useRef<HTMLDivElement>(null);
  const adviceRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);

  // Deposit Slip state
  const [slipDate, setSlipDate] = useState(todayIso);
  const [slipAccountNo, setSlipAccountNo] = useState('');
  const [slipBranch, setSlipBranch] = useState('');
  const [slipSelectedIds, setSlipSelectedIds] = useState<string[]>([]);
  const [slipManualLines, setSlipManualLines] = useState<
    Array<{ id: string; chequeNo: string; chequeDate: string; partyName: string; bankBranch: string; amount: string }>
  >([]);

  // Payment Advice state
  const [adviceVoucherId, setAdviceVoucherId] = useState('');
  const [adviceMode, setAdviceMode] = useState('NEFT / RTGS');
  const [adviceUtrNo, setAdviceUtrNo] = useState('');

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
  const [newPdcDate, setNewPdcDate] = useState(() => addDaysIsoLocal(getTodayIso(), 15));
  const [newPdcAmount, setNewPdcAmount] = useState('');
  const [newPdcNote, setNewPdcNote] = useState('');

  // Cheque Register State
  const [regStatusFilter, setRegStatusFilter] = useState<'all' | ChequeLeafStatus>('all');
  const [regBookFilter, setRegBookFilter] = useState<string>('all');
  const [regSearch, setRegSearch] = useState('');
  const [showAddBookForm, setShowAddBookForm] = useState(false);
  const [newBookName, setNewBookName] = useState('');
  const [newBookFrom, setNewBookFrom] = useState('');
  const [newBookTo, setNewBookTo] = useState('');
  const [newBookDate, setNewBookDate] = useState(todayIso);
  const [savingBook, setSavingBook] = useState(false);
  const [cancelLeafTarget, setCancelLeafTarget] = useState<ChequeRegisterLeafRow | null>(null);
  const [cancelLeafReason, setCancelLeafReason] = useState('Spoilt / Damaged Leaf');

  useEffect(() => {
    setTemplate(loadChequeTemplate(company.id, selectedBankId || 'default'));
    setRegBookFilter('all');
  }, [company.id, selectedBankId]);

  const activeBankLedger = useMemo(
    () => bankLedgers.find((b) => b.id === selectedBankId) || bankLedgers[0],
    [bankLedgers, selectedBankId]
  );

  const chequeRegister = useMemo(
    () => buildChequeRegister(activeBankLedger, dataset),
    [activeBankLedger, dataset]
  );

  const filteredRegisterRows = useMemo(() => {
    const q = regSearch.trim().toLowerCase();
    return chequeRegister.rows.filter((r) => {
      if (regBookFilter !== 'all' && r.bookId !== regBookFilter) return false;
      if (regStatusFilter !== 'all' && r.status !== regStatusFilter) return false;
      if (!q) return true;
      return (
        r.chequeNo.toLowerCase().includes(q) ||
        (r.partyName || '').toLowerCase().includes(q) ||
        (r.voucher?.voucherNo || '').toLowerCase().includes(q) ||
        (r.cancelReason || '').toLowerCase().includes(q)
      );
    });
  }, [chequeRegister.rows, regBookFilter, regStatusFilter, regSearch]);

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
      const baseNo = `PDC-${newPdcChequeNo.trim().slice(-6)}`;
      const existingNos = new Set(dataset.vouchers.map((v) => v.voucherNo));
      let vNo = baseNo;
      let suffix = 2;
      while (existingNos.has(vNo)) {
        vNo = `${baseNo}-${suffix++}`;
      }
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

  const persistUpdatedBankBooks = async (nextBooks: ChequeBookRange[], msg: string) => {
    if (!activeBankLedger || !onSaveLedger) {
      onNotify('Saving cheque books requires ledger write access.');
      return;
    }
    setSavingBook(true);
    try {
      await onSaveLedger({
        ...activeBankLedger,
        chequeBooks: nextBooks,
      });
      onNotify(msg);
    } catch (e) {
      onNotify(e instanceof Error ? e.message : 'Failed to update cheque book.');
    } finally {
      setSavingBook(false);
    }
  };

  const handleAddChequeBook = async () => {
    if (!activeBankLedger) return;
    const existing = activeBankLedger.chequeBooks || [];
    const check = validateChequeBookRange(newBookFrom, newBookTo, existing);
    if (check.ok === false) {
      onNotify(check.error);
      return;
    }
    const book: ChequeBookRange = {
      id: makeSafeId('chqb'),
      bookName: newBookName.trim() || `Book ${existing.length + 1}`,
      fromNumber: check.fromNumber,
      toNumber: check.toNumber,
      receivedDate: newBookDate || undefined,
      active: true,
      cancelledCheques: [],
    };
    await persistUpdatedBankBooks(
      [...existing, book],
      `Added cheque book ${book.fromNumber}–${book.toNumber} (${check.count} leaves) to ${activeBankLedger.name}.`
    );
    setNewBookName('');
    setNewBookFrom('');
    setNewBookTo('');
    setShowAddBookForm(false);
  };

  const handleToggleBookActive = async (bookId: string, active: boolean) => {
    if (!activeBankLedger) return;
    const next = (activeBankLedger.chequeBooks || []).map((b) =>
      b.id === bookId ? { ...b, active } : b
    );
    await persistUpdatedBankBooks(next, `Cheque book ${active ? 'activated' : 'marked inactive'}.`);
  };

  const handleDeleteBook = async (bookId: string) => {
    if (!activeBankLedger) return;
    const hasIssued = chequeRegister.rows.some((r) => r.bookId === bookId && r.status === 'issued');
    if (hasIssued) {
      onNotify('Cannot remove a cheque book that already has Issued cheque vouchers.');
      return;
    }
    const next = (activeBankLedger.chequeBooks || []).filter((b) => b.id !== bookId);
    await persistUpdatedBankBooks(next, 'Removed unused cheque book range.');
  };

  const handleConfirmCancelLeaf = async () => {
    if (!activeBankLedger || !cancelLeafTarget) return;
    const targetKey = normalizeChequeMatchKey(cancelLeafTarget.chequeNo);
    const next = (activeBankLedger.chequeBooks || []).map((b) => {
      if (b.id !== cancelLeafTarget.bookId) return b;
      const existingCancelled = (b.cancelledCheques || []).filter(
        (c) => normalizeChequeMatchKey(c.chequeNo) !== targetKey
      );
      return {
        ...b,
        cancelledCheques: [
          ...existingCancelled,
          {
            chequeNo: cancelLeafTarget.chequeNo,
            reason: cancelLeafReason.trim() || 'Cancelled leaf',
            date: todayIso,
          },
        ],
      };
    });
    await persistUpdatedBankBooks(
      next,
      `Cheque #${cancelLeafTarget.chequeNo} marked as Cancelled.`
    );
    setCancelLeafTarget(null);
    setCancelLeafReason('Spoilt / Damaged Leaf');
  };

  const handleRestoreCancelledLeaf = async (row: ChequeRegisterLeafRow) => {
    if (!activeBankLedger) return;
    const targetKey = normalizeChequeMatchKey(row.chequeNo);
    const next = (activeBankLedger.chequeBooks || []).map((b) => {
      if (b.id !== row.bookId) return b;
      return {
        ...b,
        cancelledCheques: (b.cancelledCheques || []).filter(
          (c) => normalizeChequeMatchKey(c.chequeNo) !== targetKey
        ),
      };
    });
    await persistUpdatedBankBooks(
      next,
      `Cheque #${row.chequeNo} restored to Available.`
    );
  };

  const handleExportChequeRegister = () => {
    const out = filteredRegisterRows.map((r) => ({
      Bank: activeBankLedger?.name || '',
      ChequeBook: r.bookName,
      Range: r.bookRangeLabel,
      ChequeNo: r.chequeNo,
      Status: r.status.toUpperCase(),
      Date: r.date || '',
      Party: r.partyName || '',
      VoucherNo: r.voucher?.voucherNo || '',
      Amount: r.amountPaise ? Number((r.amountPaise / 100).toFixed(2)) : '',
      Remarks: r.cancelReason || '',
    }));
    exportRowsToExcel(out, 'Cheque_Register', `Cheque_Register_${activeBankLedger?.name || 'Bank'}_${todayIso}`);
    onNotify('Exported Cheque Register to Excel.');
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
              Banking Instruments, Cheque Books &amp; PDC
            </h1>
            <p className="text-[12px] text-[var(--sa-muted)]">
              Cheque printing, cheque book range tracking, Cheque Register (Available / Issued / Cancelled) &amp; PDCs
            </p>
          </div>
        </div>
        <div className="inline-flex flex-wrap border border-[var(--sa-border-strong)] rounded-[2px] bg-[var(--sa-surface-alt)] p-0.5">
          <button
            type="button"
            onClick={() => setTab('cheque_print')}
            className={`px-3 py-1 text-[12.5px] font-semibold rounded-[2px] whitespace-nowrap shrink-0 cursor-pointer ${
              tab === 'cheque_print'
                ? 'bg-[var(--sa-navy)] text-white'
                : 'text-[var(--sa-muted)] hover:text-[var(--sa-text)]'
            }`}
          >
            Cheque Printing
          </button>
          <button
            type="button"
            onClick={() => setTab('cheque_register')}
            className={`px-3 py-1 text-[12.5px] font-semibold rounded-[2px] whitespace-nowrap shrink-0 cursor-pointer ${
              tab === 'cheque_register'
                ? 'bg-[var(--sa-navy)] text-white'
                : 'text-[var(--sa-muted)] hover:text-[var(--sa-text)]'
            }`}
          >
            Cheque Register ({chequeRegister.totalLeaves > 0 ? `${chequeRegister.availableCount} avail` : 'Setup'})
          </button>
          <button
            type="button"
            onClick={() => setTab('pdc_register')}
            className={`px-3 py-1 text-[12.5px] font-semibold rounded-[2px] whitespace-nowrap shrink-0 cursor-pointer ${
              tab === 'pdc_register'
                ? 'bg-[var(--sa-navy)] text-white'
                : 'text-[var(--sa-muted)] hover:text-[var(--sa-text)]'
            }`}
          >
            PDC Register ({pdcRows.filter((r) => r.status !== 'cleared').length})
          </button>
          <button
            type="button"
            onClick={() => setTab('deposit_slip')}
            className={`px-3 py-1 text-[12.5px] font-semibold rounded-[2px] whitespace-nowrap shrink-0 cursor-pointer ${
              tab === 'deposit_slip'
                ? 'bg-[var(--sa-navy)] text-white'
                : 'text-[var(--sa-muted)] hover:text-[var(--sa-text)]'
            }`}
          >
            Deposit Slip
          </button>
          <button
            type="button"
            onClick={() => setTab('payment_advice')}
            className={`px-3 py-1 text-[12.5px] font-semibold rounded-[2px] whitespace-nowrap shrink-0 cursor-pointer ${
              tab === 'payment_advice'
                ? 'bg-[var(--sa-navy)] text-white'
                : 'text-[var(--sa-muted)] hover:text-[var(--sa-text)]'
            }`}
          >
            Payment Advice
          </button>
        </div>
      </div>

      {/* TAB: CHEQUE REGISTER & CHEQUE BOOKS */}
      {tab === 'cheque_register' && (
        <div className="space-y-3">
          {bankLedgers.length === 0 ? (
            <div className="sa-card p-8 text-center space-y-2">
              <div className="text-[14px] font-semibold text-[var(--sa-text)]">
                No Bank Account Ledger Found
              </div>
              <p className="text-[12.5px] text-[var(--sa-muted)]">
                Create a Bank ledger under <strong>Bank Accounts</strong> in Masters first to configure cheque book series and track leaves.
              </p>
            </div>
          ) : (
            <>
              {/* Bank Selector & Cheque Book Controls */}
              <div className="sa-card p-3 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="text-[12px] font-semibold text-[var(--sa-text-secondary)]">
                      Bank Ledger:
                    </label>
                    <select
                      className="sa-input min-w-[220px] font-semibold"
                      value={activeBankLedger?.id || ''}
                      onChange={(e) => setSelectedBankId(e.target.value)}
                    >
                      {bankLedgers.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                          {b.chequeBooks?.length ? ` (${b.chequeBooks.length} book${b.chequeBooks.length === 1 ? '' : 's'})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {chequeRegister.nextAvailable && onCreatePaymentVoucher && activeBankLedger && (
                      <button
                        type="button"
                        onClick={() => onCreatePaymentVoucher(activeBankLedger.id)}
                        className="sa-btn"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Issue Payment (#{chequeRegister.nextAvailable.chequeNo})</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowAddBookForm((v) => !v)}
                      className="sa-btn-primary"
                    >
                      <BookOpen className="w-3.5 h-3.5" />
                      <span>{showAddBookForm ? 'Close Range Form' : 'Add Cheque Book Range'}</span>
                    </button>
                  </div>
                </div>

                {/* Add Cheque Book Range Form */}
                {showAddBookForm && (
                  <div className="pt-2.5 border-t border-[var(--sa-border)] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[1.2fr_1fr_1fr_150px_auto] gap-2 items-end">
                    <label className="space-y-1">
                      <span className="sa-form-label">Book Name / Label</span>
                      <input
                        className="sa-input w-full"
                        placeholder="e.g. HDFC Main Book #1"
                        value={newBookName}
                        onChange={(e) => setNewBookName(e.target.value)}
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="sa-form-label">From Cheque No. *</span>
                      <input
                        className="sa-input w-full font-mono"
                        placeholder="e.g. 000101"
                        value={newBookFrom}
                        onChange={(e) => setNewBookFrom(e.target.value.replace(/\D/g, ''))}
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="sa-form-label">To Cheque No. *</span>
                      <input
                        className="sa-input w-full font-mono"
                        placeholder="e.g. 000200"
                        value={newBookTo}
                        onChange={(e) => setNewBookTo(e.target.value.replace(/\D/g, ''))}
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="sa-form-label">Received Date</span>
                      <input
                        type="date"
                        className="sa-input w-full font-mono"
                        value={newBookDate}
                        onChange={(e) => setNewBookDate(e.target.value)}
                      />
                    </label>
                    <button
                      type="button"
                      disabled={savingBook}
                      onClick={() => void handleAddChequeBook()}
                      className="sa-btn-primary whitespace-nowrap shrink-0"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{savingBook ? 'Saving...' : 'Save Range'}</span>
                    </button>
                  </div>
                )}

                {/* Existing Cheque Books Summary Strip */}
                {(activeBankLedger?.chequeBooks?.length || 0) > 0 && (
                  <div className="pt-2 border-t border-[var(--sa-border)] flex flex-wrap gap-2">
                    {(activeBankLedger?.chequeBooks || []).map((bk) => {
                      const bkRows = chequeRegister.rows.filter((r) => r.bookId === bk.id);
                      const avail = bkRows.filter((r) => r.status === 'available').length;
                      const iss = bkRows.filter((r) => r.status === 'issued').length;
                      const canc = bkRows.filter((r) => r.status === 'cancelled').length;
                      return (
                        <div
                          key={bk.id}
                          className="flex items-center gap-3 px-2.5 py-1.5 rounded-[3px] border border-[var(--sa-border)] bg-[var(--sa-surface-alt)] text-[12px]"
                        >
                          <div>
                            <div className="font-semibold text-[var(--sa-text)]">
                              {bk.bookName || 'Cheque Book'}{' '}
                              <span className="font-mono text-[var(--sa-navy)] dark:text-[var(--sa-primary)]">
                                ({bk.fromNumber}–{bk.toNumber})
                              </span>
                            </div>
                            <div className="text-[11px] text-[var(--sa-muted)] font-mono tabular-nums">
                              {avail} avail · {iss} issued · {canc} cancelled
                            </div>
                          </div>
                          <label className="inline-flex items-center gap-1 text-[11px] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={bk.active !== false}
                              onChange={(e) => void handleToggleBookActive(bk.id, e.target.checked)}
                              className="accent-[var(--sa-navy)]"
                            />
                            <span>Active</span>
                          </label>
                          {iss === 0 && (
                            <button
                              type="button"
                              onClick={() => void handleDeleteBook(bk.id)}
                              className="p-1 text-[var(--sa-muted)] hover:text-[var(--sa-danger)] cursor-pointer"
                              title="Remove unused cheque book"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* KPI Strip */}
              <div className="grid grid-cols-2 md:grid-cols-5 gap-2.5">
                <div className="sa-card px-3 py-2">
                  <div className="text-[11px] uppercase tracking-wider text-[var(--sa-muted)] font-semibold">
                    Total Leaves
                  </div>
                  <div className="text-[18px] font-mono font-bold text-[var(--sa-text)] tabular-nums">
                    {chequeRegister.totalLeaves}
                  </div>
                </div>
                <div className="sa-card px-3 py-2">
                  <div className="text-[11px] uppercase tracking-wider text-[var(--sa-muted)] font-semibold">
                    Available
                  </div>
                  <div className="text-[18px] font-mono font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                    {chequeRegister.availableCount}
                  </div>
                </div>
                <div className="sa-card px-3 py-2">
                  <div className="text-[11px] uppercase tracking-wider text-[var(--sa-muted)] font-semibold">
                    Issued
                  </div>
                  <div className="text-[18px] font-mono font-bold text-[var(--sa-navy)] dark:text-[var(--sa-primary)] tabular-nums">
                    {chequeRegister.issuedCount}
                  </div>
                </div>
                <div className="sa-card px-3 py-2">
                  <div className="text-[11px] uppercase tracking-wider text-[var(--sa-muted)] font-semibold">
                    Cancelled
                  </div>
                  <div className="text-[18px] font-mono font-bold text-[var(--sa-danger)] tabular-nums">
                    {chequeRegister.cancelledCount}
                  </div>
                </div>
                <div className="sa-card px-3 py-2">
                  <div className="text-[11px] uppercase tracking-wider text-[var(--sa-muted)] font-semibold">
                    Next Auto Cheque #
                  </div>
                  <div className="text-[18px] font-mono font-bold text-[var(--sa-accent-text)] tabular-nums">
                    {chequeRegister.nextAvailable?.chequeNo || '—'}
                  </div>
                </div>
              </div>

              {/* Filter Bar */}
              <div className="sa-card p-2.5 flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--sa-muted)]" />
                  <input
                    className="sa-input w-full pl-8"
                    placeholder="Search cheque #, party, voucher #, or reason..."
                    value={regSearch}
                    onChange={(e) => setRegSearch(e.target.value)}
                  />
                </div>
                {(activeBankLedger?.chequeBooks?.length || 0) > 1 && (
                  <select
                    className="sa-input"
                    value={regBookFilter}
                    onChange={(e) => setRegBookFilter(e.target.value)}
                  >
                    <option value="all">All Cheque Books</option>
                    {(activeBankLedger?.chequeBooks || []).map((bk) => (
                      <option key={bk.id} value={bk.id}>
                        {bk.bookName || 'Book'} ({bk.fromNumber}–{bk.toNumber})
                      </option>
                    ))}
                  </select>
                )}
                <div className="inline-flex border border-[var(--sa-border-strong)] rounded-[2px] bg-[var(--sa-surface-alt)] p-0.5">
                  {(
                    [
                      ['all', 'All'],
                      ['available', 'Available'],
                      ['issued', 'Issued'],
                      ['cancelled', 'Cancelled'],
                    ] as const
                  ).map(([st, lbl]) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setRegStatusFilter(st)}
                      className={`px-2.5 py-1 text-[12px] font-semibold rounded-[2px] whitespace-nowrap shrink-0 cursor-pointer ${
                        regStatusFilter === st
                          ? 'bg-[var(--sa-navy)] text-white'
                          : 'text-[var(--sa-muted)] hover:text-[var(--sa-text)]'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  disabled={filteredRegisterRows.length === 0}
                  onClick={handleExportChequeRegister}
                  className="sa-btn"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>Excel</span>
                </button>
              </div>

              {/* Register Table */}
              <div className="sa-card overflow-x-auto">
                <table className="w-full border-collapse text-[13px]">
                  <thead>
                    <tr className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] text-[var(--sa-text-secondary)]">
                      <th className="px-3 py-2 text-left">Cheque No.</th>
                      <th className="px-3 py-2 text-left">Cheque Book</th>
                      <th className="px-3 py-2 text-left">Status</th>
                      <th className="px-3 py-2 text-left">Date</th>
                      <th className="px-3 py-2 text-left">Party / Voucher</th>
                      <th className="px-3 py-2 text-right">Amount</th>
                      <th className="px-3 py-2 text-left">Reason / Notes</th>
                      <th className="px-3 py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--sa-border)]">
                    {chequeRegister.totalLeaves === 0 ? (
                      <tr>
                        <td colSpan={8} className="px-4 py-8 text-center space-y-2">
                          <div className="text-[var(--sa-muted)]">
                            No cheque book series configured for <strong>{activeBankLedger?.name}</strong> yet.
                          </div>
                          <button
                            type="button"
                            onClick={() => setShowAddBookForm(true)}
                            className="sa-btn-primary inline-flex items-center gap-1.5"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Add First Cheque Book Series</span>
                          </button>
                        </td>
                      </tr>
                    ) : filteredRegisterRows.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="px-4 py-8 text-center text-[var(--sa-muted)]">
                          No cheque leaves match the current filter.
                        </td>
                      </tr>
                    ) : (
                      filteredRegisterRows.map((r) => (
                        <tr key={`${r.bookId}_${r.chequeNo}`} className="hover:bg-[var(--sa-surface-hover)]">
                          <td className="px-3 py-1.5 font-mono font-bold text-[var(--sa-text)] whitespace-nowrap">
                            {r.chequeNo}
                          </td>
                          <td className="px-3 py-1.5 text-[12px] text-[var(--sa-muted)] whitespace-nowrap">
                            {r.bookName} <span className="font-mono">({r.bookRangeLabel})</span>
                          </td>
                          <td className="px-3 py-1.5 whitespace-nowrap">
                            {r.status === 'available' ? (
                              <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-emerald-700 dark:text-emerald-400">
                                <CheckCircle2 className="w-3.5 h-3.5" /> Available
                              </span>
                            ) : r.status === 'issued' ? (
                              <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-[var(--sa-navy)] dark:text-[var(--sa-primary)]">
                                Issued
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-[var(--sa-danger)]">
                                <Ban className="w-3.5 h-3.5" /> Cancelled
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-1.5 font-mono text-[12px] whitespace-nowrap">
                            {r.date ? formatDateDisplay(r.date, company.dateFormat) : '—'}
                          </td>
                          <td className="px-3 py-1.5">
                            {r.voucher ? (
                              <button
                                type="button"
                                onClick={() => onOpenVoucher(r.voucher!)}
                                className="text-left hover:underline cursor-pointer"
                              >
                                <span className="font-semibold text-[var(--sa-text)]">
                                  {r.partyName || r.voucher.voucherType}
                                </span>{' '}
                                <span className="font-mono text-[11.5px] text-[var(--sa-navy)] dark:text-[var(--sa-primary)]">
                                  #{r.voucher.voucherNo}
                                </span>
                              </button>
                            ) : (
                              <span className="text-[var(--sa-muted)]">—</span>
                            )}
                          </td>
                          <td className="px-3 py-1.5 text-right font-mono tabular-nums font-semibold whitespace-nowrap">
                            {r.amountPaise ? fmt(r.amountPaise) : '—'}
                          </td>
                          <td className="px-3 py-1.5 text-[12px] text-[var(--sa-muted)]">
                            {r.cancelReason || (r.voucher?.narration ? r.voucher.narration.slice(0, 50) : '—')}
                          </td>
                          <td className="px-3 py-1.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              {r.status === 'available' && (
                                <>
                                  {onCreatePaymentVoucher && activeBankLedger && (
                                    <button
                                      type="button"
                                      onClick={() => onCreatePaymentVoucher(activeBankLedger.id)}
                                      className="sa-btn py-0.5 px-2 text-[11.5px]"
                                    >
                                      Pay
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setCancelLeafTarget(r);
                                      setCancelLeafReason('Spoilt / Damaged Leaf');
                                    }}
                                    className="sa-btn py-0.5 px-2 text-[11.5px] text-[var(--sa-danger)]"
                                  >
                                    Cancel Leaf
                                  </button>
                                </>
                              )}
                              {r.status === 'issued' && r.voucher && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    handleLoadVoucherForCheque(r.voucher!.id);
                                    setTab('cheque_print');
                                  }}
                                  className="sa-btn py-0.5 px-2 text-[11.5px]"
                                  title="Print cheque leaf"
                                >
                                  <Printer className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {r.status === 'cancelled' && r.cancelSource === 'manual' && (
                                <button
                                  type="button"
                                  onClick={() => void handleRestoreCancelledLeaf(r)}
                                  className="sa-btn py-0.5 px-2 text-[11.5px]"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  <span>Restore</span>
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
            </>
          )}

          {/* Cancel Cheque Leaf Modal */}
          {cancelLeafTarget && (
            <div
              className="fixed inset-0 z-50 bg-slate-950/55 flex items-center justify-center p-4"
              onClick={() => setCancelLeafTarget(null)}
            >
              <div
                className="w-full max-w-sm bg-[var(--sa-surface)] border border-[var(--sa-border-strong)] rounded-[3px] shadow-2xl overflow-hidden"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="bg-[var(--sa-navy)] text-white px-4 py-2.5 flex items-center justify-between">
                  <span className="font-display font-bold text-[14px]">
                    Cancel Cheque #{cancelLeafTarget.chequeNo}
                  </span>
                  <button
                    type="button"
                    onClick={() => setCancelLeafTarget(null)}
                    className="p-0.5 hover:bg-white/15 rounded-[2px] cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="p-4 space-y-2.5">
                  <div className="text-[12.5px] text-[var(--sa-text-secondary)]">
                    Marking leaf <strong>#{cancelLeafTarget.chequeNo}</strong> as Cancelled prevents auto-picking it on future Payment vouchers.
                  </div>
                  <label className="space-y-1 block">
                    <span className="sa-form-label">Cancellation Reason</span>
                    <input
                      autoFocus
                      className="sa-input w-full"
                      value={cancelLeafReason}
                      onChange={(e) => setCancelLeafReason(e.target.value)}
                      placeholder="e.g. Spoilt / Printing Error / Stop Payment"
                    />
                  </label>
                </div>
                <div className="px-4 py-2.5 bg-[var(--sa-surface-alt)] border-t border-[var(--sa-border)] flex justify-end gap-2">
                  <button type="button" onClick={() => setCancelLeafTarget(null)} className="sa-btn">
                    Back
                  </button>
                  <button
                    type="button"
                    disabled={savingBook}
                    onClick={() => void handleConfirmCancelLeaf()}
                    className="sa-btn-danger"
                  >
                    {savingBook ? 'Saving...' : 'Mark Cancelled'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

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

      {/* TAB 3: BANK DEPOSIT SLIP */}
      {tab === 'deposit_slip' && (() => {
        const activeBank = bankLedgers.find((b) => b.id === selectedBankId) || bankLedgers[0];
        const sym = company.currencySymbol || '₹';
        const fmt = (p: number) => formatMoney(p, { symbol: sym, decimals: company.decimalPlaces ?? 2, showZero: true });
        const receiptVouchers = dataset.vouchers
          .filter(
            (v) =>
              !v.isCancelled &&
              v.voucherType === 'Receipt' &&
              (!activeBank || v.entries.some((e) => e.ledgerId === activeBank.id && e.drCr === 'Dr'))
          )
          .slice(0, 30);

        const selectedFromBooks = receiptVouchers
          .filter((v) => slipSelectedIds.includes(v.id))
          .map((v) => {
            const bankEntry = v.entries.find((e) => e.ledgerId === activeBank?.id);
            return {
              chequeNo: bankEntry?.chequeNo || v.referenceNo || v.voucherNo,
              chequeDate: bankEntry?.chequeDate || v.date,
              partyName: v.partyLedgerName || v.entries.find((e) => e.drCr === 'Cr')?.ledgerName || 'Party',
              bankBranch: '',
              amountPaise: bankEntry?.amountPaise || v.totalDebitPaise || 0,
            };
          });

        const manualMapped = slipManualLines
          .map((m) => ({
            chequeNo: m.chequeNo || 'CASH',
            chequeDate: m.chequeDate,
            partyName: m.partyName || 'Cash / Deposit',
            bankBranch: m.bankBranch,
            amountPaise: toMinor(m.amount),
          }))
          .filter((m) => m.amountPaise > 0);

        const slipLines = [...selectedFromBooks, ...manualMapped];
        const totalPaise = slipLines.reduce((s, l) => s + l.amountPaise, 0);

        const renderSlipCopy = (copyLabel: string) => (
          <div className="border-2 border-[#0f1f35] rounded-[3px] p-4 bg-white text-slate-900">
            <div className="flex items-start justify-between border-b-2 border-[#0f1f35] pb-2 mb-2.5 gap-3">
              <div>
                <div className="text-[15px] font-extrabold text-[#0f1f35]">
                  {activeBank?.name || 'BANK'} — DEPOSIT SLIP
                </div>
                <div className="text-[11px] text-slate-600 mt-0.5">
                  Branch: {slipBranch || 'Main Branch'} · A/c No: <strong>{slipAccountNo || '—'}</strong>
                </div>
              </div>
              <div className="text-right shrink-0">
                <div className="text-[10px] font-bold uppercase px-2 py-0.5 border border-[#0f1f35] inline-block">
                  {copyLabel}
                </div>
                <div className="text-[11px] font-mono mt-1">
                  Date: <strong>{formatDateDisplay(slipDate)}</strong>
                </div>
              </div>
            </div>
            <div className="text-[11.5px] mb-2">
              <strong>Account Holder:</strong> {company.name}
              {company.address ? ` · ${company.address}` : ''}
            </div>
            <table className="w-full border-collapse text-[11.5px]">
              <thead>
                <tr className="bg-slate-100">
                  <th className="border border-slate-400 px-2 py-1 text-center w-8">#</th>
                  <th className="border border-slate-400 px-2 py-1 text-left">Cheque / Ref</th>
                  <th className="border border-slate-400 px-2 py-1 text-left">Chq Date</th>
                  <th className="border border-slate-400 px-2 py-1 text-left">Drawer / Party</th>
                  <th className="border border-slate-400 px-2 py-1 text-left">Bank / Branch</th>
                  <th className="border border-slate-400 px-2 py-1 text-right">Amount</th>
                </tr>
              </thead>
              <tbody>
                {slipLines.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="border border-slate-300 px-2 py-4 text-center text-slate-400">
                      Select receipt cheques or add a manual cash/cheque row on the left.
                    </td>
                  </tr>
                ) : (
                  slipLines.map((l, idx) => (
                    <tr key={idx}>
                      <td className="border border-slate-300 px-2 py-1 text-center">{idx + 1}</td>
                      <td className="border border-slate-300 px-2 py-1 font-mono font-bold">{l.chequeNo}</td>
                      <td className="border border-slate-300 px-2 py-1 font-mono">{formatDateDisplay(l.chequeDate)}</td>
                      <td className="border border-slate-300 px-2 py-1">{l.partyName}</td>
                      <td className="border border-slate-300 px-2 py-1 text-slate-600">{l.bankBranch || '—'}</td>
                      <td className="border border-slate-300 px-2 py-1 text-right font-mono font-bold">{fmt(l.amountPaise)}</td>
                    </tr>
                  ))
                )}
              </tbody>
              <tfoot>
                <tr className="bg-slate-50">
                  <td colSpan={5} className="border border-slate-400 px-2 py-1.5 text-right font-bold">
                    Total ({slipLines.length} instrument{slipLines.length === 1 ? '' : 's'})
                  </td>
                  <td className="border border-slate-400 px-2 py-1.5 text-right font-mono font-extrabold text-[13px]">
                    {fmt(totalPaise)}
                  </td>
                </tr>
              </tfoot>
            </table>
            <div className="mt-2 text-[11px]">
              <strong>In Words:</strong> {numberToWordsINR(totalPaise)}
            </div>
            <div className="mt-7 flex justify-between text-[10.5px] text-slate-600">
              <span>Deposited By (Sign &amp; Mobile)</span>
              <span>Cashier / Bank Stamp</span>
            </div>
          </div>
        );

        return (
          <div className="grid grid-cols-1 xl:grid-cols-[360px_minmax(0,1fr)] gap-3">
            <div className="space-y-3">
              <div className="sa-card p-3.5 space-y-2.5">
                <div className="text-[13px] font-bold">Slip Details</div>
                <div>
                  <label className="text-[11px] font-semibold text-[var(--sa-muted)]">Deposit Bank</label>
                  <select className="sa-input w-full mt-0.5" value={selectedBankId} onChange={(e) => setSelectedBankId(e.target.value)}>
                    {bankLedgers.map((b) => (
                      <option key={b.id} value={b.id}>{b.name}</option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[11px] font-semibold text-[var(--sa-muted)]">Slip Date</label>
                    <input type="date" className="sa-input w-full mt-0.5 font-mono" value={slipDate} onChange={(e) => setSlipDate(e.target.value)} />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-[var(--sa-muted)]">A/c No</label>
                    <input className="sa-input w-full mt-0.5 font-mono" placeholder="e.g. 502000..." value={slipAccountNo} onChange={(e) => setSlipAccountNo(e.target.value)} />
                  </div>
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-[var(--sa-muted)]">Branch Name</label>
                  <input className="sa-input w-full mt-0.5" placeholder="e.g. Ring Road Branch" value={slipBranch} onChange={(e) => setSlipBranch(e.target.value)} />
                </div>
                <button
                  type="button"
                  disabled={slipLines.length === 0}
                  onClick={() => printElementHtml(depositSlipRef.current, `Deposit Slip - ${activeBank?.name || 'Bank'}`)}
                  className="sa-btn-primary w-full inline-flex items-center justify-center gap-1.5"
                >
                  <Printer className="w-4 h-4" />
                  Print Dual-Copy Deposit Slip
                </button>
              </div>

              <div className="sa-card overflow-hidden">
                <div className="sa-section-head">
                  <span>Pick Receipts from Books</span>
                  <span className="font-mono text-[11px]">{slipSelectedIds.length} picked</span>
                </div>
                <div className="max-h-52 overflow-y-auto divide-y divide-[var(--sa-border)] text-[12px]">
                  {receiptVouchers.length === 0 ? (
                    <div className="p-3 text-[var(--sa-muted)]">No Receipt vouchers for this bank yet.</div>
                  ) : (
                    receiptVouchers.map((v) => {
                      const checked = slipSelectedIds.includes(v.id);
                      return (
                        <label key={v.id} className="px-3 py-2 flex items-center justify-between gap-2 cursor-pointer hover:bg-[var(--sa-surface-hover)]">
                          <div className="flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) =>
                                setSlipSelectedIds((prev) =>
                                  e.target.checked ? [...prev, v.id] : prev.filter((id) => id !== v.id)
                                )
                              }
                            />
                            <div className="min-w-0">
                              <div className="font-semibold truncate">{v.partyLedgerName || v.voucherNo}</div>
                              <div className="text-[10.5px] font-mono text-[var(--sa-muted)]">{formatDateDisplay(v.date)} · #{v.voucherNo}</div>
                            </div>
                          </div>
                          <span className="font-mono font-bold shrink-0">{fmt(v.totalDebitPaise)}</span>
                        </label>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="sa-card p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-bold">Manual Cheque / Cash Row</span>
                  <button
                    type="button"
                    onClick={() =>
                      setSlipManualLines((prev) => [
                        ...prev,
                        { id: `${Date.now()}`, chequeNo: '', chequeDate: slipDate, partyName: '', bankBranch: '', amount: '' },
                      ])
                    }
                    className="sa-btn text-[11px] py-0.5 px-2 inline-flex items-center gap-1"
                  >
                    <Plus className="w-3 h-3" /> Add
                  </button>
                </div>
                {slipManualLines.map((m) => (
                  <div key={m.id} className="grid grid-cols-2 gap-1.5 border-t border-[var(--sa-border)] pt-2">
                    <input className="sa-input text-[11.5px] font-mono" placeholder="Chq No / CASH" value={m.chequeNo} onChange={(e) => setSlipManualLines((prev) => prev.map((r) => (r.id === m.id ? { ...r, chequeNo: e.target.value } : r)))} />
                    <input className="sa-input text-[11.5px] font-mono text-right" placeholder="Amount" type="number" value={m.amount} onChange={(e) => setSlipManualLines((prev) => prev.map((r) => (r.id === m.id ? { ...r, amount: e.target.value } : r)))} />
                    <input className="sa-input text-[11.5px]" placeholder="Party / Drawer" value={m.partyName} onChange={(e) => setSlipManualLines((prev) => prev.map((r) => (r.id === m.id ? { ...r, partyName: e.target.value } : r)))} />
                    <div className="flex gap-1">
                      <input className="sa-input text-[11.5px] w-full" placeholder="Bank" value={m.bankBranch} onChange={(e) => setSlipManualLines((prev) => prev.map((r) => (r.id === m.id ? { ...r, bankBranch: e.target.value } : r)))} />
                      <button type="button" onClick={() => setSlipManualLines((prev) => prev.filter((r) => r.id !== m.id))} className="sa-btn px-1.5 text-red-600"><Trash2 className="w-3.5 h-3.5" /></button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="sa-card p-4 overflow-auto">
              <div ref={depositSlipRef} className="space-y-4 max-w-3xl mx-auto">
                {renderSlipCopy('Bank Copy')}
                <div className="border-t border-dashed border-slate-400 text-center text-[10px] text-slate-400 pt-1">
                  — Cut Here —
                </div>
                {renderSlipCopy('Customer Counterfoil')}
              </div>
            </div>
          </div>
        );
      })()}

      {/* TAB 4: SUPPLIER PAYMENT ADVICE */}
      {tab === 'payment_advice' && (() => {
        const sym = company.currencySymbol || '₹';
        const fmt = (p: number) => formatMoney(p, { symbol: sym, decimals: company.decimalPlaces ?? 2, showZero: true });
        const payments = dataset.vouchers
          .filter((v) => !v.isCancelled && v.voucherType === 'Payment')
          .sort((a, b) => b.date.localeCompare(a.date));
        const selectedVch = payments.find((v) => v.id === adviceVoucherId) || payments[0];
        const partyLines = selectedVch ? selectedVch.entries.filter((e) => e.drCr === 'Dr') : [];
        const crEntry = selectedVch?.entries.find((e) => e.drCr === 'Cr');
        const supplierLedger = selectedVch
          ? dataset.ledgers.find((l) => l.id === (selectedVch.partyLedgerId || partyLines[0]?.ledgerId))
          : undefined;
        const utrDisplay = adviceUtrNo || crEntry?.chequeNo || selectedVch?.referenceNo || '—';
        const shareText = selectedVch
          ? `Payment Advice from ${company.name}\nPaid To: ${supplierLedger?.name || selectedVch.partyLedgerName || ''}\nAmount: ${fmt(selectedVch.totalDebitPaise)}\nDate: ${formatDateDisplay(selectedVch.date)}\nMode: ${adviceMode} · Ref/UTR: ${utrDisplay}\nVoucher #: ${selectedVch.voucherNo}`
          : '';
        const phone = (supplierLedger?.mobile || '').replace(/\D/g, '');

        return (
          <div className="grid grid-cols-1 xl:grid-cols-[340px_minmax(0,1fr)] gap-3">
            <div className="sa-card p-3.5 space-y-2.5 h-fit">
              <div className="text-[13px] font-bold">Select Payment Voucher</div>
              <select
                className="sa-input w-full"
                value={selectedVch?.id || ''}
                onChange={(e) => setAdviceVoucherId(e.target.value)}
              >
                {payments.length === 0 && <option value="">No Payment vouchers found</option>}
                {payments.map((v) => (
                  <option key={v.id} value={v.id}>
                    #{v.voucherNo} · {v.partyLedgerName || v.entries[0]?.ledgerName || 'Payment'} ({fmt(v.totalDebitPaise)})
                  </option>
                ))}
              </select>
              <div>
                <label className="text-[11px] font-semibold text-[var(--sa-muted)]">Payment Mode</label>
                <select className="sa-input w-full mt-0.5" value={adviceMode} onChange={(e) => setAdviceMode(e.target.value)}>
                  <option value="NEFT / RTGS">NEFT / RTGS</option>
                  <option value="IMPS / UPI">IMPS / UPI</option>
                  <option value="Cheque">Cheque</option>
                  <option value="Cash">Cash</option>
                </select>
              </div>
              <div>
                <label className="text-[11px] font-semibold text-[var(--sa-muted)]">UTR / Cheque No (Override)</label>
                <input
                  className="sa-input w-full mt-0.5 font-mono"
                  placeholder={crEntry?.chequeNo || 'Optional UTR / Cheque #'}
                  value={adviceUtrNo}
                  onChange={(e) => setAdviceUtrNo(e.target.value)}
                />
              </div>
              <div className="pt-1 flex flex-col gap-2">
                <button
                  type="button"
                  disabled={!selectedVch}
                  onClick={() => printElementHtml(adviceRef.current, `Payment Advice - ${selectedVch?.voucherNo || ''}`)}
                  className="sa-btn-primary w-full inline-flex items-center justify-center gap-1.5"
                >
                  <Printer className="w-4 h-4" />
                  Print / Save PDF
                </button>
                {selectedVch && (
                  <div className="grid grid-cols-2 gap-2">
                    <a
                      href={buildWhatsAppUrl(phone, shareText)}
                      target="_blank"
                      rel="noreferrer"
                      className="sa-btn inline-flex items-center justify-center gap-1.5 text-[12px]"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      WhatsApp
                    </a>
                    <a
                      href={buildMailtoUrl(supplierLedger?.email || '', `Payment Advice #${selectedVch.voucherNo} - ${company.name}`, shareText)}
                      className="sa-btn inline-flex items-center justify-center gap-1.5 text-[12px]"
                    >
                      <Mail className="w-3.5 h-3.5" />
                      Email
                    </a>
                  </div>
                )}
              </div>
            </div>

            <div className="sa-card p-4 overflow-auto">
              {!selectedVch ? (
                <div className="p-10 text-center text-[var(--sa-muted)]">
                  Create a Payment voucher first to print a Supplier Payment Advice.
                </div>
              ) : (
                <div ref={adviceRef} className="max-w-3xl mx-auto border-2 border-[#0f1f35] rounded-[3px] p-6 bg-white text-slate-900">
                  <div className="flex items-start justify-between border-b-2 border-[#0f1f35] pb-3 mb-4 gap-3">
                    <div>
                      <div className="text-[19px] font-extrabold text-[#0f1f35]">{company.name}</div>
                      <div className="text-[11.5px] text-slate-600 mt-0.5">
                        {company.address}{company.city ? `, ${company.city}` : ''}{company.state ? ` — ${company.state}` : ''}
                      </div>
                      <div className="text-[11px] text-slate-600 mt-0.5">
                        {company.gstin && <>GSTIN: <strong>{company.gstin}</strong></>}
                        {company.phone && <> · Ph: {company.phone}</>}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-[14px] font-extrabold tracking-wide text-teal-700">PAYMENT ADVICE</div>
                      <div className="text-[11.5px] font-mono mt-1">Ref #: <strong>{selectedVch.voucherNo}</strong></div>
                      <div className="text-[11.5px] font-mono">Date: <strong>{formatDateDisplay(selectedVch.date)}</strong></div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4 text-[12px]">
                    <div className="bg-slate-50 border border-slate-300 rounded-[3px] p-2.5">
                      <div className="text-[10px] font-bold uppercase text-slate-500 mb-1">Paid To (Supplier)</div>
                      <div className="font-extrabold text-[13.5px]">{supplierLedger?.name || selectedVch.partyLedgerName || partyLines[0]?.ledgerName}</div>
                      {supplierLedger?.address && <div className="text-slate-600">{supplierLedger.address}</div>}
                      {supplierLedger?.gstin && <div className="font-mono text-slate-600">GSTIN: {supplierLedger.gstin}</div>}
                    </div>
                    <div className="bg-slate-50 border border-slate-300 rounded-[3px] p-2.5">
                      <div className="text-[10px] font-bold uppercase text-slate-500 mb-1">Payment Details</div>
                      <div><strong>From Bank:</strong> {crEntry?.ledgerName || 'Bank / Cash'}</div>
                      <div><strong>Mode:</strong> {adviceMode}</div>
                      <div><strong>UTR / Chq #:</strong> <span className="font-mono font-bold">{utrDisplay}</span></div>
                    </div>
                  </div>

                  <table className="w-full border-collapse text-[12px]">
                    <thead>
                      <tr className="bg-[#0f1f35] text-white">
                        <th className="px-2.5 py-2 text-left w-8">#</th>
                        <th className="px-2.5 py-2 text-left">Particulars</th>
                        <th className="px-2.5 py-2 text-left">Ref Type</th>
                        <th className="px-2.5 py-2 text-left">Bill Ref</th>
                        <th className="px-2.5 py-2 text-right">Amount ({sym})</th>
                      </tr>
                    </thead>
                    <tbody>
                      {partyLines.map((e, i) => (
                        <tr key={i}>
                          <td className="border-b border-slate-300 px-2.5 py-2">{i + 1}</td>
                          <td className="border-b border-slate-300 px-2.5 py-2 font-semibold">{e.ledgerName}</td>
                          <td className="border-b border-slate-300 px-2.5 py-2 text-slate-600">{e.billRefType || 'On Account'}</td>
                          <td className="border-b border-slate-300 px-2.5 py-2 font-mono font-bold">{e.billRefName || '—'}</td>
                          <td className="border-b border-slate-300 px-2.5 py-2 text-right font-mono font-bold">{fmt(e.amountPaise)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="bg-slate-100">
                        <td colSpan={4} className="px-2.5 py-2 text-right font-bold">Total Payment Released</td>
                        <td className="px-2.5 py-2 text-right font-mono font-extrabold text-[14px] text-[#0f1f35]">
                          {fmt(selectedVch.totalDebitPaise)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>

                  <div className="mt-2.5 text-[11.5px]">
                    <strong>Amount in Words:</strong> {numberToWordsINR(selectedVch.totalDebitPaise)}
                  </div>
                  {selectedVch.narration && (
                    <div className="mt-1.5 text-[11.5px] text-slate-600">
                      <strong>Remarks:</strong> {selectedVch.narration}
                    </div>
                  )}

                  <div className="mt-9 flex justify-between items-end text-[11px] text-slate-600">
                    <span>Computer-generated Payment Advice. Please acknowledge receipt.</span>
                    <div className="text-center border-t border-slate-800 pt-1 min-w-[150px] font-bold text-slate-900">
                      Authorized Signatory
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        );
      })()}
    </div>
  );
}
