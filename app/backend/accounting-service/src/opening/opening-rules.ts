/**
 * Opening balances (Spec 3 §11 "Opening balances"), pure parts: the CSV template, reading it,
 * and what a batch posts. The trial balance of the day the books start, customer and vendor
 * balances bill by bill (each becomes an open invoice or bill that can be paid later),
 * checked so debits equal credits, posted as one opening journal. A later batch never
 * overwrites: it posts only the difference (a correction journal).
 */

export const OPENING_CSV_HEADER = [
  'Account code',
  'Account name',
  'Debit',
  'Credit',
  'Customer or vendor',
  'Document no',
  'Document date',
  'Due date',
  'Description',
] as const;

/** The template users download: the header and three example rows. */
export function openingTemplate(): string {
  return [
    OPENING_CSV_HEADER.join(','),
    '1100,Bank accounts,250000.00,,,,,,HDFC current account',
    '1200,Accounts receivable,11800.00,,Acme Retail Pvt Ltd,INV-2425-0412,2025-03-18,2025-04-17,',
    '3000,Share capital,,261800.00,,,,,',
  ].join('\r\n');
}

export interface OpeningCsvRow {
  row: number;
  accountCode: string;
  accountName: string;
  debitPaise: number;
  creditPaise: number;
  party: string;
  docNo: string;
  docDate: string;
  dueDate: string;
  description: string;
}

/** "1,23,456.78", "₹ 500", "(200.00)" → paise; blank → 0; null when not a number. */
export function rupeesToPaise(text: string): number | null {
  let t = (text ?? '').replace(/[₹,\s]/g, '').replace(/^Rs\.?/i, '');
  if (!t) return 0;
  let negative = false;
  if (/^\(.*\)$/.test(t)) {
    negative = true;
    t = t.slice(1, -1);
  }
  if (t.startsWith('-')) {
    negative = !negative;
    t = t.slice(1);
  }
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const [whole, frac = ''] = t.split('.');
  const paise = Number(whole) * 100 + Number((frac + '00').slice(0, 2));
  return negative ? -paise : paise;
}

/** Dates as 2025-03-18, 18-03-2025, 18/03/2025 or 18-Mar-2025 → ISO; null when unreadable. */
export function readDate(text: string): string | null {
  const t = (text ?? '').trim();
  if (!t) return null;
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (m) return valid(m[1], m[2], m[3]);
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(t);
  if (m) return valid(m[3], m[2].padStart(2, '0'), m[1].padStart(2, '0'));
  m = /^(\d{1,2})[- ]([A-Za-z]{3})[a-z]*[- ](\d{2,4})$/.exec(t);
  if (m) {
    const month = MONTHS.indexOf(m[2].toLowerCase()) + 1;
    if (!month) return null;
    const year = m[3].length === 2 ? `20${m[3]}` : m[3];
    return valid(year, String(month).padStart(2, '0'), m[1].padStart(2, '0'));
  }
  m = /^(\d{4})(\d{2})(\d{2})$/.exec(t);
  if (m) return valid(m[1], m[2], m[3]);
  return null;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function valid(y: string, mo: string, d: string): string | null {
  const iso = `${y}-${mo}-${d}`;
  const parsed = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== iso ? null : iso;
}

/** Splits CSV text (quotes, doubled quotes, CRLF, a leading BOM). */
export function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const s = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim()));
}

/** Reads the opening CSV; problems name the row so they can be fixed in the sheet. */
export function parseOpeningCsv(text: string): { rows: OpeningCsvRow[]; problems: string[] } {
  const all = csvRows(text);
  const problems: string[] = [];
  if (!all.length) return { rows: [], problems: ['The file is empty'] };
  const header = all[0].map((h) => h.trim().toLowerCase());
  const col = (name: string) => header.indexOf(name.toLowerCase());
  const at = {
    code: col('Account code'),
    name: col('Account name'),
    debit: col('Debit'),
    credit: col('Credit'),
    party: col('Customer or vendor'),
    docNo: col('Document no'),
    docDate: col('Document date'),
    dueDate: col('Due date'),
    description: col('Description'),
  };
  if (at.debit < 0 || at.credit < 0 || (at.code < 0 && at.name < 0))
    return {
      rows: [],
      problems: [
        'Use the template: the first row needs Account code (or Account name), Debit and Credit',
      ],
    };
  const get = (r: string[], i: number) => (i >= 0 ? (r[i] ?? '').trim() : '');
  const rows: OpeningCsvRow[] = [];
  all.slice(1).forEach((r, index) => {
    const row = index + 2;
    const debit = rupeesToPaise(get(r, at.debit));
    const credit = rupeesToPaise(get(r, at.credit));
    if (debit === null || credit === null) {
      problems.push(`Row ${row}: the amount is not a number`);
      return;
    }
    // A negative debit is a credit, and the other way round.
    const d = (debit > 0 ? debit : 0) + (credit < 0 ? -credit : 0);
    const c = (credit > 0 ? credit : 0) + (debit < 0 ? -debit : 0);
    if (d && c) {
      problems.push(`Row ${row}: put the amount in Debit or in Credit, not both`);
      return;
    }
    if (!d && !c) return; // zero balances are left out
    const docDate = get(r, at.docDate);
    const dueDate = get(r, at.dueDate);
    if (docDate && !readDate(docDate))
      problems.push(`Row ${row}: document date "${docDate}" is not a date`);
    if (dueDate && !readDate(dueDate))
      problems.push(`Row ${row}: due date "${dueDate}" is not a date`);
    rows.push({
      row,
      accountCode: get(r, at.code),
      accountName: get(r, at.name),
      debitPaise: d,
      creditPaise: c,
      party: get(r, at.party),
      docNo: get(r, at.docNo),
      docDate: readDate(docDate) ?? '',
      dueDate: readDate(dueDate) ?? '',
      description: get(r, at.description),
    });
  });
  return { rows, problems };
}

export interface DesiredLine {
  accountId: string;
  partyId: string | null;
  /** Debit positive. */
  netPaise: number;
  doc: { kind: 'invoice' | 'bill'; no: string } | null;
}

export interface PostedOpening {
  accountId: string;
  partyId: string | null;
  netPaise: number;
}

export interface ExistingDoc {
  kind: 'invoice' | 'bill';
  partyId: string;
  no: string;
  /** Debit positive (invoice +, bill −). */
  netPaise: number;
}

export interface OpeningPlan {
  /** Plain lines: the change per account and party. */
  lines: Array<{ accountId: string; partyId: string | null; netPaise: number }>;
  /** Invoices and bills to create (new document numbers). */
  newDocs: DesiredLine[];
  problems: string[];
}

const key = (accountId: string, partyId: string | null) => `${accountId}|${partyId ?? ''}`;

/**
 * What a batch posts: for documents, the ones not opened before (same party and number);
 * for everything else, the difference from what opening journals already posted. A batch
 * that only repeats what is posted gives an empty plan.
 */
export function planOpening(
  desired: DesiredLine[],
  posted: PostedOpening[],
  existingDocs: ExistingDoc[],
): OpeningPlan {
  const problems: string[] = [];
  const want = new Map<string, number>();
  const have = new Map<string, number>();
  for (const d of desired)
    want.set(
      key(d.accountId, d.partyId),
      (want.get(key(d.accountId, d.partyId)) ?? 0) + d.netPaise,
    );
  for (const p of posted)
    have.set(
      key(p.accountId, p.partyId),
      (have.get(key(p.accountId, p.partyId)) ?? 0) + p.netPaise,
    );
  const debit = desired.reduce((t, d) => t + Math.max(d.netPaise, 0), 0);
  const credit = desired.reduce((t, d) => t + Math.max(-d.netPaise, 0), 0);
  if (debit !== credit)
    problems.push(
      `Debits ₹${rupees(debit)} and credits ₹${rupees(credit)} differ by ₹${rupees(Math.abs(debit - credit))}. Fix the balances, or put the difference on Opening balance adjustments (3200) if that is intended.`,
    );
  const docKeys = new Set<string>();
  const newDocs: DesiredLine[] = [];
  const docAccounts = new Set<string>();
  for (const d of desired.filter((x) => x.doc)) {
    docAccounts.add(key(d.accountId, d.partyId));
    const id = `${d.doc!.kind}|${d.partyId}|${d.doc!.no.toLowerCase()}`;
    if (docKeys.has(id)) {
      problems.push(`${d.doc!.no} appears twice for the same party`);
      continue;
    }
    docKeys.add(id);
    const existing = existingDocs.find(
      (e) =>
        e.kind === d.doc!.kind &&
        e.partyId === d.partyId &&
        e.no.toLowerCase() === d.doc!.no.toLowerCase(),
    );
    if (!existing) newDocs.push(d);
    else if (existing.netPaise !== d.netPaise)
      problems.push(
        `${d.doc!.no} was opened before with ₹${rupees(Math.abs(existing.netPaise))}; a correction cannot change an opening document. Void it and open it again.`,
      );
  }
  const lines: OpeningPlan['lines'] = [];
  for (const k of new Set([...want.keys(), ...have.keys()])) {
    const [accountId, party] = k.split('|');
    const change = (want.get(k) ?? 0) - (have.get(k) ?? 0);
    if (docAccounts.has(k)) {
      const added = newDocs
        .filter((d) => key(d.accountId, d.partyId) === k)
        .reduce((t, d) => t + d.netPaise, 0);
      if (added !== change)
        problems.push(
          `The documents of one customer or vendor add up to ₹${rupees(Math.abs(want.get(k) ?? 0))} while openings already posted hold ₹${rupees(Math.abs(have.get(k) ?? 0))}: list every open document, old and new.`,
        );
      continue;
    }
    if (change) lines.push({ accountId, partyId: party || null, netPaise: change });
  }
  return { lines, newDocs, problems };
}

function rupees(paise: number): string {
  return (paise / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}
