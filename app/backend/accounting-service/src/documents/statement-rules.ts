/**
 * Customer statement of account (Spec 3 §5): every invoice, payment, credit note, refund and
 * write-off in date order with a running balance. Pure functions, no I/O.
 */

export type StatementEntryType = 'invoice' | 'payment' | 'credit_note' | 'refund' | 'write_off';

export interface StatementEntry {
  date: string;
  type: StatementEntryType;
  number: string;
  detail: string;
  /** Raises what the customer owes (invoices, refunds). */
  debitPaise: number;
  /** Lowers it (payments with TDS, credit notes, write-offs). */
  creditPaise: number;
  /** Link target in Books. */
  documentId: string;
  /** Tie-break within a day: invoices first, then money and credits. */
  sequence?: number;
}

export interface StatementRow extends StatementEntry {
  balancePaise: number;
}

export interface Statement {
  from: string;
  to: string;
  openingPaise: number;
  rows: StatementRow[];
  invoicedPaise: number;
  receivedPaise: number;
  closingPaise: number;
}

export const TYPE_LABELS: Record<StatementEntryType, string> = {
  invoice: 'Invoice',
  payment: 'Payment received',
  credit_note: 'Credit note',
  refund: 'Refund',
  write_off: 'Write-off',
};

const ORDER: Record<StatementEntryType, number> = {
  invoice: 0,
  refund: 1,
  payment: 2,
  credit_note: 3,
  write_off: 4,
};

/** Opening balance from entries before `from`; rows from `from` to `to` with running balance. */
export function buildStatement(entries: StatementEntry[], from: string, to: string): Statement {
  if (from > to) throw new RangeError('The period starts after it ends');
  const sorted = [...entries].sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      ORDER[a.type] - ORDER[b.type] ||
      (a.sequence ?? 0) - (b.sequence ?? 0) ||
      a.number.localeCompare(b.number),
  );
  let balance = 0;
  let invoiced = 0;
  let received = 0;
  const rows: StatementRow[] = [];
  for (const e of sorted) {
    if (e.date > to) break;
    if (e.date < from) {
      balance += e.debitPaise - e.creditPaise;
      continue;
    }
    balance += e.debitPaise - e.creditPaise;
    invoiced += e.debitPaise;
    received += e.creditPaise;
    rows.push({ ...e, balancePaise: balance });
  }
  const openingPaise = rows.length
    ? rows[0].balancePaise - rows[0].debitPaise + rows[0].creditPaise
    : balance;
  return {
    from,
    to,
    openingPaise,
    rows,
    invoicedPaise: invoiced,
    receivedPaise: received,
    closingPaise: balance,
  };
}

export interface OpenInvoiceAge {
  dueDate: string;
  balancePaise: number;
}

export const AGEING_BUCKETS = [
  'Current',
  '1-15 days',
  '16-30 days',
  '31-45 days',
  'Over 45 days',
] as const;

/** Unpaid invoice balances by days past due on `asOf` (Zoho's buckets). */
export function ageing(invoices: OpenInvoiceAge[], asOf: string): Array<[string, number]> {
  const totals = [0, 0, 0, 0, 0];
  const day = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
  for (const inv of invoices) {
    if (inv.balancePaise <= 0) continue;
    const late = Math.round((day(asOf) - day(inv.dueDate)) / 86_400_000);
    const bucket = late <= 0 ? 0 : late <= 15 ? 1 : late <= 30 ? 2 : late <= 45 ? 3 : 4;
    totals[bucket] += inv.balancePaise;
  }
  return AGEING_BUCKETS.map((label, i) => [label, totals[i]]);
}
