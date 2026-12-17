import { CsvCell, headerKey, readCsv, rupees, toCsv } from '../documents/csv';

/**
 * TDS return data and Form 26AS matching — pure (Spec 3 §8.2).
 *
 * Form 26Q itself is prepared in the government's Return Preparation Utility (RPU) or the
 * CA's software; Books gives its data as two sheets (challans, deductee rows) with the
 * RPU's section codes, so nothing is typed twice.
 */

/** 26Q section codes as the RPU lists them (check them in the RPU before the first return). */
export const SECTION_CODES: Record<string, string> = {
  '193': '193',
  '194': '194',
  '194A': '94A',
  '194C': '94C',
  '194H': '94H',
  '194I(a)': '4IA',
  '194I(b)': '4IB',
  '194J(a)': '4JA',
  '194J(b)': '4JB',
  '194Q': '94Q',
  '194-O': '94O',
  '194R': '94R',
};

export interface ChallanRow {
  id: string;
  section: string;
  bsrCode: string;
  challanDate: string;
  challanSerial: string;
  taxPaise: number;
  surchargePaise: number;
  cessPaise: number;
  interestPaise: number;
  feePaise: number;
  otherPaise: number;
  totalPaise: number;
}

export interface DeducteeRow {
  challanId: string | null;
  section: string;
  pan: string | null;
  deducteeName: string;
  deducteeKind: string;
  txnDate: string;
  basePaise: number;
  rateBp: number;
  tdsPaise: number;
  reason: string;
  certificateNo: string | null;
}

const dmy = (iso: string) => iso.split('-').reverse().join('/');

/** Deductee code: 01 company, 02 anyone else (26Q). */
const deducteeCode = (kind: string) => (kind === 'company' ? '01' : '02');

/** Reason for a lower or no deduction, as 26Q codes it. */
const reasonCode = (reason: string): string =>
  reason === 'lower_certificate'
    ? 'A'
    : reason === 'below_threshold'
      ? 'Y'
      : reason === 'no_pan'
        ? 'C'
        : '';

export interface Form26qProblem {
  level: 'error' | 'warning';
  message: string;
}

export function build26q(input: {
  tan: string | null;
  fy: string;
  quarter: number;
  challans: ChallanRow[];
  deductees: DeducteeRow[];
}): { challansCsv: string; deducteesCsv: string; problems: Form26qProblem[] } {
  const problems: Form26qProblem[] = [];
  if (!input.tan)
    problems.push({ level: 'error', message: 'TAN missing: enter it in TDS settings' });
  const challanNo = new Map(input.challans.map((c, i) => [c.id, i + 1]));
  for (const d of input.deductees.filter((x) => x.tdsPaise > 0 && !x.challanId))
    problems.push({
      level: 'error',
      message: `${d.deducteeName} ${d.section} ${d.txnDate}: TDS not allocated to a challan`,
    });
  for (const d of input.deductees.filter((x) => !x.pan))
    problems.push({
      level: 'warning',
      message: `${d.deducteeName}: PAN missing (deduction at 20% under s.206AA)`,
    });
  for (const c of input.challans) {
    const allocated = input.deductees
      .filter((d) => d.challanId === c.id)
      .reduce((t, d) => t + d.tdsPaise, 0);
    if (allocated > c.taxPaise + c.surchargePaise + c.cessPaise)
      problems.push({
        level: 'error',
        message: `Challan ${c.bsrCode}/${dmy(c.challanDate)}/${c.challanSerial}: deductions allocated (₹${rupees(allocated)}) are more than its tax`,
      });
    if (!SECTION_CODES[c.section])
      problems.push({
        level: 'warning',
        message: `Section ${c.section}: no RPU code known; enter it in the RPU by hand`,
      });
  }
  const challansCsv = toCsv(
    [
      'Sr No',
      'Section code',
      'TDS',
      'Surcharge',
      'Education cess',
      'Interest',
      'Fee',
      'Others',
      'Total',
      'BSR code',
      'Date of deposit',
      'Challan serial',
      'Minor head',
    ],
    input.challans.map((c, i): CsvCell[] => [
      i + 1,
      SECTION_CODES[c.section] ?? c.section,
      rupees(c.taxPaise),
      rupees(c.surchargePaise),
      rupees(c.cessPaise),
      rupees(c.interestPaise),
      rupees(c.feePaise),
      rupees(c.otherPaise),
      rupees(c.totalPaise),
      c.bsrCode,
      dmy(c.challanDate),
      c.challanSerial,
      '200',
    ]),
  );
  const deducteesCsv = toCsv(
    [
      'Challan Sr No',
      'Deductee code',
      'PAN',
      'Name',
      'Section code',
      'Date of payment/credit',
      'Amount paid/credited',
      'TDS',
      'Surcharge',
      'Cess',
      'Total tax deducted',
      'Date of deduction',
      'Rate',
      'Reason for lower/no deduction',
      'Certificate number',
    ],
    input.deductees.map((d): CsvCell[] => [
      d.challanId ? (challanNo.get(d.challanId) ?? '') : '',
      deducteeCode(d.deducteeKind),
      d.pan ?? 'PANNOTAVBL',
      d.deducteeName,
      SECTION_CODES[d.section] ?? d.section,
      dmy(d.txnDate),
      rupees(d.basePaise),
      rupees(d.tdsPaise),
      0,
      0,
      rupees(d.tdsPaise),
      dmy(d.txnDate),
      d.rateBp / 100,
      reasonCode(d.reason),
      d.certificateNo ?? '',
    ]),
  );
  return { challansCsv, deducteesCsv, problems };
}

// ---------------------------------------------------------------- 26AS

export interface Form26asRow {
  deductorName: string;
  deductorTan: string;
  section: string;
  txnDate: string;
  amountPaidPaise: number;
  taxPaise: number;
  bookingStatus: string | null;
  raw: Record<string, string>;
}

const pick = (row: Record<string, string>, ...names: string[]) => {
  for (const n of names) {
    const v = row[headerKey(n)];
    if (v !== undefined && v !== '') return v;
  }
  return '';
};
const amount = (v: string) => Math.round(Number(v.replace(/[,₹\s]/g, '')) * 100);
/** dd-mm-yyyy, dd/mm/yyyy, dd-Mon-yyyy or yyyy-mm-dd → yyyy-mm-dd. */
export function anyDate(v: string): string | null {
  const t = v.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (m) return t;
  m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(t);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(t);
  if (m) {
    const mon = [
      'jan',
      'feb',
      'mar',
      'apr',
      'may',
      'jun',
      'jul',
      'aug',
      'sep',
      'oct',
      'nov',
      'dec',
    ].indexOf(m[2].toLowerCase());
    if (mon >= 0) return `${m[3]}-${String(mon + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  return null;
}

/**
 * Reads the TDS part of Form 26AS or AIS saved as CSV (one row per transaction). Columns are
 * found by name: deductor name, TAN, section, transaction date, amount paid, tax deducted.
 */
export function parse26as(text: string): { rows: Form26asRow[]; problems: string[] } {
  const { rows, problems } = readCsv(text);
  const out: Form26asRow[] = [];
  rows.forEach((r, i) => {
    const tan = pick(r, 'TAN of Deductor', 'TAN', 'Deductor TAN', 'TAN of Collector').toUpperCase();
    const name = pick(r, 'Name of Deductor', 'Deductor Name', 'Name', 'Name of Collector');
    const date = anyDate(
      pick(r, 'Transaction Date', 'Date', 'Date of Payment/Credit', 'Date of Payment'),
    );
    const tax = pick(
      r,
      'TDS Deposited',
      'Tax Deducted',
      'TDS Deducted',
      'TDS',
      'Tax Deducted/Collected',
    );
    if (!tan && !name) return;
    if (!/^[A-Z]{4}[0-9]{5}[A-Z]$/.test(tan) || !date || !tax) {
      problems.push(`Row ${i + 2}: needs a TAN, a transaction date and the tax deducted`);
      return;
    }
    out.push({
      deductorName: name || tan,
      deductorTan: tan,
      section: pick(r, 'Section', 'Section Code').replace(/^94/, '194') || '—',
      txnDate: date,
      amountPaidPaise: amount(
        pick(r, 'Amount Paid / Credited', 'Amount Paid/Credited', 'Amount Paid', 'Amount') || '0',
      ),
      taxPaise: amount(tax),
      bookingStatus: pick(r, 'Status of Booking', 'Booking Status') || null,
      raw: r,
    });
  });
  if (!out.length && !problems.length)
    problems.push(
      'No TDS rows found: save the TDS part of 26AS / AIS as CSV with its column headers',
    );
  return { rows: out, problems };
}

/** Words of a name without legal suffixes, for comparing a 26AS deductor with a customer. */
export function nameKey(name: string): string {
  return name
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, ' ')
    .split(/\s+/)
    .filter(
      (w) =>
        w &&
        ![
          'PVT',
          'PRIVATE',
          'LTD',
          'LIMITED',
          'LLP',
          'THE',
          'M',
          'S',
          'INDIA',
          'CO',
          'COMPANY',
        ].includes(w),
    )
    .join(' ');
}

export interface BooksTds {
  contactId: string;
  name: string;
  /** TAN learnt from an earlier accepted match. */
  tans: string[];
  quarter: number;
  tdsPaise: number;
}

export interface TdsMatch {
  contactId: string | null;
  status: 'matched' | 'mismatch' | 'not_in_books';
  matchedPaise: number;
  note: string | null;
}

/**
 * Matches 26AS rows to TDS receivable in the books, per deductor and quarter: the customer is
 * found by a TAN seen before, else by name. Amounts within ₹1 per quarter match.
 */
export function match26as(
  rows: Array<
    Pick<Form26asRow, 'deductorName' | 'deductorTan' | 'txnDate' | 'taxPaise'> & { quarter: number }
  >,
  books: BooksTds[],
): TdsMatch[] {
  const contactFor = (r: (typeof rows)[number]) => {
    const byTan = books.find((b) => b.tans.includes(r.deductorTan));
    if (byTan) return byTan.contactId;
    const key = nameKey(r.deductorName);
    return books.find((b) => nameKey(b.name) === key)?.contactId ?? null;
  };
  const grouped = new Map<string, number>();
  const contacts = rows.map(contactFor);
  rows.forEach((r, i) => {
    if (!contacts[i]) return;
    const k = `${contacts[i]}|${r.quarter}`;
    grouped.set(k, (grouped.get(k) ?? 0) + r.taxPaise);
  });
  return rows.map((r, i) => {
    const contactId = contacts[i];
    if (!contactId)
      return {
        contactId: null,
        status: 'not_in_books',
        matchedPaise: 0,
        note: 'No customer with this name or TAN',
      };
    const asPerAs = grouped.get(`${contactId}|${r.quarter}`) ?? 0;
    const inBooks = books
      .filter((b) => b.contactId === contactId && b.quarter === r.quarter)
      .reduce((t, b) => t + b.tdsPaise, 0);
    if (Math.abs(asPerAs - inBooks) <= 100)
      return { contactId, status: 'matched', matchedPaise: r.taxPaise, note: null };
    return {
      contactId,
      status: 'mismatch',
      matchedPaise: 0,
      note: `Q${r.quarter}: 26AS ₹${rupees(asPerAs)}, books ₹${rupees(inBooks)}`,
    };
  });
}
