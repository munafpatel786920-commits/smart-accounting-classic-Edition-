import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { Company, Employee, PayrollRecord } from '../types/accounting';
import { formatDateDisplay, numberToWordsINR } from './money';

function fmtNum(paise: number): string {
  const val = Math.round(paise || 0) / 100;
  return val.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function sanitizeFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'Company';
}

function pdfCurrencyPrefix(symbol?: string): string {
  if (!symbol || symbol === '₹') return 'Rs.';
  return symbol;
}

export function downloadPaySheetPdf(params: {
  company: Company;
  month: string;
  monthText: string;
  records: PayrollRecord[];
  empById: Map<string, Employee>;
}): void {
  const { company, month, monthText, records, empById } = params;
  if (records.length === 0) return;

  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const ccy = pdfCurrencyPrefix(company.currencySymbol);

  // Header band
  doc.setFillColor(15, 31, 53);
  doc.rect(10, 9, pageW - 20, 16, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(company.name.toUpperCase(), 14, 16);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  const subParts = [company.address, company.gstin ? `GSTIN: ${company.gstin}` : ''].filter(Boolean);
  if (subParts.length > 0) {
    doc.text(subParts.join('  |  ').slice(0, 95), 14, 21.5);
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('MONTHLY PAY SHEET', pageW - 14, 15.5, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(
    `Month: ${monthText}   |   Staff: ${records.length}   |   Currency: ${ccy}`,
    pageW - 14,
    21.5,
    { align: 'right' }
  );

  const totals = records.reduce(
    (acc, r) => {
      acc.basic += r.basicPaise;
      acc.da += r.daPaise || 0;
      acc.hra += r.hraPaise;
      acc.allow += r.allowancesPaise;
      acc.bonus += r.bonusPaise || 0;
      acc.ot += r.overtimePaise;
      acc.gross += r.grossPaise;
      acc.pf += r.pfPaise;
      acc.esi += r.esiPaise;
      acc.pt += r.ptPaise;
      acc.tds += r.tdsPaise;
      acc.oth += r.otherDeductionPaise;
      acc.net += r.netPayPaise;
      return acc;
    },
    {
      basic: 0,
      da: 0,
      hra: 0,
      allow: 0,
      bonus: 0,
      ot: 0,
      gross: 0,
      pf: 0,
      esi: 0,
      pt: 0,
      tds: 0,
      oth: 0,
      net: 0,
    }
  );

  const bodyRows = records.map((r, idx) => {
    const emp = empById.get(r.employeeId);
    const code = emp?.code ? ` (${emp.code})` : '';
    return [
      String(idx + 1),
      `${r.employeeName}${code}`,
      `${r.daysPresent}/${r.totalDays}`,
      fmtNum(r.basicPaise),
      fmtNum(r.daPaise || 0),
      fmtNum(r.hraPaise),
      fmtNum(r.allowancesPaise),
      fmtNum(r.bonusPaise || 0),
      fmtNum(r.overtimePaise),
      fmtNum(r.grossPaise),
      fmtNum(r.pfPaise),
      fmtNum(r.esiPaise),
      fmtNum(r.ptPaise),
      fmtNum(r.tdsPaise),
      fmtNum(r.otherDeductionPaise),
      fmtNum(r.netPayPaise),
      r.paidVoucherNo ? 'Paid' : 'Due',
    ];
  });

  const footRow = [
    '',
    `TOTAL (${records.length} Employees)`,
    '',
    fmtNum(totals.basic),
    fmtNum(totals.da),
    fmtNum(totals.hra),
    fmtNum(totals.allow),
    fmtNum(totals.bonus),
    fmtNum(totals.ot),
    fmtNum(totals.gross),
    fmtNum(totals.pf),
    fmtNum(totals.esi),
    fmtNum(totals.pt),
    fmtNum(totals.tds),
    fmtNum(totals.oth),
    fmtNum(totals.net),
    '',
  ];

  autoTable(doc, {
    startY: 28,
    margin: { left: 10, right: 10, bottom: 20 },
    head: [
      [
        '#',
        'Employee',
        'Days',
        'Basic',
        'DA',
        'HRA',
        'Allow',
        'Bonus',
        'OT',
        'Gross',
        'PF',
        'ESI',
        'PT',
        'TDS',
        'Adv/Oth',
        'Net Pay',
        'Status',
      ],
    ],
    body: bodyRows,
    foot: [footRow],
    showFoot: 'lastPage',
    styles: {
      fontSize: 7.2,
      cellPadding: 1.8,
      textColor: [15, 23, 42],
      lineColor: [203, 213, 225],
      lineWidth: 0.15,
    },
    headStyles: {
      fillColor: [238, 242, 246],
      textColor: [15, 31, 53],
      fontStyle: 'bold',
      lineColor: [15, 31, 53],
      lineWidth: 0.25,
    },
    footStyles: {
      fillColor: [241, 245, 249],
      textColor: [15, 31, 53],
      fontStyle: 'bold',
      lineColor: [15, 31, 53],
      lineWidth: 0.25,
    },
    alternateRowStyles: {
      fillColor: [249, 250, 251],
    },
    columnStyles: {
      0: { halign: 'center', cellWidth: 7 },
      1: { halign: 'left', cellWidth: 33 },
      2: { halign: 'center', cellWidth: 11 },
      3: { halign: 'right' },
      4: { halign: 'right' },
      5: { halign: 'right' },
      6: { halign: 'right' },
      7: { halign: 'right' },
      8: { halign: 'right' },
      9: { halign: 'right', fontStyle: 'bold' },
      10: { halign: 'right' },
      11: { halign: 'right' },
      12: { halign: 'right' },
      13: { halign: 'right' },
      14: { halign: 'right' },
      15: { halign: 'right', fontStyle: 'bold' },
      16: { halign: 'center', cellWidth: 11 },
    },
  });

  const finalY =
    (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 140;
  const pageH = doc.internal.pageSize.getHeight();
  const yPos = finalY + 9 > pageH - 18 ? (doc.addPage(), 20) : finalY + 9;

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text(`Net Payable (${ccy}): ${ccy} ${fmtNum(totals.net)}`, 10, yPos);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text(`In Words: ${numberToWordsINR(totals.net)}`, 10, yPos + 4.5);

  doc.text('Prepared By', pageW - 65, yPos + 10);
  doc.text('Authorised Signatory', pageW - 10, yPos + 10, { align: 'right' });

  doc.save(`${sanitizeFileName(company.name)}_PaySheet_${month}.pdf`);
}

export function downloadBankNeftPdf(params: {
  company: Company;
  month: string;
  monthText: string;
  payDate: string;
  bankLedgerName?: string;
  records: PayrollRecord[];
  empById: Map<string, Employee>;
}): void {
  const { company, month, monthText, payDate, bankLedgerName, records, empById } = params;
  if (records.length === 0) return;

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const ccy = pdfCurrencyPrefix(company.currencySymbol);
  const totalNetPaise = records.reduce((s, r) => s + r.netPayPaise, 0);

  // Header band
  doc.setFillColor(15, 31, 53);
  doc.rect(12, 10, pageW - 24, 18, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(company.name.toUpperCase(), 16, 17.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  if (company.address) {
    doc.text(company.address.slice(0, 75), 16, 23);
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text('BANK SALARY TRANSFER / NEFT ADVICE', pageW - 16, 17.5, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(`Salary Month: ${monthText}`, pageW - 16, 23, { align: 'right' });

  // Advice Meta Box
  doc.setDrawColor(148, 163, 184);
  doc.setFillColor(248, 250, 252);
  doc.rect(12, 32, pageW - 24, 21, 'FD');

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(9);
  doc.setFont('helvetica', 'bold');
  doc.text(`To: The Branch Manager (${bankLedgerName || 'Bank Account'})`, 15, 38);
  doc.setFont('helvetica', 'normal');
  doc.text(
    `Please transfer salary amounts via NEFT/IMPS/RTGS to the following employee bank accounts by debiting our account.`,
    15,
    43.5
  );
  doc.setFont('helvetica', 'bold');
  doc.text(
    `Transfer Date: ${formatDateDisplay(payDate, company.dateFormat)}   |   Total Staff: ${records.length}   |   Total: ${ccy} ${fmtNum(totalNetPaise)}`,
    15,
    49.5
  );

  const bodyRows = records.map((r, idx) => {
    const emp = empById.get(r.employeeId);
    return [
      String(idx + 1),
      emp?.code || '—',
      r.employeeName,
      emp?.bankAccountNo || 'MISSING',
      emp?.ifscCode || '—',
      r.voucherNo,
      fmtNum(r.netPayPaise),
      r.paidVoucherNo ? 'Paid' : 'Due',
    ];
  });

  const footRow = [
    '',
    '',
    `TOTAL (${records.length} Beneficiaries)`,
    '',
    '',
    '',
    fmtNum(totalNetPaise),
    '',
  ];

  autoTable(doc, {
    startY: 57,
    margin: { left: 12, right: 12, bottom: 24 },
    head: [
      [
        '#',
        'Code',
        'Beneficiary Name',
        'Bank Account No.',
        'IFSC Code',
        'Ref No.',
        `Amount (${ccy})`,
        'Status',
      ],
    ],
    body: bodyRows,
    foot: [footRow],
    showFoot: 'lastPage',
    styles: {
      fontSize: 8.5,
      cellPadding: 2.3,
      textColor: [15, 23, 42],
      lineColor: [203, 213, 225],
      lineWidth: 0.2,
    },
    headStyles: {
      fillColor: [238, 242, 246],
      textColor: [15, 31, 53],
      fontStyle: 'bold',
      lineColor: [15, 31, 53],
      lineWidth: 0.3,
    },
    footStyles: {
      fillColor: [241, 245, 249],
      textColor: [15, 31, 53],
      fontStyle: 'bold',
      lineColor: [15, 31, 53],
      lineWidth: 0.3,
    },
    alternateRowStyles: {
      fillColor: [249, 250, 251],
    },
    columnStyles: {
      0: { halign: 'center', cellWidth: 9 },
      1: { halign: 'left', cellWidth: 18 },
      2: { halign: 'left', cellWidth: 42 },
      3: { halign: 'left', cellWidth: 34 },
      4: { halign: 'left', cellWidth: 25 },
      5: { halign: 'left', cellWidth: 23 },
      6: { halign: 'right', cellWidth: 23, fontStyle: 'bold' },
      7: { halign: 'center', cellWidth: 12 },
    },
  });

  const finalY =
    (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 140;
  const pageH = doc.internal.pageSize.getHeight();
  const yPos = finalY + 10 > pageH - 24 ? (doc.addPage(), 22) : finalY + 10;

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text(`Total NEFT Transfer: ${ccy} ${fmtNum(totalNetPaise)}`, 12, yPos);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(`Amount in Words: ${numberToWordsINR(totalNetPaise)}`, 12, yPos + 5);

  doc.setFont('helvetica', 'bold');
  doc.text(`For ${company.name}`, pageW - 12, yPos + 13, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.line(pageW - 58, yPos + 24, pageW - 12, yPos + 24);
  doc.text('Authorised Signatory', pageW - 12, yPos + 28.5, { align: 'right' });

  doc.save(`${sanitizeFileName(company.name)}_Bank_NEFT_${month}.pdf`);
}
