import { BadgeTone } from '../../shared/ui';
import { parseRupees, paiseToInput } from '../../shared/format';
import {
  BankAccount,
  BankAccountInput,
  BankAccountType,
  BankAccountUpdate,
  BankRule,
  BankRuleInput,
  BankTransaction,
  BankTxnStatus,
  BankTxnTab,
  CategoriseInput,
  CsvMapping,
  LoanInput,
  ReconEntry,
  ReconSummary,
  StatementParser,
  Suggestion,
} from './bankingTypes';

/** Labels, form state and checks for the banking screens (same rules as the service). */

export const ACCOUNT_TYPE_LABELS: Record<BankAccountType, string> = {
  current: 'Current account',
  savings: 'Savings account',
  od: 'Overdraft (OD)',
  cash_credit: 'Cash credit (CC)',
  cash: 'Cash in hand',
  credit_card: 'Credit card',
  wallet: 'Wallet',
  gateway_nodal: 'Payment gateway (nodal)',
};

export const PARSER_LABELS: Record<StatementParser, string> = {
  hdfc: 'HDFC Bank (CSV download)',
  icici: 'ICICI Bank (CSV download)',
  generic: 'Other bank (choose the columns)',
};

export const TAB_LABELS: Record<BankTxnTab, string> = {
  uncategorised: 'Uncategorised',
  matched: 'Matched',
  categorised: 'Categorised',
  transfer: 'Transfers',
  excluded: 'Excluded',
  all: 'All',
};
export const TABS: BankTxnTab[] = [
  'uncategorised',
  'matched',
  'categorised',
  'transfer',
  'excluded',
  'all',
];

export const STATUS_TONES: Record<BankTxnStatus, BadgeTone> = {
  uncategorised: 'warning',
  matched: 'success',
  categorised: 'success',
  transfer: 'info',
  excluded: 'neutral',
};

export const SUGGESTION_LABELS: Record<Suggestion['kind'], string> = {
  entry: 'Already in the books',
  invoice: 'Customer invoice',
  bill: 'Vendor bill',
  transfer: 'Transfer',
  loan_emi: 'Loan EMI',
  rule: 'Rule',
};

export const DOCUMENT_LINKS: Record<string, { label: string; path: string }> = {
  payment_received: { label: 'Payment received', path: '/accounting/payments-received/' },
  payment_made: { label: 'Payment made', path: '/accounting/payments-made/' },
  expense: { label: 'Expense', path: '/accounting/expenses/' },
};

/** 1.0 exact reference; 0.9 a rule; 0.8 amount with date or name; 0.5 amount only. */
export function confidenceLabel(confidence: number): { text: string; tone: BadgeTone } {
  if (confidence >= 1) return { text: 'Exact match', tone: 'success' };
  if (confidence >= 0.9) return { text: 'Rule', tone: 'info' };
  if (confidence >= 0.8) return { text: 'Likely', tone: 'info' };
  return { text: 'Amount only', tone: 'neutral' };
}

export const isCard = (type: BankAccountType) => type === 'credit_card';
export const moneyIn = (t: Pick<BankTransaction, 'creditPaise'>) => t.creditPaise > 0;
export const lineAmount = (t: Pick<BankTransaction, 'creditPaise' | 'debitPaise'>) =>
  t.creditPaise || t.debitPaise;

/** Rupees that may be negative ("-1,250.50"); null when not an amount. */
export function parseSignedRupees(text: string): number | null {
  const t = text.trim();
  const negative = t.startsWith('-');
  const value = parseRupees(negative ? t.slice(1) : t);
  if (value === null) return null;
  return negative ? -value : value;
}
export const signedToInput = (paise: number) =>
  paise < 0 ? `-${paiseToInput(-paise)}` : paiseToInput(paise);

/** "2026-04-10" + 3 → "2026-04-13" (calendar days, no time zone shift). */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** An unpaid invoice or bill a bank line can pay. */
export interface OpenDoc {
  id: string;
  number: string;
  date: string;
  dueDate: string;
  balancePaise: number;
}

/** Same rule as the service: oldest due first, then document date, then number. */
export function allocateOldestFirst(docs: OpenDoc[], amountPaise: number): Record<string, number> {
  const sorted = [...docs].sort(
    (a, b) =>
      a.dueDate.localeCompare(b.dueDate) ||
      a.date.localeCompare(b.date) ||
      a.number.localeCompare(b.number),
  );
  const out: Record<string, number> = {};
  let left = amountPaise;
  for (const d of sorted) {
    if (left <= 0) break;
    const take = Math.min(left, d.balancePaise);
    if (take > 0) out[d.id] = take;
    left -= take;
  }
  return out;
}

// ---------- bank account form

export const MAPPING_FIELDS: Array<{ key: keyof CsvMapping; label: string; hint?: string }> = [
  { key: 'date', label: 'Date column', hint: 'Required' },
  { key: 'narration', label: 'Narration / description column', hint: 'Required' },
  { key: 'reference', label: 'Reference / cheque no. column' },
  { key: 'valueDate', label: 'Value date column' },
  { key: 'debit', label: 'Withdrawal (debit) column' },
  { key: 'credit', label: 'Deposit (credit) column' },
  { key: 'amount', label: 'Single amount column', hint: 'Instead of debit and credit' },
  { key: 'drCr', label: 'Dr/Cr column', hint: 'With a single amount column' },
  { key: 'balance', label: 'Balance column' },
];
/** Whether any column of the statement was named (the mapping can also be given at import). */
export const hasMapping = (m: Record<keyof CsvMapping, string>) =>
  MAPPING_FIELDS.some((f) => m[f.key].trim());

export const DATE_FORMATS = [
  'dd/mm/yyyy',
  'dd/mm/yy',
  'dd-mm-yyyy',
  'yyyy-mm-dd',
  'mm/dd/yyyy',
  'dd-mmm-yyyy',
  'dd mmm yyyy',
];

export interface AccountFormState {
  name: string;
  type: BankAccountType;
  bankName: string;
  accountNoLast4: string;
  ifsc: string;
  linkExisting: boolean;
  accountId: string;
  statementParser: StatementParser;
  mapping: Record<keyof CsvMapping, string>;
  openingBalance: string;
  openingDate: string;
  isActive: boolean;
}

const blankMapping = (): Record<keyof CsvMapping, string> => ({
  date: '',
  narration: '',
  valueDate: '',
  reference: '',
  debit: '',
  credit: '',
  amount: '',
  drCr: '',
  balance: '',
  dateFormat: 'dd/mm/yyyy',
});

export function blankAccountForm(openingDate: string): AccountFormState {
  return {
    name: '',
    type: 'current',
    bankName: '',
    accountNoLast4: '',
    ifsc: '',
    linkExisting: false,
    accountId: '',
    statementParser: 'generic',
    mapping: blankMapping(),
    openingBalance: '',
    openingDate,
    isActive: true,
  };
}

export function accountToForm(a: BankAccount, openingDate: string): AccountFormState {
  return {
    name: a.name,
    type: a.type,
    bankName: a.bankName ?? '',
    accountNoLast4: a.accountNoLast4 ?? '',
    ifsc: a.ifsc ?? '',
    linkExisting: false,
    accountId: a.accountId,
    statementParser: a.statementParser,
    mapping: { ...blankMapping(), ...(a.csvMapping ?? {}) } as Record<keyof CsvMapping, string>,
    openingBalance: a.openingDate ? signedToInput(a.openingBalancePaise) : '',
    openingDate: a.openingDate ?? openingDate,
    isActive: a.isActive,
  };
}

/** Bank names suggest the statement layout ("HDFC Bank" → HDFC). */
export function parserForBank(bankName: string): StatementParser | null {
  const name = bankName.toLowerCase();
  if (name.includes('hdfc')) return 'hdfc';
  if (name.includes('icici')) return 'icici';
  return null;
}

export function mappingProblems(m: Record<keyof CsvMapping, string>): string[] {
  const problems: string[] = [];
  if (!m.date.trim()) problems.push('Name the date column of the statement');
  if (!m.narration.trim()) problems.push('Name the narration column of the statement');
  const split = !!(m.debit.trim() || m.credit.trim());
  if (!split && !m.amount.trim())
    problems.push('Name the debit and credit columns, or a single amount column');
  if (split && !(m.debit.trim() && m.credit.trim()))
    problems.push('Name both the debit and the credit column');
  return problems;
}

export function mappingInput(m: Record<keyof CsvMapping, string>): CsvMapping {
  const out: Partial<CsvMapping> = {};
  for (const [key, value] of Object.entries(m) as Array<[keyof CsvMapping, string]>)
    if (value.trim()) out[key] = value.trim();
  return out as CsvMapping;
}

export function buildAccount(
  form: AccountFormState,
  existing?: BankAccount,
): { input?: BankAccountInput | BankAccountUpdate; problems: string[] } {
  const problems: string[] = [];
  if (!form.name.trim()) problems.push('Give the account a name');
  const last4 = form.accountNoLast4.trim();
  if (last4 && !/^\d{4}$/.test(last4))
    problems.push('Account number: enter only its last 4 digits');
  const ifsc = form.ifsc.trim().toUpperCase();
  if (ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc))
    problems.push('IFSC must look like HDFC0001234');
  if (!existing && (form.linkExisting || form.type === 'gateway_nodal') && !form.accountId)
    problems.push(
      form.type === 'gateway_nodal'
        ? 'Choose the gateway account in the chart (e.g. 1231 Razorpay)'
        : 'Choose the existing account in the chart',
    );
  if (form.statementParser === 'generic' && hasMapping(form.mapping))
    problems.push(...mappingProblems(form.mapping));
  const openingLocked = !!existing?.openingDate;
  let opening: number | null = 0;
  if (!openingLocked && form.openingBalance.trim()) {
    opening = parseSignedRupees(form.openingBalance);
    if (opening === null) problems.push('Opening balance must be an amount, e.g. 5,00,000');
    if (!form.openingDate) problems.push('Give the date of the opening balance');
  }
  if (problems.length) return { problems };
  const mapped = hasMapping(form.mapping) ? mappingInput(form.mapping) : undefined;
  const common = {
    name: form.name.trim(),
    bankName: form.bankName.trim() || undefined,
    accountNoLast4: last4 || undefined,
    ifsc: ifsc || undefined,
    statementParser: form.statementParser,
    csvMapping: form.statementParser === 'generic' ? mapped : undefined,
  };
  const withOpening =
    !openingLocked && form.openingBalance.trim()
      ? { openingBalancePaise: opening!, openingDate: form.openingDate }
      : {};
  if (existing)
    return {
      problems,
      input: {
        version: existing.version,
        ...common,
        bankName: common.bankName ?? null,
        accountNoLast4: common.accountNoLast4 ?? null,
        ifsc: common.ifsc ?? null,
        csvMapping: form.statementParser === 'generic' ? (mapped ?? null) : null,
        isActive: form.isActive,
        ...withOpening,
      },
    };
  return {
    problems,
    input: {
      ...common,
      type: form.type,
      accountId:
        form.linkExisting || form.type === 'gateway_nodal'
          ? form.accountId || undefined
          : undefined,
      ...withOpening,
    },
  };
}

// ---------- categorise (split)

export interface SplitRow {
  accountId: string;
  amount: string;
  description: string;
  taxCode: string;
  itcBlocked: boolean;
}
export const blankSplit = (amountPaise = 0): SplitRow => ({
  accountId: '',
  amount: paiseToInput(amountPaise),
  description: '',
  taxCode: '',
  itcBlocked: false,
});

export function splitLeft(rows: SplitRow[], totalPaise: number): number {
  return totalPaise - rows.reduce((sum, r) => sum + (parseRupees(r.amount) ?? 0), 0);
}

export function buildCategorise(
  rows: SplitRow[],
  totalPaise: number,
  isMoneyIn: boolean,
  contactId: string,
  notes: string,
): { input?: CategoriseInput; problems: string[] } {
  const problems: string[] = [];
  const lines = rows.map((r, i) => {
    const amount = parseRupees(r.amount);
    if (!r.accountId) problems.push(`Line ${i + 1}: choose an account`);
    if (!amount) problems.push(`Line ${i + 1}: enter an amount`);
    if (r.taxCode && isMoneyIn)
      problems.push(`Line ${i + 1}: GST on money received belongs on an invoice`);
    return {
      accountId: r.accountId,
      amountPaise: amount ?? 0,
      description: r.description.trim() || undefined,
      taxCode: r.taxCode || undefined,
      isService: r.taxCode ? true : undefined,
      itcBlocked: r.taxCode ? r.itcBlocked : undefined,
    };
  });
  const left = splitLeft(rows, totalPaise);
  if (!problems.length && left !== 0)
    problems.push(
      left > 0
        ? `₹${paiseToInput(left)} of the line is not allocated yet`
        : `The lines are ₹${paiseToInput(-left)} more than the bank line`,
    );
  if (problems.length) return { problems };
  return {
    problems,
    input: { lines, contactId: contactId || undefined, notes: notes.trim() || undefined },
  };
}

// ---------- rules

export interface RuleFormState {
  name: string;
  bankAccountId: string;
  direction: 'any' | 'debit' | 'credit';
  words: string;
  pattern: string;
  min: string;
  max: string;
  kind: 'categorise' | 'transfer';
  accountId: string;
  contactId: string;
  taxCode: string;
  toBankAccountId: string;
  priority: string;
  isActive: boolean;
}

export const blankRule = (): RuleFormState => ({
  name: '',
  bankAccountId: '',
  direction: 'debit',
  words: '',
  pattern: '',
  min: '',
  max: '',
  kind: 'categorise',
  accountId: '',
  contactId: '',
  taxCode: '',
  toBankAccountId: '',
  priority: '100',
  isActive: true,
});

export function ruleToForm(r: BankRule): RuleFormState {
  return {
    name: r.name,
    bankAccountId: r.bankAccountId ?? '',
    direction: r.direction,
    words: (r.conditions.narrationContains ?? []).join(', '),
    pattern: r.conditions.narrationPattern ?? '',
    min: r.conditions.minPaise ? paiseToInput(r.conditions.minPaise) : '',
    max: r.conditions.maxPaise ? paiseToInput(r.conditions.maxPaise) : '',
    kind: r.action.kind === 'transfer' ? 'transfer' : 'categorise',
    accountId: r.action.kind === 'categorise' ? r.action.accountId : '',
    contactId: r.action.kind === 'categorise' ? (r.action.contactId ?? '') : '',
    taxCode: r.action.kind === 'categorise' ? (r.action.taxCode ?? '') : '',
    toBankAccountId: r.action.kind === 'transfer' ? r.action.toBankAccountId : '',
    priority: String(r.priority),
    isActive: r.isActive,
  };
}

export function buildRule(form: RuleFormState): { input?: BankRuleInput; problems: string[] } {
  const problems: string[] = [];
  if (!form.name.trim()) problems.push('Give the rule a name');
  const words = form.words
    .split(',')
    .map((w) => w.trim())
    .filter(Boolean);
  const pattern = form.pattern.trim();
  if (pattern) {
    try {
      new RegExp(pattern, 'i');
    } catch {
      problems.push('The narration pattern is not a valid regular expression');
    }
  }
  const min = form.min.trim() ? parseRupees(form.min) : undefined;
  const max = form.max.trim() ? parseRupees(form.max) : undefined;
  if (min === null || max === null) problems.push('Amounts must be in rupees, e.g. 50,000');
  if (min && max && min > max) problems.push('The lowest amount is more than the highest');
  if (!words.length && !pattern)
    problems.push(
      'Give words the narration contains (or a pattern), so the rule cannot match every line',
    );
  if (form.kind === 'categorise' && !form.accountId) problems.push('Choose the account');
  if (form.kind === 'transfer' && !form.toBankAccountId)
    problems.push('Choose the other bank account');
  if (form.kind === 'transfer' && form.toBankAccountId === form.bankAccountId)
    problems.push('A transfer needs two different accounts');
  const priority = Number(form.priority);
  if (!Number.isInteger(priority) || priority < 1 || priority > 10000)
    problems.push('Priority is a whole number from 1 to 10000 (lower runs first)');
  if (problems.length) return { problems };
  return {
    problems,
    input: {
      name: form.name.trim(),
      bankAccountId: form.bankAccountId || null,
      direction: form.direction,
      priority,
      isActive: form.isActive,
      conditions: {
        narrationContains: words.length ? words : undefined,
        narrationPattern: pattern || undefined,
        minPaise: min || undefined,
        maxPaise: max || undefined,
      },
      action:
        form.kind === 'transfer'
          ? { kind: 'transfer', toBankAccountId: form.toBankAccountId }
          : {
              kind: 'categorise',
              accountId: form.accountId,
              contactId: form.contactId || undefined,
              taxCode: form.taxCode || undefined,
            },
    },
  };
}

/** "Narration contains RENT · money out · ₹40,000–₹60,000" */
export function describeConditions(r: BankRule): string {
  const parts: string[] = [];
  if (r.conditions.narrationContains?.length)
    parts.push(`Narration contains ${r.conditions.narrationContains.join(' or ')}`);
  if (r.conditions.narrationPattern) parts.push(`matches /${r.conditions.narrationPattern}/`);
  if (r.direction !== 'any') parts.push(r.direction === 'debit' ? 'money out' : 'money in');
  const { minPaise: min, maxPaise: max } = r.conditions;
  if (min && max) parts.push(`₹${paiseToInput(min)} to ₹${paiseToInput(max)}`);
  else if (min) parts.push(`at least ₹${paiseToInput(min)}`);
  else if (max) parts.push(`up to ₹${paiseToInput(max)}`);
  return parts.join(' · ');
}

// ---------- reconciliation (live, before saving the ticks)

export function liveSummary(
  openingPaise: number,
  entries: Array<Pick<ReconEntry, 'amountPaise' | 'journalLineId'>>,
  ticked: Set<string>,
  statementClosingPaise: number,
): ReconSummary {
  let cleared = openingPaise;
  let books = openingPaise;
  let inPaise = 0;
  let outPaise = 0;
  for (const e of entries) {
    books += e.amountPaise;
    if (ticked.has(e.journalLineId)) cleared += e.amountPaise;
    else if (e.amountPaise > 0) inPaise += e.amountPaise;
    else outPaise += -e.amountPaise;
  }
  return {
    openingPaise,
    clearedPaise: cleared,
    differencePaise: statementClosingPaise - cleared,
    unclearedInPaise: inPaise,
    unclearedOutPaise: outPaise,
    booksClosingPaise: books,
  };
}

// ---------- loans

export interface LoanFormState {
  name: string;
  lender: string;
  principal: string;
  rate: string;
  tenure: string;
  firstEmiDate: string;
  emi: string;
  bankAccountId: string;
  recordDisbursement: boolean;
  disbursedOn: string;
  notes: string;
}

export const blankLoan = (firstEmiDate: string): LoanFormState => ({
  name: '',
  lender: '',
  principal: '',
  rate: '',
  tenure: '',
  firstEmiDate,
  emi: '',
  bankAccountId: '',
  recordDisbursement: false,
  disbursedOn: '',
  notes: '',
});

/** "10.5" → 1050 basis points; null when not a rate from 0 to 100 with two decimals. */
export function percentToBp(text: string): number | null {
  const t = text.trim();
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(t)) return null;
  const bp = Math.round(Number(t) * 100);
  return bp <= 10000 ? bp : null;
}

export function buildLoan(form: LoanFormState): { input?: LoanInput; problems: string[] } {
  const problems: string[] = [];
  const principal = parseRupees(form.principal);
  const rate = percentToBp(form.rate);
  const tenure = Number(form.tenure);
  const emi = form.emi.trim() ? parseRupees(form.emi) : undefined;
  if (!form.name.trim()) problems.push('Give the loan a name');
  if (!principal) problems.push('Enter the loan amount');
  if (rate === null) problems.push('Interest rate must be a percentage, e.g. 10.5');
  if (!Number.isInteger(tenure) || tenure < 1 || tenure > 600)
    problems.push('Tenure is the number of monthly EMIs (1 to 600)');
  if (!form.firstEmiDate) problems.push('Give the date of the first EMI');
  if (emi === null || emi === 0) problems.push('EMI must be an amount, or leave it empty');
  if (form.recordDisbursement) {
    if (!form.bankAccountId) problems.push('Choose the bank account the loan was paid into');
    if (!form.disbursedOn) problems.push('Give the date the loan was received');
    else if (form.firstEmiDate && form.disbursedOn > form.firstEmiDate)
      problems.push('The first EMI cannot be before the loan was received');
  }
  if (problems.length) return { problems };
  return {
    problems,
    input: {
      name: form.name.trim(),
      lender: form.lender.trim() || undefined,
      principalPaise: principal!,
      annualRateBp: rate!,
      tenureMonths: tenure,
      firstEmiDate: form.firstEmiDate,
      emiPaise: emi ?? undefined,
      bankAccountId: form.bankAccountId || undefined,
      disbursedOn: form.recordDisbursement ? form.disbursedOn : undefined,
      notes: form.notes.trim() || undefined,
    },
  };
}
