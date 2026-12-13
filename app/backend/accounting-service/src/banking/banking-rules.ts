import { BankRule, BankTransaction, RuleConditions } from './banking.entities';

/**
 * Banking rules without the database (Spec 3 §7 "Matching", §14 "Bank matching confidence").
 * Amounts are signed as the bank sees them: money in positive, money out negative.
 */

export const signedAmount = (t: Pick<BankTransaction, 'creditPaise' | 'debitPaise'>) =>
  t.creditPaise - t.debitPaise;

export interface MatchSettings {
  amountTolerancePaise: number;
  dateWindowDays: number;
}

export const DEFAULT_MATCH_SETTINGS: MatchSettings = {
  amountTolerancePaise: 200,
  dateWindowDays: 3,
};

// ---------------------------------------------------------------- rules

/** Does a rule's direction and conditions fit this bank line? */
export function ruleMatches(
  rule: Pick<BankRule, 'direction' | 'conditions' | 'bankAccountId' | 'isActive'>,
  txn: Pick<BankTransaction, 'narration' | 'debitPaise' | 'creditPaise' | 'bankAccountId'>,
): boolean {
  if (!rule.isActive) return false;
  if (rule.bankAccountId && rule.bankAccountId !== txn.bankAccountId) return false;
  const isDebit = txn.debitPaise > 0;
  if (rule.direction === 'debit' && !isDebit) return false;
  if (rule.direction === 'credit' && isDebit) return false;
  const c: RuleConditions = rule.conditions ?? {};
  const amount = Math.abs(signedAmount(txn));
  if (c.minPaise !== undefined && amount < c.minPaise) return false;
  if (c.maxPaise !== undefined && amount > c.maxPaise) return false;
  const narration = txn.narration.toLowerCase();
  const words = (c.narrationContains ?? []).map((w) => w.trim().toLowerCase()).filter(Boolean);
  if (words.length && !words.some((w) => narration.includes(w))) return false;
  if (c.narrationPattern) {
    try {
      if (!new RegExp(c.narrationPattern, 'i').test(txn.narration)) return false;
    } catch {
      return false;
    }
  }
  // A rule must say something: an empty rule would catch every line.
  return (
    words.length > 0 || !!c.narrationPattern || c.minPaise !== undefined || c.maxPaise !== undefined
  );
}

/** The first matching rule by priority (lower number first), then by name. */
export function firstRule<
  R extends Pick<
    BankRule,
    'direction' | 'conditions' | 'bankAccountId' | 'isActive' | 'priority' | 'name'
  >,
>(
  rules: R[],
  txn: Pick<BankTransaction, 'narration' | 'debitPaise' | 'creditPaise' | 'bankAccountId'>,
): R | null {
  const ordered = [...rules].sort(
    (a, b) => a.priority - b.priority || a.name.localeCompare(b.name),
  );
  return ordered.find((r) => ruleMatches(r, txn)) ?? null;
}

/** A pattern the user typed must compile (checked on save). */
export function checkPattern(pattern: string | undefined): string | null {
  if (!pattern) return null;
  try {
    new RegExp(pattern, 'i');
    return null;
  } catch {
    return 'The narration pattern is not a valid regular expression';
  }
}

// ---------------------------------------------------------------- matching

export interface EntryCandidate {
  kind: 'entry';
  journalLineId: string;
  journalId: string;
  journalNo: string | null;
  date: string;
  /** Signed as the bank sees it (a debit on the bank's ledger account is money in). */
  amountPaise: number;
  reference: string | null;
  label: string;
}

export interface DocumentCandidate {
  kind: 'invoice' | 'bill';
  id: string;
  number: string;
  contactId: string;
  contactName: string;
  date: string;
  balancePaise: number;
}

export interface TransferCandidate {
  kind: 'transfer';
  bankTransactionId: string;
  bankAccountId: string;
  bankAccountName: string;
  date: string;
  /** Signed for the other account (opposite sign of this line). */
  amountPaise: number;
  reference: string | null;
}

export interface EmiCandidate {
  kind: 'loan_emi';
  loanId: string;
  loanName: string;
  installmentNo: number;
  dueDate: string;
  emiPaise: number;
}

export type Candidate = EntryCandidate | DocumentCandidate | TransferCandidate | EmiCandidate;

export interface Suggestion {
  kind: 'entry' | 'invoice' | 'bill' | 'transfer' | 'loan_emi' | 'rule';
  /** 1.0 exact reference; 0.8 amount and date in window; 0.5 amount only (Spec 3 §14). */
  confidence: number;
  label: string;
  /** What confirming would use: journal line ids, document ids, a bank line, an installment. */
  targets: Array<{ id: string; amountPaise: number; label: string }>;
  contactId?: string;
  loanId?: string;
  ruleId?: string;
  /** Transfer: the other own account (its line is the target). */
  bankAccountId?: string;
}

const days = (a: string, b: string) =>
  Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;

const compact = (s: string | null | undefined) => (s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** A reference of 4+ characters appearing in the bank line's reference or narration. */
export function referenceHit(
  txn: Pick<BankTransaction, 'reference' | 'narration'>,
  ...refs: Array<string | null | undefined>
): boolean {
  const haystack = compact(txn.reference) + '|' + compact(txn.narration);
  return refs.some((r) => {
    const needle = compact(r);
    return needle.length >= 4 && haystack.includes(needle);
  });
}

const STOP = new Set([
  'private',
  'limited',
  'pvt',
  'ltd',
  'india',
  'the',
  'and',
  'llp',
  'company',
  'enterprises',
  'traders',
]);

/** A distinctive word (4+ letters) of the contact's name appears in the narration. */
export function nameHit(narration: string, name: string): boolean {
  const text = narration.toLowerCase();
  return name
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 4 && !STOP.has(w))
    .some((w) => text.includes(w));
}

/**
 * Suggestions for one bank line, best first (at most `limit`). Book entries on the bank
 * account, open invoices or bills (one, or all of one contact's when they add up), the
 * opposite line in another own account (transfer), a loan EMI due.
 */
export function suggest(
  txn: Pick<BankTransaction, 'txnDate' | 'debitPaise' | 'creditPaise' | 'reference' | 'narration'>,
  candidates: Candidate[],
  settings: MatchSettings,
  limit = 5,
): Suggestion[] {
  const amount = signedAmount(txn);
  const abs = Math.abs(amount);
  const near = (x: number) => Math.abs(x - abs) <= settings.amountTolerancePaise;
  const inWindow = (date: string) => days(date, txn.txnDate) <= settings.dateWindowDays;
  const out: Suggestion[] = [];

  for (const c of candidates) {
    if (c.kind === 'entry') {
      if (Math.sign(c.amountPaise) !== Math.sign(amount) || !near(Math.abs(c.amountPaise)))
        continue;
      const exact = Math.abs(c.amountPaise) === abs;
      const confidence =
        exact && referenceHit(txn, c.reference, c.journalNo)
          ? 1
          : inWindow(c.date)
            ? 0.8
            : exact
              ? 0.5
              : 0;
      if (confidence)
        out.push({
          kind: 'entry',
          confidence,
          label: c.label,
          targets: [{ id: c.journalLineId, amountPaise: c.amountPaise, label: c.label }],
        });
    } else if (c.kind === 'transfer') {
      if (Math.sign(c.amountPaise) === Math.sign(amount) || Math.abs(c.amountPaise) !== abs)
        continue;
      const confidence =
        c.reference && referenceHit(txn, c.reference) ? 1 : inWindow(c.date) ? 0.8 : 0;
      if (confidence)
        out.push({
          kind: 'transfer',
          confidence,
          label: `Transfer with ${c.bankAccountName} (${c.date})`,
          targets: [
            { id: c.bankTransactionId, amountPaise: c.amountPaise, label: c.bankAccountName },
          ],
          bankAccountId: c.bankAccountId,
        });
    } else if (c.kind === 'loan_emi') {
      if (amount >= 0 || !near(c.emiPaise)) continue;
      const confidence = inWindow(c.dueDate) ? 0.8 : 0.5;
      out.push({
        kind: 'loan_emi',
        confidence,
        label: `EMI ${c.installmentNo} of ${c.loanName} (due ${c.dueDate})`,
        targets: [{ id: String(c.installmentNo), amountPaise: c.emiPaise, label: c.loanName }],
        loanId: c.loanId,
      });
    }
  }

  // Invoices (money in) and bills (money out): one document, or all open ones of a contact.
  const docs = candidates.filter(
    (c): c is DocumentCandidate =>
      (c.kind === 'invoice' && amount > 0) || (c.kind === 'bill' && amount < 0),
  );
  for (const d of docs) {
    if (!near(d.balancePaise)) continue;
    const confidence = referenceHit(txn, d.number)
      ? 1
      : nameHit(txn.narration, d.contactName)
        ? 0.8
        : 0.5;
    out.push({
      kind: d.kind,
      confidence,
      label: `${d.kind === 'invoice' ? 'Invoice' : 'Bill'} ${d.number} — ${d.contactName}`,
      targets: [{ id: d.id, amountPaise: d.balancePaise, label: d.number }],
      contactId: d.contactId,
    });
  }
  const byContact = new Map<string, DocumentCandidate[]>();
  for (const d of docs) byContact.set(d.contactId, [...(byContact.get(d.contactId) ?? []), d]);
  for (const group of byContact.values()) {
    if (group.length < 2) continue;
    const total = group.reduce((a, d) => a + d.balancePaise, 0);
    if (!near(total)) continue;
    const ordered = [...group].sort((a, b) => a.date.localeCompare(b.date));
    out.push({
      kind: ordered[0].kind,
      confidence: nameHit(txn.narration, ordered[0].contactName) ? 0.8 : 0.5,
      label: `${ordered.length} ${ordered[0].kind === 'invoice' ? 'invoices' : 'bills'} of ${ordered[0].contactName}`,
      targets: ordered.map((d) => ({ id: d.id, amountPaise: d.balancePaise, label: d.number })),
      contactId: ordered[0].contactId,
    });
  }

  return out
    .sort((a, b) => b.confidence - a.confidence || a.label.localeCompare(b.label))
    .slice(0, limit);
}

// ---------------------------------------------------------------- loans

export interface Installment {
  installmentNo: number;
  dueDate: string;
  emiPaise: number;
  principalPaise: number;
  interestPaise: number;
  balanceAfterPaise: number;
}

/** Same day `n` months later; a 31st becomes the month's last day. */
export function addMonths(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d, last));
  return first.toISOString().slice(0, 10);
}

/** Monthly EMI on a reducing balance: P·r·(1+r)^n / ((1+r)^n − 1), rounded to the rupee. */
export function emiAmount(principalPaise: number, annualRateBp: number, months: number): number {
  const r = annualRateBp / 10000 / 12;
  const raw =
    r === 0
      ? principalPaise / months
      : (principalPaise * r * (1 + r) ** months) / ((1 + r) ** months - 1);
  return Math.ceil(raw / 100) * 100;
}

/**
 * EMI schedule: each month's interest on the balance left, the rest of the EMI repays
 * principal; the last EMI is whatever closes the loan.
 */
export function emiSchedule(
  principalPaise: number,
  annualRateBp: number,
  months: number,
  firstEmiDate: string,
  emiPaise = emiAmount(principalPaise, annualRateBp, months),
): Installment[] {
  const r = annualRateBp / 10000 / 12;
  const out: Installment[] = [];
  let balance = principalPaise;
  for (let i = 1; i <= months && balance > 0; i++) {
    const interest = Math.round(balance * r);
    let principal = Math.min(emiPaise - interest, balance);
    if (i === months || principal < 0) principal = balance;
    balance -= principal;
    out.push({
      installmentNo: i,
      dueDate: addMonths(firstEmiDate, i - 1),
      emiPaise: principal + interest,
      principalPaise: principal,
      interestPaise: interest,
      balanceAfterPaise: balance,
    });
  }
  return out;
}

// ---------------------------------------------------------------- reconciliation

export interface ReconEntry {
  id: string;
  /** Signed as the bank sees it. */
  amountPaise: number;
  ticked: boolean;
}

export interface ReconSummary {
  openingPaise: number;
  clearedPaise: number;
  differencePaise: number;
  unclearedInPaise: number;
  unclearedOutPaise: number;
  booksClosingPaise: number;
}

/**
 * Cleared balance = last reconciled balance + ticked entries; it must equal the statement's
 * closing balance. Books balance = last reconciled balance + every entry up to the period end.
 */
export function reconSummary(
  openingPaise: number,
  entries: ReconEntry[],
  statementClosingPaise: number,
): ReconSummary {
  let cleared = openingPaise;
  let books = openingPaise;
  let inPaise = 0;
  let outPaise = 0;
  for (const e of entries) {
    books += e.amountPaise;
    if (e.ticked) cleared += e.amountPaise;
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

/** Credit cards show what is owed as a positive balance; the books see it as money out. */
export const statementToBank = (isCard: boolean, paise: number) => (isCard ? -paise : paise);
