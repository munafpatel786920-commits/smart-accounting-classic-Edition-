import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Banknote,
  Calendar,
  Check,
  Download,
  Edit3,
  FileSpreadsheet,
  FileText,
  Landmark,
  Plus,
  Printer,
  Search,
  Trash2,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import type {
  Company,
  CompanyDataset,
  Employee,
  PayrollRecord,
  ScreenId,
  Voucher,
} from '../types/accounting';
import type { NavOptions } from '../types/workspace';
import { isGroupDescendant } from '../utils/constants';
import { exportRowsToCSV, exportRowsToExcel, printElementHtml } from '../utils/exportUtils';
import { downloadBankNeftPdf, downloadPaySheetPdf } from '../utils/payrollPdf';
import {
  formatDateDisplay,
  formatMoney,
  makeSafeId,
  numberToWordsINR,
  toMinor,
  todayIso,
} from '../utils/money';

type PayrollTab = 'run' | 'employees' | 'payslips';

interface AttendanceRow {
  presentDays: number;
  paidLeaveDays: number;
  lwpDays: number;
  overtimeHours: number;
  bonusPaise: number;
  advanceDedPaise: number;
}

interface TallyPayrollScreenProps {
  isActive?: boolean;
  company: Company;
  dataset: CompanyDataset;
  onSavePayroll: (
    rec: Omit<PayrollRecord, 'companyId' | 'createdBy' | 'createdAt' | 'updatedAt'>,
    options?: { skipRefresh?: boolean }
  ) => Promise<void>;
  onSaveMaster: (
    subCol: string,
    data: Record<string, unknown>,
    label: string,
    options?: { skipRefresh?: boolean }
  ) => Promise<string>;
  onDeleteMaster?: (
    subCol: string,
    id: string,
    label: string,
    options?: { skipRefresh?: boolean }
  ) => Promise<void>;
  onSaveVoucher: (
    payload: Omit<Voucher, 'id' | 'companyId' | 'createdBy' | 'createdAt' | 'updatedAt'> & { id?: string }
  ) => Promise<Voucher>;
  onDeleteVoucher?: (v: Voucher, options?: { skipRefresh?: boolean }) => Promise<void>;
  onNavigate?: (screen: ScreenId, opts?: NavOptions) => void;
  onBack: () => void;
}

const ATT_STORAGE_PREFIX = 'sa_easy_payroll_att_v1_';

function daysInMonth(ym: string): number {
  const [yStr, mStr] = ym.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  if (!y || !m || m < 1 || m > 12) return 30;
  return new Date(y, m, 0).getDate();
}

function monthLabel(ym: string): string {
  const [yStr, mStr] = ym.split('-');
  const d = new Date(Number(yStr), (Number(mStr) || 1) - 1, 1);
  if (Number.isNaN(d.getTime())) return ym;
  return d.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
}

function loadAttendanceMap(companyId: string, month: string): Record<string, AttendanceRow> {
  try {
    const raw = localStorage.getItem(`${ATT_STORAGE_PREFIX}${companyId}_${month}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveAttendanceMap(companyId: string, month: string, data: Record<string, AttendanceRow>) {
  try {
    localStorage.setItem(`${ATT_STORAGE_PREFIX}${companyId}_${month}`, JSON.stringify(data));
  } catch {
    // ignore storage errors
  }
}

interface CalcResult {
  totalDays: number;
  paidDays: number;
  lwpDays: number;
  overtimeHours: number;
  basic: number;
  da: number;
  hra: number;
  allowances: number;
  overtime: number;
  bonus: number;
  gross: number;
  pfEe: number;
  pfErEps: number;
  pfErEpf: number;
  esiEe: number;
  esiEr: number;
  pt: number;
  tds: number;
  otherDed: number;
  totalDed: number;
  netPay: number;
  employerContrib: number;
  ctc: number;
  extraLines: { name: string; type: 'Earnings' | 'Deductions'; amountPaise: number }[];
}

function computeMonthlySalary(
  emp: Employee,
  att: AttendanceRow,
  totalDays: number,
  pfCap15k: boolean,
  otMultiplier: number,
  otFixedRsPerHr = 0
): CalcResult {
  const td = Math.max(1, totalDays);
  const paidDays = Math.min(td, Math.max(0, (att.presentDays || 0) + (att.paidLeaveDays || 0)));
  const lwpDays = Math.max(0, td - paidDays);
  const ratio = paidDays / td;
  const otHours = Math.max(0, att.overtimeHours || 0);

  const basic = Math.round((emp.basicSalaryPaise || 0) * ratio);
  const da = Math.round((emp.daPaise || 0) * ratio);
  const hra = Math.round((emp.hraPaise || 0) * ratio);
  let allowances = Math.round((emp.allowancesPaise || 0) * ratio);

  const extraLines: { name: string; type: 'Earnings' | 'Deductions'; amountPaise: number }[] = [];
  let extraDedPaise = 0;
  const structLines = emp.salaryStructure || [];

  // Pass 1: Extra Earnings so Gross is complete before % of Gross deductions
  const basicPlusDa = basic + da;
  for (const line of structLines) {
    const isDed =
      line.type === 'Deductions' || line.type === 'Statutory' || line.type === 'LoansAndAdvances';
    if (isDed) continue;
    let amt = 0;
    if (line.calculationType === 'PercentOfBasic') {
      amt = Math.round((basic * (line.rateOrAmount || 0)) / 100);
    } else if (line.calculationType === 'PercentOfBasicDA') {
      amt = Math.round((basicPlusDa * (line.rateOrAmount || 0)) / 100);
    } else if (line.calculationType === 'PercentOfGross') {
      amt = Math.round(((basic + da + hra + allowances) * (line.rateOrAmount || 0)) / 100);
    } else {
      const rawPaise = Math.round((line.rateOrAmount || 0) * 100);
      amt = line.calculationType === 'Attendance' ? Math.round(rawPaise * ratio) : rawPaise;
    }
    if (amt <= 0) continue;
    allowances += amt;
    extraLines.push({ name: line.payHeadName, type: 'Earnings', amountPaise: amt });
  }

  const hourlyBasic = (emp.basicSalaryPaise || 0) / td / 8;
  const overtime =
    otMultiplier === 0
      ? Math.round(Math.max(0, otFixedRsPerHr) * 100 * otHours)
      : Math.round(hourlyBasic * otMultiplier * otHours);
  const bonus = Math.max(0, Math.round(att.bonusPaise || 0));

  const gross = basic + da + hra + allowances + overtime + bonus;

  // Pass 2: Extra Deductions (can safely use full Gross)
  for (const line of structLines) {
    const isDed =
      line.type === 'Deductions' || line.type === 'Statutory' || line.type === 'LoansAndAdvances';
    if (!isDed) continue;
    let amt = 0;
    if (line.calculationType === 'PercentOfBasic') {
      amt = Math.round((basic * (line.rateOrAmount || 0)) / 100);
    } else if (line.calculationType === 'PercentOfBasicDA') {
      amt = Math.round((basicPlusDa * (line.rateOrAmount || 0)) / 100);
    } else if (line.calculationType === 'PercentOfGross') {
      amt = Math.round((gross * (line.rateOrAmount || 0)) / 100);
    } else {
      const rawPaise = Math.round((line.rateOrAmount || 0) * 100);
      amt = line.calculationType === 'Attendance' ? Math.round(rawPaise * ratio) : rawPaise;
    }
    if (amt <= 0) continue;
    extraDedPaise += amt;
    extraLines.push({ name: line.payHeadName, type: 'Deductions', amountPaise: amt });
  }

  const pfRate = typeof emp.pfRate === 'number' ? emp.pfRate : 12;
  const pfBase = pfCap15k ? Math.min(1500000, basic + da) : basic + da;
  const hasFixedPf = typeof emp.pfFixedPaise === 'number';
  const pfEe = hasFixedPf
    ? Math.max(0, Math.round((emp.pfFixedPaise || 0) * ratio))
    : pfRate > 0
      ? Math.round((pfBase * pfRate) / 100)
      : 0;
  const pfErEps =
    pfEe > 0 || pfRate > 0 ? Math.round((Math.min(1500000, basic + da) * 8.33) / 100) : 0;
  const pfErEpf = pfEe > 0 ? Math.max(0, pfEe - pfErEps) : 0;

  const esiRate = typeof emp.esiRate === 'number' ? emp.esiRate : 0;
  const hasFixedEsi = typeof emp.esiFixedPaise === 'number';
  const esiEligible = hasFixedEsi ? true : esiRate > 0 && gross > 0 && gross <= 2100000;
  const esiEe = hasFixedEsi
    ? Math.max(0, Math.round((emp.esiFixedPaise || 0) * ratio))
    : esiEligible
      ? Math.round((gross * esiRate) / 100)
      : 0;
  const esiEr =
    !hasFixedEsi && esiEligible
      ? Math.round((gross * 3.25) / 100)
      : hasFixedEsi && esiEe > 0
        ? Math.round((gross * 3.25) / 100)
        : 0;

  const pt =
    paidDays > 0
      ? emp.ptRate && emp.ptRate > 0 && !emp.ptPaise
        ? Math.round((gross * emp.ptRate) / 100)
        : Math.max(0, emp.ptPaise || 0)
      : 0;
  const tds =
    emp.tdsRate && emp.tdsRate > 0 && !emp.tdsPaise
      ? Math.round((gross * emp.tdsRate) / 100)
      : Math.max(0, emp.tdsPaise || 0);
  const otherDed = Math.max(0, Math.round(att.advanceDedPaise || 0)) + extraDedPaise;

  const totalDed = pfEe + esiEe + pt + tds + otherDed;
  const netPay = Math.max(0, gross - totalDed);
  const employerContrib = pfErEps + pfErEpf + esiEr;
  const ctc = gross + employerContrib;

  return {
    totalDays: td,
    paidDays,
    lwpDays,
    overtimeHours: otHours,
    basic,
    da,
    hra,
    allowances,
    overtime,
    bonus,
    gross,
    pfEe,
    pfErEps,
    pfErEpf,
    esiEe,
    esiEr,
    pt,
    tds,
    otherDed,
    totalDed,
    netPay,
    employerContrib,
    ctc,
    extraLines,
  };
}

export function EasyPayrollScreen({
  isActive = true,
  company,
  dataset,
  onSavePayroll,
  onSaveMaster,
  onDeleteMaster,
  onSaveVoucher,
  onDeleteVoucher,
  onNavigate,
  onBack,
}: TallyPayrollScreenProps) {
  const sym = company.currencySymbol || '₹';
  const dec = company.decimalPlaces ?? 2;
  const fmt = (p: number) => formatMoney(p, { symbol: sym, decimals: dec, showZero: true });

  const [tab, setTab] = useState<PayrollTab>(() =>
    dataset.employees.length === 0 ? 'employees' : 'run'
  );
  const [month, setMonth] = useState<string>(todayIso().slice(0, 7));
  const [search, setSearch] = useState('');
  const [deptFilter, setDeptFilter] = useState('ALL');
  const [pfCap15k, setPfCap15k] = useState<boolean>(true);
  const [otMultiplier, setOtMultiplier] = useState<number>(1.5);
  const [otFixedRsPerHr, setOtFixedRsPerHr] = useState<string>('150');
  const [attMap, setAttMap] = useState<Record<string, AttendanceRow>>(() =>
    loadAttendanceMap(company.id, todayIso().slice(0, 7))
  );
  const [selectedRunIds, setSelectedRunIds] = useState<Record<string, boolean>>({});
  const [paySelectedIds, setPaySelectedIds] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Employee Add / Edit Modal State
  const [empModalOpen, setEmpModalOpen] = useState(false);
  const [empEditId, setEmpEditId] = useState<string | undefined>(undefined);
  const [empName, setEmpName] = useState('');
  const [empCode, setEmpCode] = useState('');
  const [empDept, setEmpDept] = useState('Staff');
  const [empDesig, setEmpDesig] = useState('');
  const [empDoj, setEmpDoj] = useState(todayIso());
  const [empPan, setEmpPan] = useState('');
  const [empUan, setEmpUan] = useState('');
  const [empEsiNo, setEmpEsiNo] = useState('');
  const [empBank, setEmpBank] = useState('');
  const [empIfsc, setEmpIfsc] = useState('');
  const [ctcTarget, setCtcTarget] = useState('');
  const [basicRs, setBasicRs] = useState('20000');
  const [daRs, setDaRs] = useState('0');
  const [daPct, setDaPct] = useState('0');
  const [hraRs, setHraRs] = useState('8000');
  const [hraPct, setHraPct] = useState('40');
  const [allowRs, setAllowRs] = useState('2000');
  const [allowPct, setAllowPct] = useState('10');
  const [pfPct, setPfPct] = useState('12');
  const [pfRs, setPfRs] = useState('1800');
  const [pfUseFixed, setPfUseFixed] = useState(false);
  const [esiPct, setEsiPct] = useState('0');
  const [esiRs, setEsiRs] = useState('0');
  const [esiUseFixed, setEsiUseFixed] = useState(false);
  const [ptPct, setPtPct] = useState('0');
  const [ptRs, setPtRs] = useState('200');
  const [tdsPct, setTdsPct] = useState('0');
  const [tdsRs, setTdsRs] = useState('0');
  const [extraHeads, setExtraHeads] = useState<
    {
      id: string;
      name: string;
      kind: 'Earnings' | 'Deductions';
      calcMode: 'Flat' | 'PercentOfBasic' | 'PercentOfBasicDA' | 'PercentOfGross';
      pct: string;
      amount: string;
      proRata: boolean;
    }[]
  >([]);

  // Payslip & Payment State
  const [previewSlip, setPreviewSlip] = useState<PayrollRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<
    { mode: 'single'; rec: PayrollRecord } | { mode: 'all_month' } | null
  >(null);
  const slipPrintRef = useRef<HTMLDivElement>(null);

  const calDays = useMemo(() => daysInMonth(month), [month]);

  useEffect(() => {
    setAttMap(loadAttendanceMap(company.id, month));
    setSelectedRunIds({});
    setPaySelectedIds({});
  }, [company.id, month]);

  const bankCashLedgers = useMemo(
    () =>
      dataset.ledgers.filter(
        (l) =>
          isGroupDescendant(l.underGroupId, 'grp_bank', dataset.groups) ||
          isGroupDescendant(l.underGroupId, 'grp_bank_od', dataset.groups) ||
          isGroupDescendant(l.underGroupId, 'grp_cash', dataset.groups)
      ),
    [dataset.ledgers, dataset.groups]
  );
  const [payLedgerId, setPayLedgerId] = useState<string>('');
  const [payDate, setPayDate] = useState<string>(todayIso());

  const effectivePayLedger =
    bankCashLedgers.find((l) => l.id === payLedgerId) || bankCashLedgers[0];

  const departments = useMemo(() => {
    const s = new Set<string>();
    dataset.employees.forEach((e) => {
      if (e.groupName) s.add(e.groupName);
    });
    return Array.from(s).sort();
  }, [dataset.employees]);

  const filteredEmployees = useMemo(() => {
    const q = search.trim().toLowerCase();
    return dataset.employees.filter((e) => {
      if (deptFilter !== 'ALL' && (e.groupName || 'Staff') !== deptFilter) return false;
      if (!q) return true;
      return (
        e.name.toLowerCase().includes(q) ||
        (e.code || '').toLowerCase().includes(q) ||
        (e.groupName || '').toLowerCase().includes(q) ||
        (e.designation || '').toLowerCase().includes(q)
      );
    });
  }, [dataset.employees, deptFilter, search]);

  const getAtt = (empId: string): AttendanceRow =>
    attMap[empId] || {
      presentDays: calDays,
      paidLeaveDays: 0,
      lwpDays: 0,
      overtimeHours: 0,
      bonusPaise: 0,
      advanceDedPaise: 0,
    };

  const updateAtt = (empId: string, patch: Partial<AttendanceRow>) => {
    setAttMap((prev) => {
      const cur = prev[empId] || {
        presentDays: calDays,
        paidLeaveDays: 0,
        lwpDays: 0,
        overtimeHours: 0,
        bonusPaise: 0,
        advanceDedPaise: 0,
      };
      const merged: AttendanceRow = { ...cur, ...patch };
      if (patch.presentDays !== undefined || patch.paidLeaveDays !== undefined) {
        const pd = Math.min(
          calDays,
          Math.max(0, merged.presentDays) + Math.max(0, merged.paidLeaveDays)
        );
        merged.lwpDays = Math.max(0, calDays - pd);
      } else if (patch.lwpDays !== undefined) {
        const lwp = Math.min(calDays, Math.max(0, merged.lwpDays));
        merged.lwpDays = lwp;
        merged.presentDays = Math.max(0, calDays - lwp - Math.max(0, merged.paidLeaveDays));
      }
      const next = { ...prev, [empId]: merged };
      saveAttendanceMap(company.id, month, next);
      return next;
    });
  };

  const markAllPresent = () => {
    const next: Record<string, AttendanceRow> = {};
    for (const e of dataset.employees) {
      const prev = attMap[e.id];
      next[e.id] = {
        presentDays: calDays,
        paidLeaveDays: 0,
        lwpDays: 0,
        overtimeHours: prev?.overtimeHours || 0,
        bonusPaise: prev?.bonusPaise || 0,
        advanceDedPaise: prev?.advanceDedPaise || 0,
      };
    }
    setAttMap(next);
    saveAttendanceMap(company.id, month, next);
    setNotice({
      kind: 'ok',
      text: `All ${dataset.employees.length} employee(s) set to full ${calDays} paid days for ${monthLabel(month)}.`,
    });
  };

  const postedForMonth = useMemo(
    () => dataset.payrollRecords.filter((r) => r.month === month),
    [dataset.payrollRecords, month]
  );
  const postedEmpIds = useMemo(
    () => new Set(postedForMonth.map((r) => r.employeeId)),
    [postedForMonth]
  );

  const otFixedVal = Math.max(0, Number(otFixedRsPerHr) || 0);

  const runRows = useMemo(
    () =>
      filteredEmployees.map((emp) => {
        const att = getAtt(emp.id);
        const calc = computeMonthlySalary(emp, att, calDays, pfCap15k, otMultiplier, otFixedVal);
        return { emp, att, calc, alreadyPosted: postedEmpIds.has(emp.id) };
      }),
    [filteredEmployees, attMap, calDays, pfCap15k, otMultiplier, otFixedVal, postedEmpIds]
  );

  const allRunRows = useMemo(
    () =>
      dataset.employees.map((emp) => {
        const att = getAtt(emp.id);
        const calc = computeMonthlySalary(emp, att, calDays, pfCap15k, otMultiplier, otFixedVal);
        return { emp, att, calc, alreadyPosted: postedEmpIds.has(emp.id) };
      }),
    [dataset.employees, attMap, calDays, pfCap15k, otMultiplier, otFixedVal, postedEmpIds]
  );

  const isRunChecked = (empId: string, alreadyPosted: boolean) => {
    if (selectedRunIds[empId] !== undefined) return selectedRunIds[empId];
    return !alreadyPosted;
  };
  const checkedRunRows = runRows.filter((r) => isRunChecked(r.emp.id, r.alreadyPosted));

  const totalsSummary = useMemo(() => {
    return allRunRows.reduce(
      (acc, r) => {
        acc.gross += r.calc.gross;
        acc.ded += r.calc.totalDed;
        acc.net += r.calc.netPay;
        return acc;
      },
      { gross: 0, ded: 0, net: 0 }
    );
  }, [allRunRows]);

  // Modal Preview Salary
  const modalPreview = useMemo(() => {
    const tmpEmp: Employee = {
      id: empEditId || 'tmp',
      companyId: company.id,
      createdBy: '',
      name: empName || 'Employee',
      code: empCode || 'EMP',
      groupName: empDept,
      designation: empDesig,
      dateOfJoining: empDoj,
      basicSalaryPaise: toMinor(Number(basicRs) || 0),
      daPaise: toMinor(Number(daRs) || 0),
      hraPaise: toMinor(Number(hraRs) || 0),
      allowancesPaise: toMinor(Number(allowRs) || 0),
      pfRate: Math.max(0, Number(pfPct) || 0),
      ...(pfUseFixed ? { pfFixedPaise: toMinor(Number(pfRs) || 0) } : {}),
      esiRate: Math.max(0, Number(esiPct) || 0),
      ...(esiUseFixed ? { esiFixedPaise: toMinor(Number(esiRs) || 0) } : {}),
      ptPaise: toMinor(Number(ptRs) || 0),
      ptRate: Math.max(0, Number(ptPct) || 0),
      tdsPaise: toMinor(Number(tdsRs) || 0),
      tdsRate: Math.max(0, Number(tdsPct) || 0),
      salaryStructure: extraHeads
        .filter((h) => h.name.trim() && ((Number(h.amount) || 0) > 0 || (Number(h.pct) || 0) > 0))
        .map((h) => ({
          payHeadId: h.id,
          payHeadName: h.name.trim(),
          type: h.kind,
          calculationType:
            h.calcMode === 'Flat'
              ? h.proRata
                ? 'Attendance'
                : 'Flat'
              : h.calcMode,
          rateOrAmount:
            h.calcMode === 'Flat'
              ? Number(h.amount) || 0
              : Number(h.pct) || 0,
        })),
    };
    const fullAtt: AttendanceRow = {
      presentDays: calDays,
      paidLeaveDays: 0,
      lwpDays: 0,
      overtimeHours: 0,
      bonusPaise: 0,
      advanceDedPaise: 0,
    };
    return computeMonthlySalary(tmpEmp, fullAtt, calDays, pfCap15k, otMultiplier, otFixedVal);
  }, [
    empEditId,
    company.id,
    empName,
    empCode,
    empDept,
    empDesig,
    empDoj,
    basicRs,
    daRs,
    hraRs,
    allowRs,
    pfPct,
    pfRs,
    pfUseFixed,
    esiPct,
    esiRs,
    esiUseFixed,
    ptRs,
    ptPct,
    tdsRs,
    tdsPct,
    extraHeads,
    calDays,
    pfCap15k,
    otMultiplier,
    otFixedVal,
  ]);

  const openAddEmployee = () => {
    setEmpEditId(undefined);
    setEmpName('');
    setEmpCode(`EMP${String(dataset.employees.length + 1).padStart(3, '0')}`);
    setEmpDept(departments[0] || 'Staff');
    setEmpDesig('');
    setEmpDoj(todayIso());
    setEmpPan('');
    setEmpUan('');
    setEmpEsiNo('');
    setEmpBank('');
    setEmpIfsc('');
    setCtcTarget('');
    setBasicRs('20000');
    setDaRs('0');
    setDaPct('0');
    setHraRs('8000');
    setHraPct('40');
    setAllowRs('2000');
    setAllowPct('10');
    setPfPct('12');
    setPfRs('1800');
    setPfUseFixed(false);
    setEsiPct('0');
    setEsiRs('0');
    setEsiUseFixed(false);
    setPtPct('0');
    setPtRs('200');
    setTdsPct('0');
    setTdsRs('0');
    setExtraHeads([]);
    setEmpModalOpen(true);
  };

  const openEditEmployee = (e: Employee) => {
    setEmpEditId(e.id);
    setEmpName(e.name);
    setEmpCode(e.code || '');
    setEmpDept(e.groupName || 'Staff');
    setEmpDesig(e.designation || '');
    setEmpDoj(e.dateOfJoining || todayIso());
    setEmpPan(e.pan || '');
    setEmpUan(e.uan || '');
    setEmpEsiNo(e.esiNo || '');
    setEmpBank(e.bankAccountNo || '');
    setEmpIfsc(e.ifscCode || '');
    setCtcTarget('');
    const basicVal = (e.basicSalaryPaise || 0) / 100;
    const daVal = (e.daPaise || 0) / 100;
    const hraVal = (e.hraPaise || 0) / 100;
    const allowVal = (e.allowancesPaise || 0) / 100;
    const roughGross = basicVal + daVal + hraVal + allowVal;
    const pctStr = (part: number, base: number) =>
      base > 0 ? String(Number(((part / base) * 100).toFixed(2))) : '0';
    setBasicRs(String(basicVal));
    setDaRs(String(daVal));
    setDaPct(pctStr(daVal, basicVal));
    setHraRs(String(hraVal));
    setHraPct(pctStr(hraVal, basicVal));
    setAllowRs(String(allowVal));
    setAllowPct(pctStr(allowVal, basicVal));
    const pfR = typeof e.pfRate === 'number' ? e.pfRate : 12;
    const hasFixedPf = typeof e.pfFixedPaise === 'number';
    const pfBaseEst = pfCap15k ? Math.min(15000, basicVal + daVal) : basicVal + daVal;
    const pfVal = hasFixedPf ? (e.pfFixedPaise || 0) / 100 : Math.round((pfBaseEst * pfR) / 100);
    setPfPct(String(pfR));
    setPfRs(String(pfVal));
    setPfUseFixed(hasFixedPf);
    const esiR = typeof e.esiRate === 'number' ? e.esiRate : 0;
    const hasFixedEsi = typeof e.esiFixedPaise === 'number';
    const esiVal = hasFixedEsi
      ? (e.esiFixedPaise || 0) / 100
      : esiR > 0 && roughGross <= 21000
        ? Number(((roughGross * esiR) / 100).toFixed(2))
        : 0;
    setEsiPct(String(esiR));
    setEsiRs(String(esiVal));
    setEsiUseFixed(hasFixedEsi);
    const ptVal = (e.ptPaise || 0) / 100;
    const tdsVal = (e.tdsPaise || 0) / 100;
    setPtRs(String(ptVal));
    setPtPct(typeof e.ptRate === 'number' ? String(e.ptRate) : pctStr(ptVal, roughGross));
    setTdsRs(String(tdsVal));
    setTdsPct(typeof e.tdsRate === 'number' ? String(e.tdsRate) : pctStr(tdsVal, roughGross));
    setExtraHeads(
      (e.salaryStructure || []).map((l, idx) => {
        const isPctMode =
          l.calculationType === 'PercentOfBasic' ||
          l.calculationType === 'PercentOfBasicDA' ||
          l.calculationType === 'PercentOfGross';
        const refBase =
          l.calculationType === 'PercentOfBasic'
            ? basicVal
            : l.calculationType === 'PercentOfBasicDA'
              ? basicVal + daVal
              : roughGross;
        const pctVal = isPctMode ? l.rateOrAmount || 0 : 0;
        const amtVal = isPctMode
          ? Number(((refBase * pctVal) / 100).toFixed(2))
          : l.rateOrAmount || 0;
        return {
          id: l.payHeadId || `ex_${idx}`,
          name: l.payHeadName,
          kind:
            l.type === 'Deductions' || l.type === 'Statutory' || l.type === 'LoansAndAdvances'
              ? 'Deductions'
              : 'Earnings',
          calcMode: isPctMode ? l.calculationType as 'PercentOfBasic' | 'PercentOfBasicDA' | 'PercentOfGross' : 'Flat',
          pct: String(pctVal || (refBase > 0 ? Number(((amtVal / refBase) * 100).toFixed(2)) : 0)),
          amount: String(amtVal),
          proRata: l.calculationType === 'Attendance',
        };
      })
    );
    setEmpModalOpen(true);
  };

  const applyGrossSplit = (grossInput: number) => {
    if (!grossInput || grossInput <= 0) return;
    const basic = Math.round(grossInput * 0.5);
    const hra = Math.round(basic * 0.4);
    const da = Math.round(basic * 0.1);
    const allow = Math.max(0, grossInput - basic - hra - da);
    setBasicRs(String(basic));
    setDaRs(String(da));
    setDaPct(basic > 0 ? String(Number(((da / basic) * 100).toFixed(2))) : '0');
    setHraRs(String(hra));
    setHraPct(basic > 0 ? String(Number(((hra / basic) * 100).toFixed(2))) : '0');
    setAllowRs(String(allow));
    setAllowPct(basic > 0 ? String(Number(((allow / basic) * 100).toFixed(2))) : '0');
    const pfBaseEst = pfCap15k ? Math.min(15000, basic + da) : basic + da;
    const nextPfPct = Number(pfPct) || 12;
    setPfUseFixed(false);
    setPfRs(String(Math.round((pfBaseEst * nextPfPct) / 100)));
    setEsiUseFixed(false);
    if (grossInput <= 21000) {
      setEsiPct('0.75');
      setEsiRs(String(Number(((grossInput * 0.75) / 100).toFixed(2))));
    } else {
      setEsiPct('0');
      setEsiRs('0');
    }
  };

  const handleSaveEmployee = async () => {
    if (!empName.trim()) {
      setNotice({ kind: 'err', text: 'Please enter the employee name.' });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const cleanedExtra = extraHeads
        .filter((h) => h.name.trim() && ((Number(h.amount) || 0) > 0 || (Number(h.pct) || 0) > 0))
        .map((h) => ({
          payHeadId: h.id,
          payHeadName: h.name.trim(),
          type: h.kind,
          calculationType:
            h.calcMode === 'Flat'
              ? h.proRata
                ? 'Attendance'
                : 'Flat'
              : h.calcMode,
          rateOrAmount:
            h.calcMode === 'Flat'
              ? Number(h.amount) || 0
              : Number(h.pct) || 0,
        }));
      await onSaveMaster(
        'employees',
        {
          ...(empEditId ? { id: empEditId } : {}),
          name: empName.trim(),
          code:
            empCode.trim() || `EMP${String(dataset.employees.length + 1).padStart(3, '0')}`,
          groupName: empDept.trim() || 'Staff',
          designation: empDesig.trim(),
          dateOfJoining: empDoj || todayIso(),
          pan: empPan.trim().toUpperCase(),
          uan: empUan.trim(),
          esiNo: empEsiNo.trim(),
          bankAccountNo: empBank.trim(),
          ifscCode: empIfsc.trim().toUpperCase(),
          basicSalaryPaise: toMinor(Number(basicRs) || 0),
          daPaise: toMinor(Number(daRs) || 0),
          hraPaise: toMinor(Number(hraRs) || 0),
          allowancesPaise: toMinor(Number(allowRs) || 0),
          pfRate: Math.max(0, Number(pfPct) || 0),
          ...(pfUseFixed ? { pfFixedPaise: toMinor(Number(pfRs) || 0) } : {}),
          esiRate: Math.max(0, Number(esiPct) || 0),
          ...(esiUseFixed ? { esiFixedPaise: toMinor(Number(esiRs) || 0) } : {}),
          ptPaise: toMinor(Number(ptRs) || 0),
          ptRate: Math.max(0, Number(ptPct) || 0),
          tdsPaise: toMinor(Number(tdsRs) || 0),
          tdsRate: Math.max(0, Number(tdsPct) || 0),
          salaryStructure: cleanedExtra,
        },
        empName.trim()
      );
      setEmpModalOpen(false);
      setNotice({
        kind: 'ok',
        text: `${empEditId ? 'Updated' : 'Added'} employee "${empName.trim()}" successfully.`,
      });
    } catch (err) {
      setNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to save employee.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleGeneratePayroll = async () => {
    if (checkedRunRows.length === 0) {
      setNotice({ kind: 'err', text: 'Select at least one employee to generate payroll.' });
      return;
    }
    setBusy(true);
    setNotice(null);
    const usedPayNos = new Set(dataset.payrollRecords.map((r) => r.voucherNo));
    let seq = dataset.payrollRecords.length;
    try {
      for (let i = 0; i < checkedRunRows.length; i++) {
        const row = checkedRunRows[i];
        seq += 1;
        let vNo = `PAY-${month.replace('-', '')}-${String(seq).padStart(3, '0')}`;
        while (usedPayNos.has(vNo)) {
          seq += 1;
          vNo = `PAY-${month.replace('-', '')}-${String(seq).padStart(3, '0')}`;
        }
        usedPayNos.add(vNo);
        const baseAllowances = Math.max(
          0,
          row.calc.allowances -
            row.calc.extraLines
              .filter((x) => x.type === 'Earnings')
              .reduce((s, x) => s + x.amountPaise, 0)
        );
        const advOnly = Math.max(
          0,
          row.calc.otherDed -
            row.calc.extraLines
              .filter((x) => x.type === 'Deductions')
              .reduce((s, x) => s + x.amountPaise, 0)
        );
        const lines: { name: string; type: 'Earnings' | 'Deductions' | 'Statutory' | 'Bonus'; amountPaise: number }[] = [
          { name: 'Basic Salary', type: 'Earnings', amountPaise: row.calc.basic },
        ];
        if (row.calc.da > 0) lines.push({ name: 'Dearness Allowance (DA)', type: 'Earnings', amountPaise: row.calc.da });
        if (row.calc.hra > 0) lines.push({ name: 'HRA', type: 'Earnings', amountPaise: row.calc.hra });
        if (baseAllowances > 0) lines.push({ name: 'Other Allowances', type: 'Earnings', amountPaise: baseAllowances });
        for (const ex of row.calc.extraLines.filter((x) => x.type === 'Earnings')) {
          lines.push({ name: ex.name, type: 'Earnings', amountPaise: ex.amountPaise });
        }
        if (row.calc.bonus > 0) lines.push({ name: 'Bonus / Incentive', type: 'Bonus', amountPaise: row.calc.bonus });
        if (row.calc.overtime > 0) lines.push({ name: 'Overtime Pay', type: 'Earnings', amountPaise: row.calc.overtime });

        if (row.calc.pfEe > 0) lines.push({ name: 'Provident Fund (PF)', type: 'Statutory', amountPaise: row.calc.pfEe });
        if (row.calc.esiEe > 0) lines.push({ name: 'ESI Contribution', type: 'Statutory', amountPaise: row.calc.esiEe });
        if (row.calc.pt > 0) lines.push({ name: 'Professional Tax (PT)', type: 'Statutory', amountPaise: row.calc.pt });
        if (row.calc.tds > 0) lines.push({ name: 'TDS on Salary', type: 'Statutory', amountPaise: row.calc.tds });
        for (const ex of row.calc.extraLines.filter((x) => x.type === 'Deductions')) {
          lines.push({ name: ex.name, type: 'Deductions', amountPaise: ex.amountPaise });
        }
        if (advOnly > 0) lines.push({ name: 'Advance / Loan Deduction', type: 'Deductions', amountPaise: advOnly });

        await onSavePayroll(
          {
            id: makeSafeId('prl'),
            employeeId: row.emp.id,
            employeeName: row.emp.name,
            month,
            voucherNo: vNo,
            date: todayIso(),
            daysPresent: row.calc.paidDays,
            totalDays: row.calc.totalDays,
            overtimeHours: row.calc.overtimeHours,
            basicPaise: row.calc.basic,
            daPaise: row.calc.da,
            hraPaise: row.calc.hra,
            allowancesPaise: row.calc.allowances,
            overtimePaise: row.calc.overtime,
            bonusPaise: row.calc.bonus,
            grossPaise: row.calc.gross,
            pfPaise: row.calc.pfEe,
            esiPaise: row.calc.esiEe,
            ptPaise: row.calc.pt,
            tdsPaise: row.calc.tds,
            otherDeductionPaise: row.calc.otherDed,
            netPayPaise: row.calc.netPay,
            payHeadLines: lines,
          },
          { skipRefresh: i < checkedRunRows.length - 1 }
        );
      }
      setSelectedRunIds({});
      setTab('payslips');
      setNotice({
        kind: 'ok',
        text: `Generated payroll for ${checkedRunRows.length} employee(s) (${monthLabel(month)}). You can now print Payslips or pay salaries from Bank/Cash.`,
      });
    } catch (err) {
      setNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to generate payroll.',
      });
    } finally {
      setBusy(false);
    }
  };

  const unpaidPostedForMonth = postedForMonth.filter((r) => !r.paidVoucherNo);
  const isPayChecked = (rec: PayrollRecord) => {
    if (rec.paidVoucherNo) return false;
    if (paySelectedIds[rec.id] !== undefined) return paySelectedIds[rec.id];
    return true;
  };
  const checkedToPay = unpaidPostedForMonth.filter((r) => isPayChecked(r));
  const totalPayAmount = checkedToPay.reduce((s, r) => s + r.netPayPaise, 0);

  const handlePaySalaries = async (recordsToPay: PayrollRecord[]) => {
    if (recordsToPay.length === 0) {
      setNotice({ kind: 'err', text: 'Select at least one unpaid salary record.' });
      return;
    }
    if (!effectivePayLedger) {
      setNotice({ kind: 'err', text: 'Create at least one Bank or Cash ledger first to pay salaries.' });
      return;
    }
    const payAmt = recordsToPay.reduce((s, r) => s + r.netPayPaise, 0);
    setBusy(true);
    setNotice(null);
    try {
      let salaryPayableLedger = dataset.ledgers.find((l) =>
        /salary\s*payable|salaries\s*payable|payroll\s*payable|wages\s*payable|salary\s*exp/i.test(
          l.name
        )
      );
      if (!salaryPayableLedger) {
        const liabilityGrp =
          dataset.groups.find((g) => g.name.toLowerCase().includes('current liabilit')) ||
          dataset.groups.find((g) => g.name.toLowerCase().includes('indirect exp')) ||
          dataset.groups[0];
        if (!liabilityGrp) throw new Error('Account groups unavailable.');
        const createdId = await onSaveMaster(
          'ledgers',
          {
            name: 'Salary Payable',
            underGroupId: liabilityGrp.id,
            underGroupName: liabilityGrp.name,
            openingBalancePaise: 0,
            openingBalanceType: 'Cr',
          },
          'Salary Payable'
        );
        salaryPayableLedger = {
          id: createdId,
          companyId: company.id,
          createdBy: '',
          name: 'Salary Payable',
          underGroupId: liabilityGrp.id,
          underGroupName: liabilityGrp.name,
          openingBalancePaise: 0,
          openingBalanceType: 'Cr',
        };
      }

      const usedVchNos = new Set(dataset.vouchers.map((v) => v.voucherNo));
      let spSeq = dataset.vouchers.length + 1;
      let spNo = `SP-${month.replace('-', '')}-${String(spSeq).padStart(3, '0')}`;
      while (usedVchNos.has(spNo)) {
        spSeq += 1;
        spNo = `SP-${month.replace('-', '')}-${String(spSeq).padStart(3, '0')}`;
      }
      const savedVch = await onSaveVoucher({
        voucherType: 'Payment',
        voucherNo: spNo,
        date: payDate || todayIso(),
        mode: 'accounting',
        narration: `Salary Payment for ${monthLabel(month)} (${recordsToPay.length} emp: ${recordsToPay
          .map((r) => r.employeeName)
          .join(', ')})`,
        entries: [
          {
            ledgerId: salaryPayableLedger.id,
            ledgerName: salaryPayableLedger.name,
            drCr: 'Dr',
            amountPaise: payAmt,
          },
          {
            ledgerId: effectivePayLedger.id,
            ledgerName: effectivePayLedger.name,
            drCr: 'Cr',
            amountPaise: payAmt,
          },
        ],
        totalDebitPaise: payAmt,
        totalCreditPaise: payAmt,
        isOptional: false,
      });

      for (let i = 0; i < recordsToPay.length; i++) {
        const rec = recordsToPay[i];
        await onSavePayroll(
          {
            ...rec,
            paidVoucherNo: savedVch.voucherNo,
            paidDate: payDate || todayIso(),
            paidBankLedgerName: effectivePayLedger.name,
          },
          { skipRefresh: i < recordsToPay.length - 1 }
        );
      }
      setPaySelectedIds({});
      setNotice({
        kind: 'ok',
        text: `Paid ${recordsToPay.length} salary record(s) (${fmt(payAmt)}) via Payment #${savedVch.voucherNo} from ${effectivePayLedger.name}.`,
      });
    } catch (err) {
      setNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to post salary payment.',
      });
    } finally {
      setBusy(false);
    }
  };

  const executeDeletePaymentOnly = async (rec: PayrollRecord) => {
    if (!rec.paidVoucherNo) return;
    setBusy(true);
    setNotice(null);
    try {
      const targetVoucherNo = rec.paidVoucherNo;
      const payVoucher = dataset.vouchers.find(
        (v) => v.voucherType === 'Payment' && v.voucherNo === targetVoucherNo
      );
      const affectedRecs = dataset.payrollRecords.filter(
        (r) => r.paidVoucherNo === targetVoucherNo
      );
      if (payVoucher && onDeleteVoucher) {
        await onDeleteVoucher(payVoucher, { skipRefresh: affectedRecs.length > 0 });
      }
      for (let i = 0; i < affectedRecs.length; i++) {
        const r = affectedRecs[i];
        await onSavePayroll(
          {
            ...r,
            paidVoucherNo: '',
            paidDate: '',
            paidBankLedgerName: '',
          },
          { skipRefresh: i < affectedRecs.length - 1 }
        );
      }
      setDeleteTarget(null);
      setNotice({
        kind: 'ok',
        text: `Deleted Payment #${targetVoucherNo}. ${affectedRecs.length} salary record(s) marked back as Due.`,
      });
    } catch (err) {
      setNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to delete payment.',
      });
    } finally {
      setBusy(false);
    }
  };

  const executeDeletePayrollRecord = async (rec: PayrollRecord) => {
    if (!onDeleteMaster) return;
    setBusy(true);
    setNotice(null);
    try {
      const remainingSamePay = rec.paidVoucherNo
        ? dataset.payrollRecords.filter(
            (r) => r.id !== rec.id && r.paidVoucherNo === rec.paidVoucherNo
          )
        : [];
      const accrualVoucher = dataset.vouchers.find(
        (v) => v.voucherType === 'Journal' && v.voucherNo === rec.voucherNo
      );
      const payVoucher = rec.paidVoucherNo
        ? dataset.vouchers.find(
            (v) => v.voucherType === 'Payment' && v.voucherNo === rec.paidVoucherNo
          )
        : undefined;

      await onDeleteMaster(
        'payrollRecords',
        rec.id,
        `${rec.employeeName} (${rec.month})`
      );
      if (accrualVoucher && onDeleteVoucher) {
        await onDeleteVoucher(accrualVoucher);
      }
      if (payVoucher) {
        if (remainingSamePay.length === 0) {
          if (onDeleteVoucher) await onDeleteVoucher(payVoucher);
        } else {
          const updatedAmt = Math.max(0, payVoucher.totalDebitPaise - rec.netPayPaise);
          if (updatedAmt > 0) {
            await onSaveVoucher({
              ...payVoucher,
              id: payVoucher.id,
              entries: payVoucher.entries.map((e) => ({ ...e, amountPaise: updatedAmt })),
              totalDebitPaise: updatedAmt,
              totalCreditPaise: updatedAmt,
              narration: `Salary Payment for ${monthLabel(month)} (${remainingSamePay.length} emp: ${remainingSamePay
                .map((r) => r.employeeName)
                .join(', ')})`,
            });
          } else if (onDeleteVoucher) {
            await onDeleteVoucher(payVoucher);
          }
        }
      }
      if (previewSlip?.id === rec.id) setPreviewSlip(null);
      setDeleteTarget(null);
      setNotice({
        kind: 'ok',
        text: `Deleted payslip for ${rec.employeeName} (${monthLabel(rec.month)}).`,
      });
    } catch (err) {
      setNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to delete payslip.',
      });
    } finally {
      setBusy(false);
    }
  };

  const executeDeleteAllMonth = async () => {
    if (!onDeleteMaster || postedForMonth.length === 0) return;
    setBusy(true);
    setNotice(null);
    try {
      const snapshotRecs = [...postedForMonth];
      const snapshotVouchers = [...dataset.vouchers];
      const deletedVoucherIds = new Set<string>();

      for (let i = 0; i < snapshotRecs.length; i++) {
        const rec = snapshotRecs[i];
        const isLastRec = i === snapshotRecs.length - 1;
        const accrual = snapshotVouchers.find(
          (v) =>
            v.voucherType === 'Journal' &&
            v.voucherNo === rec.voucherNo &&
            !deletedVoucherIds.has(v.id)
        );
        const payVch = rec.paidVoucherNo
          ? snapshotVouchers.find(
              (v) =>
                v.voucherType === 'Payment' &&
                v.voucherNo === rec.paidVoucherNo &&
                !deletedVoucherIds.has(v.id)
            )
          : undefined;
        const hasAccrual = Boolean(accrual && onDeleteVoucher);
        const hasPay = Boolean(payVch && onDeleteVoucher);

        await onDeleteMaster(
          'payrollRecords',
          rec.id,
          `${rec.employeeName} (${rec.month})`,
          { skipRefresh: !isLastRec || hasAccrual || hasPay }
        );
        if (accrual && onDeleteVoucher) {
          deletedVoucherIds.add(accrual.id);
          await onDeleteVoucher(accrual, { skipRefresh: !isLastRec || hasPay });
        }
        if (payVch && onDeleteVoucher) {
          deletedVoucherIds.add(payVch.id);
          await onDeleteVoucher(payVch, { skipRefresh: !isLastRec });
        }
      }
      setPreviewSlip(null);
      setDeleteTarget(null);
      setPaySelectedIds({});
      setNotice({
        kind: 'ok',
        text: `Deleted all ${snapshotRecs.length} payslip(s) & linked payments for ${monthLabel(month)}.`,
      });
    } catch (err) {
      setNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to clear month payroll.',
      });
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!isActive) return;
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (deleteTarget) {
          e.preventDefault();
          e.stopPropagation();
          setDeleteTarget(null);
        } else if (empModalOpen) {
          e.preventDefault();
          e.stopPropagation();
          setEmpModalOpen(false);
        } else if (previewSlip) {
          e.preventDefault();
          e.stopPropagation();
          setPreviewSlip(null);
        } else {
          e.preventDefault();
          e.stopPropagation();
          onBack();
        }
      }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [deleteTarget, empModalOpen, previewSlip, isActive, onBack]);

  const empById = useMemo(
    () => new Map(dataset.employees.map((e) => [e.id, e])),
    [dataset.employees]
  );
  const slipEmp = previewSlip ? empById.get(previewSlip.employeeId) : undefined;
  const slipDa = previewSlip?.daPaise || 0;
  const slipErEps =
    previewSlip && previewSlip.pfPaise > 0
      ? Math.round((Math.min(1500000, previewSlip.basicPaise + slipDa) * 8.33) / 100)
      : 0;
  const slipErEpf =
    previewSlip && previewSlip.pfPaise > 0 ? Math.max(0, previewSlip.pfPaise - slipErEps) : 0;
  const slipErEsi =
    previewSlip && previewSlip.esiPaise > 0 ? Math.round((previewSlip.grossPaise * 3.25) / 100) : 0;

  return (
    <div className="h-full w-full flex flex-col bg-[var(--sa-bg)] text-[var(--sa-text)] overflow-hidden">
      {/* Clean Top Header */}
      <header className="px-4 py-2.5 bg-[var(--sa-surface)] border-b border-[var(--sa-border-strong)] flex items-center justify-between gap-4 shrink-0 no-print">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="sa-btn px-2.5 py-1.5 whitespace-nowrap shrink-0"
            title="Back (Esc)"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
          </button>
          <div className="min-w-0">
            <h1 className="font-display text-[16px] font-bold text-[var(--sa-navy)] dark:text-[var(--sa-accent-text)] truncate">
              Payroll &amp; Salary Management
            </h1>
            <div className="text-[11.5px] text-[var(--sa-muted)] flex items-center gap-1.5 truncate">
              <span>{company.name}</span>
              <span aria-hidden="true">·</span>
              <span>{dataset.employees.length} employees</span>
              <span aria-hidden="true">·</span>
              <span>{monthLabel(month)}</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('statutory_utilities')}
              className="sa-btn py-1.5 px-3 text-[12px] whitespace-nowrap shrink-0"
            >
              <FileText className="w-3.5 h-3.5" />
              PF ECR / ESI / Form 16
            </button>
          )}
          <button
            type="button"
            onClick={openAddEmployee}
            className="sa-btn-primary py-1.5 px-3.5 text-[12.5px] whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Employee
          </button>
        </div>
      </header>

      {/* Navigation Tabs & Month Selector */}
      <div className="px-4 py-2 bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border)] flex flex-wrap items-center justify-between gap-3 shrink-0 no-print">
        <div className="inline-flex items-center gap-1 p-1 bg-[var(--sa-bg)] border border-[var(--sa-border)] rounded-[4px]">
          <button
            type="button"
            onClick={() => setTab('run')}
            className={`px-3 py-1.5 rounded-[3px] text-[12px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              tab === 'run'
                ? 'bg-[var(--sa-navy)] text-white'
                : 'text-[var(--sa-muted)] hover:text-[var(--sa-text)]'
            }`}
          >
            <Calendar className="w-3.5 h-3.5" />
            1. Run Monthly Payroll
          </button>
          <button
            type="button"
            onClick={() => setTab('employees')}
            className={`px-3 py-1.5 rounded-[3px] text-[12px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              tab === 'employees'
                ? 'bg-[var(--sa-navy)] text-white'
                : 'text-[var(--sa-muted)] hover:text-[var(--sa-text)]'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            2. Employees ({dataset.employees.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('payslips')}
            className={`px-3 py-1.5 rounded-[3px] text-[12px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              tab === 'payslips'
                ? 'bg-[var(--sa-navy)] text-white'
                : 'text-[var(--sa-muted)] hover:text-[var(--sa-text)]'
            }`}
          >
            <Wallet className="w-3.5 h-3.5" />
            3. Payslips &amp; Payments ({postedForMonth.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 text-[12px]">
          <label className="flex items-center gap-1.5 font-semibold text-[var(--sa-muted)]">
            <span>Salary Month:</span>
            <input
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              className="sa-input py-1 font-mono text-[12px] text-[var(--sa-text)]"
            />
          </label>
          <span className="text-[11.5px] font-mono text-[var(--sa-muted)]">
            {calDays} days
          </span>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {notice && (
          <div
            className={`px-3.5 py-2.5 rounded-[3px] border text-[12.5px] flex items-center justify-between gap-3 ${
              notice.kind === 'ok'
                ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-300 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                : 'bg-red-50 dark:bg-red-950/30 border-red-300 dark:border-red-800 text-red-900 dark:text-red-200'
            }`}
          >
            <span>{notice.text}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="p-0.5 opacity-70 hover:opacity-100 cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Single-Elevation 4-Metric Summary Strip */}
        <section className="sa-card grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-[var(--sa-border)]">
          <div className="px-4 py-3">
            <div className="text-[11.5px] text-[var(--sa-muted)]">Employees &amp; Status</div>
            <div className="text-[19px] font-mono tabular-nums font-bold mt-0.5">
              {dataset.employees.length}
            </div>
            <div className="text-[11px] text-[var(--sa-muted)] mt-0.5">
              {postedForMonth.length} processed · {unpaidPostedForMonth.length} unpaid
            </div>
          </div>
          <div className="px-4 py-3">
            <div className="text-[11.5px] text-[var(--sa-muted)]">Estimated Gross ({monthLabel(month)})</div>
            <div className="text-[19px] font-mono tabular-nums font-bold mt-0.5">
              {fmt(totalsSummary.gross)}
            </div>
            <div className="text-[11px] text-[var(--sa-muted)] mt-0.5">
              Basic + DA + HRA + Allowances + Bonus + OT
            </div>
          </div>
          <div className="px-4 py-3">
            <div className="text-[11.5px] text-[var(--sa-muted)]">Total Deductions</div>
            <div className="text-[19px] font-mono tabular-nums font-bold text-red-700 dark:text-red-300 mt-0.5">
              {fmt(totalsSummary.ded)}
            </div>
            <div className="text-[11px] text-[var(--sa-muted)] mt-0.5">
              PF + ESI + PT + TDS + Advances
            </div>
          </div>
          <div className="px-4 py-3">
            <div className="text-[11.5px] text-[var(--sa-muted)]">Net Salary Payable</div>
            <div className="text-[19px] font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-300 mt-0.5">
              {fmt(totalsSummary.net)}
            </div>
            <div className="text-[11px] text-[var(--sa-muted)] mt-0.5">
              In-hand transfer amount
            </div>
          </div>
        </section>

        {/* TAB 1: RUN MONTHLY PAYROLL */}
        {tab === 'run' && (
          <section className="sa-card overflow-hidden">
            <div className="px-4 py-3 bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border)] flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--sa-muted)]" />
                  <input
                    className="sa-input pl-8 py-1 text-[12px] w-56"
                    placeholder="Search employee or dept..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </div>
                {departments.length > 1 && (
                  <select
                    className="sa-input py-1 text-[12px]"
                    value={deptFilter}
                    onChange={(e) => setDeptFilter(e.target.value)}
                  >
                    <option value="ALL">All Departments</option>
                    {departments.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                )}
                <label className="inline-flex items-center gap-1.5 text-[12px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pfCap15k}
                    onChange={(e) => setPfCap15k(e.target.checked)}
                  />
                  <span>PF ₹15,000 Cap</span>
                </label>
                <label className="inline-flex items-center gap-1.5 text-[12px]">
                  <span className="text-[var(--sa-muted)]">OT Rate:</span>
                  <select
                    className="sa-input py-1 text-[12px]"
                    value={otMultiplier}
                    onChange={(e) => setOtMultiplier(Number(e.target.value))}
                  >
                    <option value={1}>1.0x Basic</option>
                    <option value={1.5}>1.5x Basic</option>
                    <option value={2}>2.0x Basic</option>
                    <option value={0}>Custom {sym}/hr</option>
                  </select>
                  {otMultiplier === 0 && (
                    <input
                      type="number"
                      min={0}
                      className="sa-input py-1 w-20 font-mono text-right text-[12px]"
                      placeholder={`${sym}/hr`}
                      value={otFixedRsPerHr}
                      onChange={(e) => setOtFixedRsPerHr(e.target.value)}
                    />
                  )}
                </label>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={dataset.employees.length === 0}
                  onClick={markAllPresent}
                  className="sa-btn py-1.5 px-3 text-[12px] whitespace-nowrap shrink-0"
                >
                  <Check className="w-3.5 h-3.5" />
                  Mark All Present ({calDays}d)
                </button>
                <button
                  type="button"
                  disabled={busy || checkedRunRows.length === 0}
                  onClick={() => void handleGeneratePayroll()}
                  className="sa-btn-primary py-1.5 px-4 text-[12.5px] whitespace-nowrap shrink-0"
                >
                  <Banknote className="w-3.5 h-3.5" />
                  {busy ? 'Generating...' : `Generate Payroll (${checkedRunRows.length})`}
                </button>
              </div>
            </div>

            {dataset.employees.length === 0 ? (
              <div className="p-12 text-center space-y-3">
                <div className="text-[15px] font-bold text-[var(--sa-text)]">
                  No employees added yet
                </div>
                <p className="text-[13px] text-[var(--sa-muted)] max-w-md mx-auto">
                  Add your staff with their monthly Basic, DA, HRA, Allowances, PF, and ESI in one simple form, then run monthly payroll in a single click.
                </p>
                <button
                  type="button"
                  onClick={openAddEmployee}
                  className="sa-btn-primary py-2 px-4 text-[13px]"
                >
                  <Plus className="w-4 h-4" />
                  Add First Employee
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[12px] border-collapse">
                  <thead className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border)] text-[11px] font-semibold text-[var(--sa-muted)]">
                    <tr>
                      <th className="px-3 py-2.5 text-center w-9">
                        <input
                          type="checkbox"
                          checked={
                            runRows.length > 0 && checkedRunRows.length === runRows.length
                          }
                          onChange={(e) => {
                            const next: Record<string, boolean> = {};
                            for (const r of runRows) next[r.emp.id] = e.target.checked;
                            setSelectedRunIds(next);
                          }}
                        />
                      </th>
                      <th className="px-3 py-2.5 text-left">Employee</th>
                      <th className="px-2 py-2.5 text-center">Paid Days / {calDays}</th>
                      <th className="px-2 py-2.5 text-right">OT Hrs</th>
                      <th className="px-2 py-2.5 text-right">Bonus ({sym})</th>
                      <th className="px-2 py-2.5 text-right">Advance Ded ({sym})</th>
                      <th className="px-2 py-2.5 text-right">Gross ({sym})</th>
                      <th className="px-2 py-2.5 text-right">PF / ESI / Tax ({sym})</th>
                      <th className="px-3 py-2.5 text-right">Net Pay ({sym})</th>
                      <th className="px-3 py-2.5 text-center">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--sa-border)]">
                    {runRows.map(({ emp, att, calc, alreadyPosted }) => {
                      const checked = isRunChecked(emp.id, alreadyPosted);
                      return (
                        <tr
                          key={emp.id}
                          className="hover:bg-[var(--sa-surface-alt)]/50 transition-colors"
                        >
                          <td className="px-3 py-2 text-center">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) =>
                                setSelectedRunIds((prev) => ({
                                  ...prev,
                                  [emp.id]: e.target.checked,
                                }))
                              }
                            />
                          </td>
                          <td className="px-3 py-2">
                            <div className="flex items-center justify-between gap-2">
                              <div>
                                <div className="font-semibold text-[12.5px]">{emp.name}</div>
                                <div className="text-[11px] text-[var(--sa-muted)]">
                                  {emp.groupName || 'Staff'} · {emp.code}
                                  {emp.designation ? ` · ${emp.designation}` : ''}
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => openEditEmployee(emp)}
                                className="text-[11px] text-[var(--sa-navy)] dark:text-[var(--sa-accent-text)] hover:underline shrink-0 cursor-pointer"
                                title="Edit Salary Structure"
                              >
                                Edit Salary
                              </button>
                            </div>
                          </td>
                          <td className="px-2 py-2 text-center">
                            <div className="inline-flex items-center gap-1">
                              <input
                                type="number"
                                min={0}
                                max={calDays}
                                step={0.5}
                                value={att.presentDays}
                                onChange={(e) =>
                                  updateAtt(emp.id, {
                                    presentDays: Math.min(
                                      calDays,
                                      Math.max(0, Number(e.target.value) || 0)
                                    ),
                                  })
                                }
                                className="sa-input w-14 text-right font-mono tabular-nums py-1"
                              />
                              {calc.lwpDays > 0 && (
                                <span className="text-[10.5px] text-amber-700 dark:text-amber-300 font-mono">
                                  -{calc.lwpDays}d
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-2 py-2 text-right">
                            <input
                              type="number"
                              min={0}
                              step={0.5}
                              value={att.overtimeHours || 0}
                              onChange={(e) =>
                                updateAtt(emp.id, {
                                  overtimeHours: Math.max(0, Number(e.target.value) || 0),
                                })
                              }
                              className="sa-input w-16 text-right font-mono tabular-nums py-1"
                            />
                          </td>
                          <td className="px-2 py-2 text-right">
                            <input
                              type="number"
                              min={0}
                              value={(att.bonusPaise || 0) / 100}
                              onChange={(e) =>
                                updateAtt(emp.id, { bonusPaise: toMinor(e.target.value) })
                              }
                              className="sa-input w-20 text-right font-mono tabular-nums py-1"
                            />
                          </td>
                          <td className="px-2 py-2 text-right">
                            <input
                              type="number"
                              min={0}
                              value={(att.advanceDedPaise || 0) / 100}
                              onChange={(e) =>
                                updateAtt(emp.id, { advanceDedPaise: toMinor(e.target.value) })
                              }
                              className="sa-input w-20 text-right font-mono tabular-nums py-1"
                            />
                          </td>
                          <td className="px-2 py-2 text-right font-mono tabular-nums font-semibold">
                            <div>{fmt(calc.gross)}</div>
                            <div className="text-[10px] text-[var(--sa-muted)] font-normal">
                              B:{fmt(calc.basic)} · H:{fmt(calc.hra)}
                            </div>
                          </td>
                          <td className="px-2 py-2 text-right font-mono tabular-nums text-red-700 dark:text-red-300">
                            <div>{fmt(calc.totalDed)}</div>
                            <div className="text-[10px] text-[var(--sa-muted)] font-normal">
                              PF {fmt(calc.pfEe)} · ESI {fmt(calc.esiEe)}
                            </div>
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums font-bold text-[13px] text-emerald-700 dark:text-emerald-300">
                            {fmt(calc.netPay)}
                          </td>
                          <td className="px-3 py-2 text-center text-[11px] font-semibold">
                            {alreadyPosted ? (
                              <span className="text-emerald-700 dark:text-emerald-300">Generated</span>
                            ) : (
                              <span className="text-[var(--sa-muted)]">Pending</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot className="bg-[var(--sa-surface-alt)] border-t border-[var(--sa-border-strong)] font-mono tabular-nums font-bold">
                    <tr>
                      <td colSpan={6} className="px-3 py-2.5 text-right font-sans">
                        Selected ({checkedRunRows.length}) Total:
                      </td>
                      <td className="px-2 py-2.5 text-right">
                        {fmt(checkedRunRows.reduce((s, r) => s + r.calc.gross, 0))}
                      </td>
                      <td className="px-2 py-2.5 text-right text-red-700 dark:text-red-300">
                        {fmt(checkedRunRows.reduce((s, r) => s + r.calc.totalDed, 0))}
                      </td>
                      <td className="px-3 py-2.5 text-right text-emerald-700 dark:text-emerald-300">
                        {fmt(checkedRunRows.reduce((s, r) => s + r.calc.netPay, 0))}
                      </td>
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </section>
        )}

        {/* TAB 2: EMPLOYEES DIRECTORY */}
        {tab === 'employees' && (
          <section className="sa-card overflow-hidden">
            <div className="px-4 py-3 bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border)] flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--sa-muted)]" />
                  <input
                    className="sa-input pl-8 py-1 text-[12px] w-60"
                    placeholder="Search name, code, dept..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </div>
                {departments.length > 1 && (
                  <select
                    className="sa-input py-1 text-[12px]"
                    value={deptFilter}
                    onChange={(e) => setDeptFilter(e.target.value)}
                  >
                    <option value="ALL">All Departments</option>
                    {departments.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <button
                type="button"
                onClick={openAddEmployee}
                className="sa-btn-primary py-1.5 px-3.5 text-[12px] whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Employee
              </button>
            </div>

            {filteredEmployees.length === 0 ? (
              <div className="p-12 text-center space-y-3">
                <div className="text-[15px] font-bold">No employees found</div>
                <p className="text-[13px] text-[var(--sa-muted)]">
                  Click Add Employee to set up Basic Salary, DA, HRA, Allowances, PF, ESI, and Bank Account details.
                </p>
                <button
                  type="button"
                  onClick={openAddEmployee}
                  className="sa-btn-primary py-2 px-4 text-[13px]"
                >
                  <Plus className="w-4 h-4" />
                  Add Employee
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[12px] border-collapse">
                  <thead className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border)] text-[11px] font-semibold text-[var(--sa-muted)]">
                    <tr>
                      <th className="px-3 py-2.5 text-left">Employee</th>
                      <th className="px-2 py-2.5 text-left">Bank / PAN / UAN</th>
                      <th className="px-2 py-2.5 text-right">Basic</th>
                      <th className="px-2 py-2.5 text-right">DA</th>
                      <th className="px-2 py-2.5 text-right">HRA</th>
                      <th className="px-2 py-2.5 text-right">Allowances</th>
                      <th className="px-2 py-2.5 text-right">PF / ESI / PT / TDS</th>
                      <th className="px-2 py-2.5 text-right">Monthly Gross</th>
                      <th className="px-3 py-2.5 text-right">Net In-Hand</th>
                      <th className="px-3 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--sa-border)]">
                    {filteredEmployees.map((emp) => {
                      const fullAtt: AttendanceRow = {
                        presentDays: calDays,
                        paidLeaveDays: 0,
                        lwpDays: 0,
                        overtimeHours: 0,
                        bonusPaise: 0,
                        advanceDedPaise: 0,
                      };
                      const c = computeMonthlySalary(emp, fullAtt, calDays, pfCap15k, otMultiplier);
                      return (
                        <tr key={emp.id} className="hover:bg-[var(--sa-surface-alt)]/50">
                          <td className="px-3 py-2.5">
                            <div className="font-semibold text-[12.5px]">{emp.name}</div>
                            <div className="text-[11px] text-[var(--sa-muted)]">
                              {emp.code} · {emp.groupName || 'Staff'}
                              {emp.designation ? ` · ${emp.designation}` : ''}
                            </div>
                          </td>
                          <td className="px-2 py-2.5 text-[11px] font-mono text-[var(--sa-muted)]">
                            <div>{emp.bankAccountNo || 'No Bank A/C'}</div>
                            <div>
                              PAN: {emp.pan || '—'} · UAN: {emp.uan || '—'}
                            </div>
                          </td>
                          <td className="px-2 py-2.5 text-right font-mono tabular-nums">
                            {fmt(emp.basicSalaryPaise || 0)}
                          </td>
                          <td className="px-2 py-2.5 text-right font-mono tabular-nums">
                            {fmt(emp.daPaise || 0)}
                          </td>
                          <td className="px-2 py-2.5 text-right font-mono tabular-nums">
                            {fmt(emp.hraPaise || 0)}
                          </td>
                          <td className="px-2 py-2.5 text-right font-mono tabular-nums">
                            {fmt(emp.allowancesPaise || 0)}
                          </td>
                          <td className="px-2 py-2.5 text-right font-mono tabular-nums text-[11px] text-[var(--sa-muted)]">
                            PF {emp.pfRate ?? 12}% · ESI {emp.esiRate ?? 0}%
                            <div>
                              PT {fmt(emp.ptPaise || 0)} · TDS {fmt(emp.tdsPaise || 0)}
                            </div>
                          </td>
                          <td className="px-2 py-2.5 text-right font-mono tabular-nums font-semibold">
                            {fmt(c.gross)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-300">
                            {fmt(c.netPay)}
                          </td>
                          <td className="px-3 py-2.5 text-right">
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => openEditEmployee(emp)}
                                className="sa-btn py-1 px-2 text-[11px]"
                              >
                                <Edit3 className="w-3 h-3" />
                                Edit
                              </button>
                              {onDeleteMaster && (
                                <button
                                  type="button"
                                  onClick={() => void onDeleteMaster('employees', emp.id, emp.name)}
                                  className="text-red-600 hover:opacity-80 p-1 cursor-pointer"
                                  title="Delete Employee"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {/* TAB 3: PAYSLIPS & SALARY PAYMENTS */}
        {tab === 'payslips' && (
          <section className="sa-card overflow-hidden">
            <div className="px-4 py-3 bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border)] flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <Landmark className="w-4 h-4 text-[var(--sa-navy)] dark:text-[var(--sa-accent-text)]" />
                <select
                  value={effectivePayLedger?.id || ''}
                  onChange={(e) => setPayLedgerId(e.target.value)}
                  className="sa-input py-1 text-[12px]"
                >
                  {bankCashLedgers.length === 0 && <option value="">No Bank / Cash Ledger</option>}
                  {bankCashLedgers.map((l) => (
                    <option key={l.id} value={l.id}>
                      Pay From: {l.name}
                    </option>
                  ))}
                </select>
                <input
                  type="date"
                  value={payDate}
                  onChange={(e) => setPayDate(e.target.value)}
                  className="sa-input py-1 font-mono text-[12px]"
                />
                <button
                  type="button"
                  disabled={busy || checkedToPay.length === 0}
                  onClick={() => void handlePaySalaries(checkedToPay)}
                  className="sa-btn-primary py-1.5 px-3.5 text-[12px] whitespace-nowrap shrink-0"
                >
                  <Banknote className="w-3.5 h-3.5" />
                  Pay {checkedToPay.length} Salar{checkedToPay.length === 1 ? 'y' : 'ies'} ({fmt(totalPayAmount)})
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={postedForMonth.length === 0}
                  onClick={() =>
                    downloadPaySheetPdf({
                      company,
                      month,
                      monthText: monthLabel(month),
                      records: postedForMonth,
                      empById,
                    })
                  }
                  className="sa-btn py-1.5 px-2.5 text-[12px] whitespace-nowrap shrink-0"
                >
                  <FileText className="w-3.5 h-3.5" />
                  Pay Sheet (.pdf)
                </button>
                <button
                  type="button"
                  disabled={postedForMonth.length === 0}
                  onClick={() =>
                    exportRowsToExcel(
                      postedForMonth.map((r) => ({
                        RefNo: r.voucherNo,
                        Month: r.month,
                        Employee: r.employeeName,
                        PaidDays: `${r.daysPresent}/${r.totalDays}`,
                        Basic: r.basicPaise / 100,
                        DA: (r.daPaise || 0) / 100,
                        HRA: r.hraPaise / 100,
                        Allowances: r.allowancesPaise / 100,
                        Bonus: (r.bonusPaise || 0) / 100,
                        Overtime: r.overtimePaise / 100,
                        Gross: r.grossPaise / 100,
                        PF: r.pfPaise / 100,
                        ESI: r.esiPaise / 100,
                        PT: r.ptPaise / 100,
                        TDS: r.tdsPaise / 100,
                        AdvanceOther: r.otherDeductionPaise / 100,
                        NetPay: r.netPayPaise / 100,
                        Status: r.paidVoucherNo ? `Paid (${r.paidVoucherNo})` : 'Due',
                      })),
                      'PaySheet',
                      `${company.name}_PaySheet_${month}`
                    )
                  }
                  className="sa-btn py-1.5 px-2.5 text-[12px] whitespace-nowrap shrink-0"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  Pay Sheet (.xlsx)
                </button>
                <button
                  type="button"
                  disabled={postedForMonth.length === 0}
                  onClick={() =>
                    downloadBankNeftPdf({
                      company,
                      month,
                      monthText: monthLabel(month),
                      payDate: payDate || todayIso(),
                      bankLedgerName: effectivePayLedger?.name,
                      records: postedForMonth,
                      empById,
                    })
                  }
                  className="sa-btn py-1.5 px-2.5 text-[12px] whitespace-nowrap shrink-0"
                >
                  <FileText className="w-3.5 h-3.5" />
                  Bank NEFT (.pdf)
                </button>
                <button
                  type="button"
                  disabled={postedForMonth.length === 0}
                  onClick={() =>
                    exportRowsToCSV(
                      postedForMonth.map((r) => ({
                        Beneficiary: r.employeeName,
                        BankAccount: empById.get(r.employeeId)?.bankAccountNo || 'MISSING',
                        IFSC: empById.get(r.employeeId)?.ifscCode || '',
                        Amount: (r.netPayPaise / 100).toFixed(2),
                        Reference: r.voucherNo,
                      })),
                      `${company.name}_Bank_NEFT_${month}`
                    )
                  }
                  className="sa-btn py-1.5 px-2.5 text-[12px] whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  Bank NEFT (.csv)
                </button>
                {onDeleteMaster && (
                  <button
                    type="button"
                    disabled={busy || postedForMonth.length === 0}
                    onClick={() => setDeleteTarget({ mode: 'all_month' })}
                    className="sa-btn py-1.5 px-2.5 text-[12px] text-red-700 dark:text-red-300 border-red-300 dark:border-red-800 whitespace-nowrap shrink-0"
                    title={`Delete all payslips & payments for ${monthLabel(month)}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete All ({postedForMonth.length})
                  </button>
                )}
              </div>
            </div>

            {postedForMonth.length === 0 ? (
              <div className="p-12 text-center space-y-3">
                <div className="text-[15px] font-bold">
                  No payroll generated for {monthLabel(month)} yet
                </div>
                <p className="text-[13px] text-[var(--sa-muted)]">
                  Go to Run Monthly Payroll to review attendance and generate salaries for {monthLabel(month)}.
                </p>
                <button
                  type="button"
                  onClick={() => setTab('run')}
                  className="sa-btn-primary py-2 px-4 text-[13px]"
                >
                  Go to Run Monthly Payroll
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[12px] border-collapse">
                  <thead className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border)] text-[11px] font-semibold text-[var(--sa-muted)]">
                    <tr>
                      <th className="px-3 py-2.5 text-center w-9">Pay</th>
                      <th className="px-3 py-2.5 text-left">Employee &amp; Ref</th>
                      <th className="px-2 py-2.5 text-center">Days</th>
                      <th className="px-2 py-2.5 text-right">Basic</th>
                      <th className="px-2 py-2.5 text-right">DA + HRA</th>
                      <th className="px-2 py-2.5 text-right">Allow + Bonus + OT</th>
                      <th className="px-2 py-2.5 text-right">Gross</th>
                      <th className="px-2 py-2.5 text-right">Deductions</th>
                      <th className="px-2 py-2.5 text-right">Net Pay</th>
                      <th className="px-2 py-2.5 text-center">Payment Status</th>
                      <th className="px-3 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--sa-border)]">
                    {postedForMonth.map((r) => {
                      const totalDed =
                        r.pfPaise + r.esiPaise + r.ptPaise + r.tdsPaise + r.otherDeductionPaise;
                      const isPaid = Boolean(r.paidVoucherNo);
                      return (
                        <tr key={r.id} className="hover:bg-[var(--sa-surface-alt)]/50">
                          <td className="px-3 py-2 text-center">
                            <input
                              type="checkbox"
                              disabled={isPaid}
                              checked={isPayChecked(r)}
                              onChange={(e) =>
                                setPaySelectedIds((prev) => ({
                                  ...prev,
                                  [r.id]: e.target.checked,
                                }))
                              }
                            />
                          </td>
                          <td className="px-3 py-2">
                            <div className="font-semibold">{r.employeeName}</div>
                            <div className="text-[11px] font-mono text-[var(--sa-muted)]">
                              {r.voucherNo} · {formatDateDisplay(r.date, company.dateFormat)}
                            </div>
                          </td>
                          <td className="px-2 py-2 text-center font-mono tabular-nums">
                            {r.daysPresent}/{r.totalDays}
                          </td>
                          <td className="px-2 py-2 text-right font-mono tabular-nums">
                            {fmt(r.basicPaise)}
                          </td>
                          <td className="px-2 py-2 text-right font-mono tabular-nums">
                            {fmt((r.daPaise || 0) + r.hraPaise)}
                          </td>
                          <td className="px-2 py-2 text-right font-mono tabular-nums">
                            {fmt(r.allowancesPaise + (r.bonusPaise || 0) + r.overtimePaise)}
                          </td>
                          <td className="px-2 py-2 text-right font-mono tabular-nums font-semibold">
                            {fmt(r.grossPaise)}
                          </td>
                          <td className="px-2 py-2 text-right font-mono tabular-nums text-red-700 dark:text-red-300">
                            {fmt(totalDed)}
                          </td>
                          <td className="px-2 py-2 text-right font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-300">
                            {fmt(r.netPayPaise)}
                          </td>
                          <td className="px-2 py-2 text-center text-[11px]">
                            {isPaid ? (
                              <span className="text-emerald-700 dark:text-emerald-300 font-semibold">
                                Paid · {r.paidVoucherNo}
                              </span>
                            ) : (
                              <span className="text-amber-700 dark:text-amber-300 font-semibold">
                                Due
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setPreviewSlip(r)}
                                className="sa-btn py-1 px-2.5 text-[11px] whitespace-nowrap shrink-0"
                              >
                                <Printer className="w-3 h-3" />
                                Payslip
                              </button>
                              {!isPaid && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handlePaySalaries([r])}
                                  className="sa-btn-primary py-1 px-2.5 text-[11px] whitespace-nowrap shrink-0"
                                >
                                  Pay Now
                                </button>
                              )}
                              {onDeleteMaster && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => setDeleteTarget({ mode: 'single', rec: r })}
                                  className="text-red-600 dark:text-red-400 hover:opacity-80 p-1 cursor-pointer"
                                  title={
                                    isPaid
                                      ? 'Delete Payslip or Payment'
                                      : 'Delete Payslip'
                                  }
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}
      </div>

      {/* ADD / EDIT EMPLOYEE MODAL */}
      {empModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-[var(--sa-surface)] border border-[var(--sa-border-strong)] rounded-[4px] shadow-2xl w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden">
            <div className="px-4 py-3 bg-[var(--sa-navy)] text-white flex items-center justify-between shrink-0">
              <div className="font-semibold text-[14px]">
                {empEditId ? `Edit Employee — ${empName}` : 'Add New Employee & Salary'}
              </div>
              <button
                type="button"
                onClick={() => setEmpModalOpen(false)}
                className="p-1 hover:bg-white/15 rounded-[2px] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {/* Basic Profile */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-[12px]">
                <div>
                  <label className="block font-semibold text-[var(--sa-muted)] mb-1">
                    Full Name *
                  </label>
                  <input
                    autoFocus
                    className="sa-input w-full font-semibold"
                    placeholder="e.g. Rahul Sharma"
                    value={empName}
                    onChange={(e) => setEmpName(e.target.value)}
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[var(--sa-muted)] mb-1">
                    Employee Code
                  </label>
                  <input
                    className="sa-input w-full font-mono"
                    placeholder="EMP001"
                    value={empCode}
                    onChange={(e) => setEmpCode(e.target.value)}
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[var(--sa-muted)] mb-1">
                    Department
                  </label>
                  <input
                    className="sa-input w-full"
                    placeholder="e.g. Sales, Accounts, Factory"
                    value={empDept}
                    onChange={(e) => setEmpDept(e.target.value)}
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[var(--sa-muted)] mb-1">
                    Designation
                  </label>
                  <input
                    className="sa-input w-full"
                    placeholder="e.g. Accountant / Executive"
                    value={empDesig}
                    onChange={(e) => setEmpDesig(e.target.value)}
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[var(--sa-muted)] mb-1">
                    Joining Date
                  </label>
                  <input
                    type="date"
                    className="sa-input w-full font-mono"
                    value={empDoj}
                    onChange={(e) => setEmpDoj(e.target.value)}
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[var(--sa-muted)] mb-1">
                    PAN No.
                  </label>
                  <input
                    className="sa-input w-full font-mono uppercase"
                    placeholder="ABCDE1234F"
                    value={empPan}
                    onChange={(e) => setEmpPan(e.target.value)}
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[var(--sa-muted)] mb-1">
                    Bank Account No.
                  </label>
                  <input
                    className="sa-input w-full font-mono"
                    placeholder="Account Number"
                    value={empBank}
                    onChange={(e) => setEmpBank(e.target.value)}
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[var(--sa-muted)] mb-1">
                    IFSC Code
                  </label>
                  <input
                    className="sa-input w-full font-mono uppercase"
                    placeholder="HDFC0001234"
                    value={empIfsc}
                    onChange={(e) => setEmpIfsc(e.target.value)}
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[var(--sa-muted)] mb-1">
                    PF UAN / ESI No.
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <input
                      className="sa-input font-mono text-[11.5px]"
                      placeholder="UAN"
                      value={empUan}
                      onChange={(e) => setEmpUan(e.target.value)}
                    />
                    <input
                      className="sa-input font-mono text-[11.5px]"
                      placeholder="ESI IP"
                      value={empEsiNo}
                      onChange={(e) => setEmpEsiNo(e.target.value)}
                    />
                  </div>
                </div>
              </div>

              {/* Monthly Salary Package */}
              <div className="border-t border-[var(--sa-border)] pt-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-bold text-[13px] text-[var(--sa-navy)] dark:text-[var(--sa-accent-text)]">
                    Monthly Salary Setup
                  </div>
                  <div className="flex items-center gap-1.5 text-[12px]">
                    <input
                      type="number"
                      min={0}
                      placeholder="Quick Gross e.g. 30000"
                      className="sa-input py-1 w-44 font-mono text-right"
                      value={ctcTarget}
                      onChange={(e) => setCtcTarget(e.target.value)}
                    />
                    <button
                      type="button"
                      onClick={() => applyGrossSplit(Number(ctcTarget) || 0)}
                      className="sa-btn py-1 px-2.5 text-[11.5px] whitespace-nowrap shrink-0"
                    >
                      Auto-Split Salary
                    </button>
                  </div>
                </div>

                {(() => {
                  const bNum = Number(basicRs) || 0;
                  const daNum = Number(daRs) || 0;
                  const hraNum = Number(hraRs) || 0;
                  const allowNum = Number(allowRs) || 0;
                  const grossEst = modalPreview.gross / 100 || bNum + daNum + hraNum + allowNum;
                  const pfBaseEst = pfCap15k ? Math.min(15000, bNum + daNum) : bNum + daNum;
                  const calcPct = (val: number, base: number) =>
                    base > 0 ? String(Number(((val / base) * 100).toFixed(2))) : '0';
                  const calcVal = (pct: number, base: number, roundInt = false) => {
                    const raw = (base * pct) / 100;
                    return String(roundInt ? Math.round(raw) : Number(raw.toFixed(2)));
                  };
                  return (
                    <div className="border border-[var(--sa-border)] rounded-[3px] overflow-x-auto bg-[var(--sa-surface)]">
                      <table className="w-full border-collapse text-[12px]">
                        <thead>
                          <tr className="bg-[var(--sa-surface-alt)] border-b border-[var(--sa-border-strong)] text-[var(--sa-muted)]">
                            <th className="px-2.5 py-1.5 text-left font-bold">Pay Head</th>
                            <th className="px-2 py-1.5 text-left font-bold">Basis / Quick</th>
                            <th className="px-2 py-1.5 text-right font-bold w-28">% (Manual)</th>
                            <th className="px-2.5 py-1.5 text-right font-bold w-36">Value ({sym}/mo)</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--sa-border)]/70">
                          {/* Basic Salary */}
                          <tr>
                            <td className="px-2.5 py-1.5 font-semibold text-[var(--sa-text)]">Basic Salary</td>
                            <td className="px-2 py-1.5 text-[11px] text-[var(--sa-muted)]">Base Pay</td>
                            <td className="px-2 py-1.5 text-right font-mono text-[var(--sa-muted)]">
                              {grossEst > 0 ? `${calcPct(bNum, grossEst)}%` : '—'}
                            </td>
                            <td className="px-2.5 py-1.5">
                              <input
                                type="number"
                                min={0}
                                step="any"
                                className="sa-input py-1 w-full font-mono text-right font-semibold"
                                value={basicRs}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  const nextB = Number(raw) || 0;
                                  setBasicRs(raw);
                                  if (!pfUseFixed) {
                                    const nextPfBase = pfCap15k ? Math.min(15000, nextB + daNum) : nextB + daNum;
                                    setPfRs(calcVal(Number(pfPct) || 0, nextPfBase, true));
                                  }
                                }}
                              />
                            </td>
                          </tr>

                          {/* DA */}
                          <tr>
                            <td className="px-2.5 py-1.5 font-semibold text-[var(--sa-text)]">DA (Dearness Allowance)</td>
                            <td className="px-2 py-1.5 text-[11px] text-[var(--sa-muted)]">
                              <span>% of Basic · </span>
                              {[10, 20].map((p) => (
                                <button
                                  key={p}
                                  type="button"
                                  onClick={() => {
                                    setDaPct(String(p));
                                    setDaRs(calcVal(p, bNum, true));
                                  }}
                                  className="mr-1.5 text-[var(--sa-navy)] dark:text-[var(--sa-accent-text)] hover:underline cursor-pointer font-semibold"
                                >
                                  {p}%
                                </button>
                              ))}
                            </td>
                            <td className="px-2 py-1.5">
                              <input
                                type="number"
                                min={0}
                                step="any"
                                placeholder="%"
                                className="sa-input py-1 w-full font-mono text-right"
                                value={daPct}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  setDaPct(raw);
                                  setDaRs(calcVal(Number(raw) || 0, bNum));
                                }}
                              />
                            </td>
                            <td className="px-2.5 py-1.5">
                              <input
                                type="number"
                                min={0}
                                step="any"
                                placeholder={sym}
                                className="sa-input py-1 w-full font-mono text-right"
                                value={daRs}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  setDaRs(raw);
                                  setDaPct(calcPct(Number(raw) || 0, bNum));
                                }}
                              />
                            </td>
                          </tr>

                          {/* HRA */}
                          <tr>
                            <td className="px-2.5 py-1.5 font-semibold text-[var(--sa-text)]">HRA (House Rent)</td>
                            <td className="px-2 py-1.5 text-[11px] text-[var(--sa-muted)]">
                              <span>% of Basic · </span>
                              {[40, 50].map((p) => (
                                <button
                                  key={p}
                                  type="button"
                                  onClick={() => {
                                    setHraPct(String(p));
                                    setHraRs(calcVal(p, bNum, true));
                                  }}
                                  className="mr-1.5 text-[var(--sa-navy)] dark:text-[var(--sa-accent-text)] hover:underline cursor-pointer font-semibold"
                                >
                                  {p}%
                                </button>
                              ))}
                            </td>
                            <td className="px-2 py-1.5">
                              <input
                                type="number"
                                min={0}
                                step="any"
                                placeholder="%"
                                className="sa-input py-1 w-full font-mono text-right"
                                value={hraPct}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  setHraPct(raw);
                                  setHraRs(calcVal(Number(raw) || 0, bNum));
                                }}
                              />
                            </td>
                            <td className="px-2.5 py-1.5">
                              <input
                                type="number"
                                min={0}
                                step="any"
                                placeholder={sym}
                                className="sa-input py-1 w-full font-mono text-right"
                                value={hraRs}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  setHraRs(raw);
                                  setHraPct(calcPct(Number(raw) || 0, bNum));
                                }}
                              />
                            </td>
                          </tr>

                          {/* Allowances */}
                          <tr>
                            <td className="px-2.5 py-1.5 font-semibold text-[var(--sa-text)]">Allowances</td>
                            <td className="px-2 py-1.5 text-[11px] text-[var(--sa-muted)]">% of Basic</td>
                            <td className="px-2 py-1.5">
                              <input
                                type="number"
                                min={0}
                                step="any"
                                placeholder="%"
                                className="sa-input py-1 w-full font-mono text-right"
                                value={allowPct}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  setAllowPct(raw);
                                  setAllowRs(calcVal(Number(raw) || 0, bNum));
                                }}
                              />
                            </td>
                            <td className="px-2.5 py-1.5">
                              <input
                                type="number"
                                min={0}
                                step="any"
                                placeholder={sym}
                                className="sa-input py-1 w-full font-mono text-right"
                                value={allowRs}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  setAllowRs(raw);
                                  setAllowPct(calcPct(Number(raw) || 0, bNum));
                                }}
                              />
                            </td>
                          </tr>

                          {/* Employee PF */}
                          <tr className="bg-red-500/[0.03]">
                            <td className="px-2.5 py-1.5 font-semibold text-[var(--sa-text)]">Employee PF (-)</td>
                            <td className="px-2 py-1.5 text-[11px] text-[var(--sa-muted)]">
                              <span>{pfUseFixed ? 'Fixed Value' : `${pfCap15k ? 'Cap ₹15k' : 'Basic+DA'}`} · </span>
                              <button
                                type="button"
                                onClick={() => {
                                  const next = pfPct === '12' && !pfUseFixed ? 0 : 12;
                                  setPfUseFixed(false);
                                  setPfPct(String(next));
                                  setPfRs(calcVal(next, pfBaseEst, true));
                                }}
                                className="text-[var(--sa-navy)] dark:text-[var(--sa-accent-text)] hover:underline cursor-pointer font-semibold"
                              >
                                {pfPct === '12' && !pfUseFixed ? 'Set 0%' : 'Set 12%'}
                              </button>
                            </td>
                            <td className="px-2 py-1.5">
                              <input
                                type="number"
                                min={0}
                                step="any"
                                placeholder="%"
                                className="sa-input py-1 w-full font-mono text-right"
                                value={pfPct}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  setPfUseFixed(false);
                                  setPfPct(raw);
                                  setPfRs(calcVal(Number(raw) || 0, pfBaseEst));
                                }}
                              />
                            </td>
                            <td className="px-2.5 py-1.5">
                              <input
                                type="number"
                                min={0}
                                step="any"
                                placeholder={sym}
                                className="sa-input py-1 w-full font-mono text-right"
                                value={pfRs}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  setPfUseFixed(true);
                                  setPfRs(raw);
                                  setPfPct(calcPct(Number(raw) || 0, pfBaseEst));
                                }}
                              />
                            </td>
                          </tr>

                          {/* Employee ESI */}
                          <tr className="bg-red-500/[0.03]">
                            <td className="px-2.5 py-1.5 font-semibold text-[var(--sa-text)]">Employee ESI (-)</td>
                            <td className="px-2 py-1.5 text-[11px] text-[var(--sa-muted)]">
                              <span>{esiUseFixed ? 'Fixed Value' : '% of Gross'} · </span>
                              <button
                                type="button"
                                onClick={() => {
                                  const next = esiPct === '0.75' && !esiUseFixed ? 0 : 0.75;
                                  setEsiUseFixed(false);
                                  setEsiPct(String(next));
                                  setEsiRs(calcVal(next, grossEst));
                                }}
                                className="text-[var(--sa-navy)] dark:text-[var(--sa-accent-text)] hover:underline cursor-pointer font-semibold"
                              >
                                {esiPct === '0.75' && !esiUseFixed ? 'Set 0%' : '0.75%'}
                              </button>
                            </td>
                            <td className="px-2 py-1.5">
                              <input
                                type="number"
                                min={0}
                                step="any"
                                placeholder="%"
                                className="sa-input py-1 w-full font-mono text-right"
                                value={esiPct}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  setEsiUseFixed(false);
                                  setEsiPct(raw);
                                  setEsiRs(calcVal(Number(raw) || 0, grossEst));
                                }}
                              />
                            </td>
                            <td className="px-2.5 py-1.5">
                              <input
                                type="number"
                                min={0}
                                step="any"
                                placeholder={sym}
                                className="sa-input py-1 w-full font-mono text-right"
                                value={esiRs}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  setEsiUseFixed(true);
                                  setEsiRs(raw);
                                  setEsiPct(calcPct(Number(raw) || 0, grossEst));
                                }}
                              />
                            </td>
                          </tr>

                          {/* Prof. Tax (PT) */}
                          <tr className="bg-red-500/[0.03]">
                            <td className="px-2.5 py-1.5 font-semibold text-[var(--sa-text)]">Prof. Tax PT (-)</td>
                            <td className="px-2 py-1.5 text-[11px] text-[var(--sa-muted)]">% of Gross / Fixed</td>
                            <td className="px-2 py-1.5">
                              <input
                                type="number"
                                min={0}
                                step="any"
                                placeholder="%"
                                className="sa-input py-1 w-full font-mono text-right"
                                value={ptPct}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  setPtPct(raw);
                                  setPtRs(calcVal(Number(raw) || 0, grossEst));
                                }}
                              />
                            </td>
                            <td className="px-2.5 py-1.5">
                              <input
                                type="number"
                                min={0}
                                step="any"
                                placeholder={sym}
                                className="sa-input py-1 w-full font-mono text-right"
                                value={ptRs}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  setPtRs(raw);
                                  setPtPct(calcPct(Number(raw) || 0, grossEst));
                                }}
                              />
                            </td>
                          </tr>

                          {/* TDS / Income Tax */}
                          <tr className="bg-red-500/[0.03]">
                            <td className="px-2.5 py-1.5 font-semibold text-[var(--sa-text)]">TDS / Income Tax (-)</td>
                            <td className="px-2 py-1.5 text-[11px] text-[var(--sa-muted)]">% of Gross / Fixed</td>
                            <td className="px-2 py-1.5">
                              <input
                                type="number"
                                min={0}
                                step="any"
                                placeholder="%"
                                className="sa-input py-1 w-full font-mono text-right"
                                value={tdsPct}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  setTdsPct(raw);
                                  setTdsRs(calcVal(Number(raw) || 0, grossEst));
                                }}
                              />
                            </td>
                            <td className="px-2.5 py-1.5">
                              <input
                                type="number"
                                min={0}
                                step="any"
                                placeholder={sym}
                                className="sa-input py-1 w-full font-mono text-right"
                                value={tdsRs}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  setTdsRs(raw);
                                  setTdsPct(calcPct(Number(raw) || 0, grossEst));
                                }}
                              />
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  );
                })()}

                {/* Optional Extra Allowances / Deductions */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11.5px] font-semibold text-[var(--sa-muted)]">
                      Extra Custom Heads (Medical, Conveyance, Fixed Bonus, Loan EMI — both % &amp; Value supported)
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setExtraHeads([
                          ...extraHeads,
                          {
                            id: makeSafeId('xh'),
                            name: '',
                            kind: 'Earnings',
                            calcMode: 'Flat',
                            pct: '0',
                            amount: '0',
                            proRata: false,
                          },
                        ])
                      }
                      className="sa-btn py-1 px-2.5 text-[11px] whitespace-nowrap shrink-0"
                    >
                      <Plus className="w-3 h-3" />
                      Add Custom Head
                    </button>
                  </div>
                  <datalist id="payroll-payheads-list">
                    {dataset.payHeads.map((ph) => (
                      <option key={ph.id} value={ph.name} />
                    ))}
                  </datalist>
                  {extraHeads.length > 0 && (
                    <div className="border border-[var(--sa-border)] rounded-[3px] divide-y divide-[var(--sa-border)]">
                      {extraHeads.map((xh, idx) => {
                        const bNum = Number(basicRs) || 0;
                        const daNum = Number(daRs) || 0;
                        const baseGross =
                          bNum + daNum + (Number(hraRs) || 0) + (Number(allowRs) || 0);
                        const refBase =
                          xh.calcMode === 'PercentOfBasic'
                            ? bNum
                            : xh.calcMode === 'PercentOfBasicDA'
                              ? bNum + daNum
                              : baseGross;
                        return (
                          <div
                            key={xh.id}
                            className="p-2 flex flex-wrap items-center gap-2 text-[11.5px]"
                          >
                            <input
                              list="payroll-payheads-list"
                              className="sa-input py-1 flex-1 min-w-[140px]"
                              placeholder="Head name e.g. Medical / Bonus / Loan"
                              value={xh.name}
                              onChange={(e) => {
                                const val = e.target.value;
                                const matchedPh = dataset.payHeads.find(
                                  (p) => p.name.toLowerCase() === val.trim().toLowerCase()
                                );
                                const next = [...extraHeads];
                                next[idx] = {
                                  ...xh,
                                  name: val,
                                  ...(matchedPh
                                    ? {
                                        kind:
                                          matchedPh.type === 'Deductions' ||
                                          matchedPh.type === 'Statutory' ||
                                          matchedPh.type === 'LoansAndAdvances'
                                            ? 'Deductions'
                                            : 'Earnings',
                                      }
                                    : {}),
                                };
                                setExtraHeads(next);
                              }}
                            />
                            <select
                              className="sa-input py-1"
                              value={xh.kind}
                              onChange={(e) => {
                                const next = [...extraHeads];
                                next[idx] = {
                                  ...xh,
                                  kind: e.target.value as 'Earnings' | 'Deductions',
                                };
                                setExtraHeads(next);
                              }}
                            >
                              <option value="Earnings">Earning (+)</option>
                              <option value="Deductions">Deduction (-)</option>
                            </select>
                            <select
                              className="sa-input py-1"
                              value={xh.calcMode}
                              onChange={(e) => {
                                const mode = e.target.value as
                                  | 'Flat'
                                  | 'PercentOfBasic'
                                  | 'PercentOfBasicDA'
                                  | 'PercentOfGross';
                                const nextBase =
                                  mode === 'PercentOfBasic'
                                    ? bNum
                                    : mode === 'PercentOfBasicDA'
                                      ? bNum + daNum
                                      : baseGross;
                                const curAmt = Number(xh.amount) || 0;
                                const curPct = Number(xh.pct) || 0;
                                const next = [...extraHeads];
                                next[idx] = {
                                  ...xh,
                                  calcMode: mode,
                                  ...(mode === 'Flat'
                                    ? { amount: curAmt > 0 ? xh.amount : String(Number(((nextBase * curPct) / 100).toFixed(2))) }
                                    : { pct: curPct > 0 ? xh.pct : nextBase > 0 ? String(Number(((curAmt / nextBase) * 100).toFixed(2))) : '0' }),
                                };
                                setExtraHeads(next);
                              }}
                            >
                              <option value="Flat">Value ({sym})</option>
                              <option value="PercentOfBasic">% of Basic</option>
                              <option value="PercentOfBasicDA">% of Basic+DA</option>
                              <option value="PercentOfGross">% of Gross</option>
                            </select>
                            <div className="flex items-center gap-1">
                              <input
                                type="number"
                                min={0}
                                step="any"
                                className="sa-input py-1 w-16 font-mono text-right"
                                placeholder="%"
                                title="Percentage (%)"
                                value={xh.pct}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  const pNum = Number(raw) || 0;
                                  const next = [...extraHeads];
                                  next[idx] = {
                                    ...xh,
                                    pct: raw,
                                    amount: String(Number(((refBase * pNum) / 100).toFixed(2))),
                                  };
                                  setExtraHeads(next);
                                }}
                              />
                              <span className="text-[11px] font-mono text-[var(--sa-muted)]">%</span>
                            </div>
                            <div className="flex items-center gap-1">
                              <span className="text-[11px] font-mono text-[var(--sa-muted)]">{sym}</span>
                              <input
                                type="number"
                                min={0}
                                step="any"
                                className="sa-input py-1 w-24 font-mono text-right"
                                placeholder={sym}
                                title={`Amount (${sym})`}
                                value={xh.amount}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  const aNum = Number(raw) || 0;
                                  const next = [...extraHeads];
                                  next[idx] = {
                                    ...xh,
                                    amount: raw,
                                    pct: refBase > 0 ? String(Number(((aNum / refBase) * 100).toFixed(2))) : '0',
                                  };
                                  setExtraHeads(next);
                                }}
                              />
                            </div>
                            {xh.calcMode === 'Flat' && (
                              <label className="inline-flex items-center gap-1 text-[11px] text-[var(--sa-muted)] cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={xh.proRata}
                                  onChange={(e) => {
                                    const next = [...extraHeads];
                                    next[idx] = { ...xh, proRata: e.target.checked };
                                    setExtraHeads(next);
                                  }}
                                />
                                Pro-rata days
                              </label>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                setExtraHeads(extraHeads.filter((_, i) => i !== idx))
                              }
                              className="text-red-600 p-1 cursor-pointer"
                              title="Remove"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Live Salary Calculation Preview */}
                <div className="px-3.5 py-2.5 bg-[var(--sa-surface-alt)] border border-[var(--sa-border)] rounded-[3px] grid grid-cols-2 sm:grid-cols-4 gap-3 text-[12px] font-mono tabular-nums">
                  <div>
                    <div className="font-sans text-[10.5px] text-[var(--sa-muted)]">Monthly Gross</div>
                    <div className="font-bold text-[14px]">{fmt(modalPreview.gross)}</div>
                  </div>
                  <div>
                    <div className="font-sans text-[10.5px] text-[var(--sa-muted)]">Deductions</div>
                    <div className="font-bold text-[14px] text-red-700 dark:text-red-300">
                      {fmt(modalPreview.totalDed)}
                    </div>
                  </div>
                  <div>
                    <div className="font-sans text-[10.5px] text-[var(--sa-muted)]">Net In-Hand</div>
                    <div className="font-bold text-[14px] text-emerald-700 dark:text-emerald-300">
                      {fmt(modalPreview.netPay)}
                    </div>
                  </div>
                  <div>
                    <div className="font-sans text-[10.5px] text-[var(--sa-muted)]">Total CTC</div>
                    <div className="font-bold text-[14px]">{fmt(modalPreview.ctc)}</div>
                  </div>
                </div>
              </div>
            </div>

            <div className="px-4 py-2.5 bg-[var(--sa-surface-alt)] border-t border-[var(--sa-border-strong)] flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setEmpModalOpen(false)}
                className="sa-btn py-1.5 px-3"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSaveEmployee()}
                className="sa-btn-primary py-1.5 px-4"
              >
                {busy ? 'Saving...' : empEditId ? 'Update Employee' : 'Save Employee'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ITEMIZED PRINTABLE PAYSLIP MODAL */}
      {previewSlip && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-[var(--sa-surface)] border border-[var(--sa-border-strong)] rounded-[4px] shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-4 py-2.5 bg-[var(--sa-navy)] text-white flex items-center justify-between shrink-0">
              <div className="font-semibold text-[13.5px]">
                Payslip — {previewSlip.employeeName} ({monthLabel(previewSlip.month)})
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    printElementHtml(slipPrintRef.current, `Payslip - ${previewSlip.employeeName}`)
                  }
                  className="px-2.5 py-1 rounded-[2px] bg-white text-[#0f1f35] text-[12px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print / Save PDF
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewSlip(null)}
                  className="p-1 hover:bg-white/15 rounded-[2px] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-5 bg-slate-100 dark:bg-slate-900">
              <div
                ref={slipPrintRef}
                className="max-w-2xl mx-auto bg-white text-slate-900 border-2 border-[#0f1f35] rounded-[3px] p-5 space-y-3"
              >
                <div className="flex justify-between items-start border-b-2 border-[#0f1f35] pb-2.5">
                  <div>
                    <div className="text-[18px] font-extrabold text-[#0f1f35]">{company.name}</div>
                    <div className="text-[11px] text-slate-600">{company.address}</div>
                  </div>
                  <div className="text-right">
                    <div className="text-[13px] font-extrabold text-teal-700 uppercase">
                      Salary Payslip
                    </div>
                    <div className="text-[12px] font-bold">{monthLabel(previewSlip.month)}</div>
                    <div className="text-[10.5px] font-mono text-slate-600">
                      Ref: {previewSlip.voucherNo} ·{' '}
                      {formatDateDisplay(previewSlip.date, company.dateFormat)}
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11.5px] bg-slate-50 border border-slate-300 p-2.5">
                  <div>
                    <strong>Employee:</strong> {previewSlip.employeeName} ({slipEmp?.code || '—'})
                  </div>
                  <div>
                    <strong>Department / Role:</strong> {slipEmp?.groupName || 'Staff'}
                    {slipEmp?.designation ? ` / ${slipEmp.designation}` : ''}
                  </div>
                  <div>
                    <strong>PAN / UAN:</strong>{' '}
                    <span className="font-mono">
                      {slipEmp?.pan || '—'} / {slipEmp?.uan || '—'}
                    </span>
                  </div>
                  <div>
                    <strong>Bank A/C:</strong>{' '}
                    <span className="font-mono">{slipEmp?.bankAccountNo || '—'}</span>
                  </div>
                  <div>
                    <strong>Paid Days / Total:</strong>{' '}
                    <span className="font-mono">
                      {previewSlip.daysPresent} / {previewSlip.totalDays}
                    </span>
                  </div>
                  <div>
                    <strong>Overtime Hrs:</strong>{' '}
                    <span className="font-mono">{previewSlip.overtimeHours || 0}</span>
                  </div>
                </div>

                {(() => {
                  const totalDed =
                    previewSlip.pfPaise +
                    previewSlip.esiPaise +
                    previewSlip.ptPaise +
                    previewSlip.tdsPaise +
                    previewSlip.otherDeductionPaise;
                  const savedLines = previewSlip.payHeadLines || [];
                  const legacyBonusBundled =
                    savedLines.length === 0 &&
                    ((previewSlip.bonusPaise || 0) > 0 || (previewSlip.productionPayPaise || 0) > 0) &&
                    previewSlip.basicPaise +
                      (previewSlip.daPaise || 0) +
                      previewSlip.hraPaise +
                      previewSlip.allowancesPaise +
                      previewSlip.overtimePaise ===
                      previewSlip.grossPaise;
                  const pureAllowances = legacyBonusBundled
                    ? Math.max(
                        0,
                        previewSlip.allowancesPaise -
                          (previewSlip.bonusPaise || 0) -
                          (previewSlip.productionPayPaise || 0)
                      )
                    : previewSlip.allowancesPaise;

                  const earnRows: { label: string; amt: number }[] =
                    savedLines.length > 0
                      ? savedLines
                          .filter(
                            (l) =>
                              (l.type === 'Earnings' ||
                                l.type === 'Bonus' ||
                                l.type === 'Reimbursements') &&
                              l.amountPaise > 0
                          )
                          .map((l) => ({ label: l.name, amt: l.amountPaise }))
                      : [
                          { label: 'Basic Salary', amt: previewSlip.basicPaise },
                          ...(previewSlip.daPaise
                            ? [{ label: 'Dearness Allowance (DA)', amt: previewSlip.daPaise }]
                            : []),
                          { label: 'House Rent Allowance (HRA)', amt: previewSlip.hraPaise },
                          ...(pureAllowances > 0
                            ? [{ label: 'Other Allowances', amt: pureAllowances }]
                            : []),
                          ...((previewSlip.bonusPaise || 0) > 0
                            ? [{ label: 'Bonus / Incentive', amt: previewSlip.bonusPaise || 0 }]
                            : []),
                          ...(previewSlip.overtimePaise > 0
                            ? [{ label: 'Overtime Pay', amt: previewSlip.overtimePaise }]
                            : []),
                          ...((previewSlip.productionPayPaise || 0) > 0
                            ? [{ label: 'Production Pay', amt: previewSlip.productionPayPaise || 0 }]
                            : []),
                        ];

                  const dedRows: { label: string; amt: number }[] =
                    savedLines.length > 0
                      ? savedLines
                          .filter(
                            (l) =>
                              l.type !== 'Earnings' &&
                              l.type !== 'Bonus' &&
                              l.type !== 'Reimbursements' &&
                              l.type !== 'Employer' &&
                              l.type !== 'EmployerOther' &&
                              l.type !== 'Gratuity' &&
                              l.amountPaise > 0
                          )
                          .map((l) => ({ label: l.name, amt: l.amountPaise }))
                      : [
                          { label: 'Provident Fund (PF)', amt: previewSlip.pfPaise },
                          { label: 'ESI Contribution', amt: previewSlip.esiPaise },
                          { label: 'Professional Tax (PT)', amt: previewSlip.ptPaise },
                          ...(previewSlip.tdsPaise > 0
                            ? [{ label: 'TDS on Salary', amt: previewSlip.tdsPaise }]
                            : []),
                          ...(previewSlip.otherDeductionPaise > 0
                            ? [
                                {
                                  label: 'Advance / Other Deductions',
                                  amt: previewSlip.otherDeductionPaise,
                                },
                              ]
                            : []),
                        ];

                  const rowCount = Math.max(earnRows.length, dedRows.length, 1);
                  return (
                    <table className="w-full border-collapse text-[12px]">
                      <thead className="bg-slate-100">
                        <tr>
                          <th className="border border-slate-400 px-2.5 py-1.5 text-left">
                            Earnings
                          </th>
                          <th className="border border-slate-400 px-2.5 py-1.5 text-right">
                            Amount ({sym})
                          </th>
                          <th className="border border-slate-400 px-2.5 py-1.5 text-left">
                            Deductions
                          </th>
                          <th className="border border-slate-400 px-2.5 py-1.5 text-right">
                            Amount ({sym})
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {Array.from({ length: rowCount }).map((_, idx) => {
                          const eRow = earnRows[idx];
                          const dRow = dedRows[idx];
                          return (
                            <tr key={idx}>
                              <td className="border border-slate-300 px-2.5 py-1.5">
                                {eRow ? eRow.label : ''}
                              </td>
                              <td className="border border-slate-300 px-2.5 py-1.5 text-right font-mono tabular-nums">
                                {eRow ? fmt(eRow.amt) : ''}
                              </td>
                              <td className="border border-slate-300 px-2.5 py-1.5">
                                {dRow ? dRow.label : ''}
                              </td>
                              <td className="border border-slate-300 px-2.5 py-1.5 text-right font-mono tabular-nums">
                                {dRow ? fmt(dRow.amt) : ''}
                              </td>
                            </tr>
                          );
                        })}
                        <tr className="bg-slate-100 font-bold">
                          <td className="border border-slate-400 px-2.5 py-1.5">Gross Earnings</td>
                          <td className="border border-slate-400 px-2.5 py-1.5 text-right font-mono tabular-nums">
                            {fmt(previewSlip.grossPaise)}
                          </td>
                          <td className="border border-slate-400 px-2.5 py-1.5">
                            Total Deductions
                          </td>
                          <td className="border border-slate-400 px-2.5 py-1.5 text-right font-mono tabular-nums text-red-700">
                            {fmt(totalDed)}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  );
                })()}

                <div className="bg-[#0f1f35] text-white px-3.5 py-2.5 rounded-[2px] flex items-center justify-between">
                  <div>
                    <div className="text-[10px] uppercase tracking-wider opacity-80">
                      Net Salary Payable
                    </div>
                    <div className="text-[11px] italic opacity-90">
                      {numberToWordsINR(previewSlip.netPayPaise)}
                    </div>
                  </div>
                  <div className="text-[19px] font-mono tabular-nums font-extrabold">
                    {fmt(previewSlip.netPayPaise)}
                  </div>
                </div>
                <div className="text-[10.5px] text-slate-600 border border-slate-300 bg-slate-50 px-2.5 py-1.5 flex flex-wrap justify-between gap-2">
                  <span>
                    ER EPS: <strong className="font-mono">{fmt(slipErEps)}</strong>
                  </span>
                  <span>
                    ER EPF: <strong className="font-mono">{fmt(slipErEpf)}</strong>
                  </span>
                  <span>
                    ER ESI: <strong className="font-mono">{fmt(slipErEsi)}</strong>
                  </span>
                  <span>
                    CTC:{' '}
                    <strong className="font-mono">
                      {fmt(previewSlip.grossPaise + slipErEps + slipErEpf + slipErEsi)}
                    </strong>
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* DELETE PAYSLIP / PAYMENT CONFIRMATION MODAL */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-[60] bg-black/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-[var(--sa-surface)] border border-[var(--sa-border-strong)] rounded-[4px] shadow-2xl w-full max-w-md overflow-hidden">
            <div className="px-4 py-2.5 bg-red-700 text-white flex items-center justify-between">
              <div className="font-semibold text-[13.5px] flex items-center gap-2">
                <Trash2 className="w-4 h-4" />
                {deleteTarget.mode === 'all_month'
                  ? `Delete All Payroll (${monthLabel(month)})`
                  : `Delete Payslip / Payment — ${deleteTarget.rec.employeeName}`}
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => setDeleteTarget(null)}
                className="p-1 hover:bg-white/15 rounded-[2px] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3 text-[12.5px]">
              {deleteTarget.mode === 'all_month' ? (
                <p className="text-[var(--sa-text)] leading-relaxed">
                  Are you sure you want to delete all{' '}
                  <strong>{postedForMonth.length} payslip(s)</strong> and their linked salary
                  Journal / Payment vouchers for <strong>{monthLabel(month)}</strong>? You can
                  re-run payroll anytime from <strong>1. Run Monthly Payroll</strong>.
                </p>
              ) : deleteTarget.rec.paidVoucherNo ? (
                <div className="space-y-2 text-[var(--sa-text)] leading-relaxed">
                  <p>
                    Salary for <strong>{deleteTarget.rec.employeeName}</strong> (
                    <strong>{fmt(deleteTarget.rec.netPayPaise)}</strong>) is currently marked{' '}
                    <strong>Paid</strong> via Payment{' '}
                    <span className="font-mono">{deleteTarget.rec.paidVoucherNo}</span>.
                  </p>
                  <p className="text-[11.5px] text-[var(--sa-muted)]">
                    Choose <strong>Delete Payment Only</strong> to cancel the payment voucher and
                    mark salary back as <strong>Due</strong>, or{' '}
                    <strong>Delete Payslip &amp; Payment</strong> to remove the payslip completely.
                  </p>
                </div>
              ) : (
                <p className="text-[var(--sa-text)] leading-relaxed">
                  Delete generated payslip <strong>{deleteTarget.rec.voucherNo}</strong> for{' '}
                  <strong>{deleteTarget.rec.employeeName}</strong> (
                  <strong>{fmt(deleteTarget.rec.netPayPaise)}</strong>)? Linked salary journal
                  entry will also be removed so you can re-generate it.
                </p>
              )}
            </div>
            <div className="px-4 py-2.5 bg-[var(--sa-surface-alt)] border-t border-[var(--sa-border)] flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setDeleteTarget(null)}
                className="sa-btn py-1.5 px-3 text-[12px]"
              >
                Cancel
              </button>
              {deleteTarget.mode === 'single' && deleteTarget.rec.paidVoucherNo && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void executeDeletePaymentOnly(deleteTarget.rec)}
                  className="sa-btn py-1.5 px-3 text-[12px] text-amber-800 dark:text-amber-200 border-amber-400 dark:border-amber-700 whitespace-nowrap shrink-0"
                >
                  Delete Payment Only
                </button>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  deleteTarget.mode === 'all_month'
                    ? void executeDeleteAllMonth()
                    : void executeDeletePayrollRecord(deleteTarget.rec)
                }
                className="px-3.5 py-1.5 rounded-[3px] bg-red-600 hover:bg-red-700 text-white font-semibold text-[12px] cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {busy
                  ? 'Deleting...'
                  : deleteTarget.mode === 'all_month'
                  ? `Delete All (${postedForMonth.length})`
                  : deleteTarget.rec.paidVoucherNo
                  ? 'Delete Payslip & Payment'
                  : 'Delete Payslip'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export const TallyPayrollScreen = EasyPayrollScreen;
