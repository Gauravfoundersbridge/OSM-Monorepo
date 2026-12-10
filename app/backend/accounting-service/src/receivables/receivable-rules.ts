import { PostingLine } from '../invoices/invoice-rules';

/** An open invoice that money or credit can be applied to. */
export interface OpenInvoice {
  id: string;
  invoiceNo: string;
  invoiceDate: string;
  dueDate: string;
  balancePaise: number;
}

export interface Allocation {
  invoiceId: string;
  amountPaise: number;
}

/**
 * Spreads `amount` over open invoices, oldest due date first (then oldest invoice date, then
 * number) — what Zoho's "auto-apply" does. Stops when the money or the invoices run out.
 */
export function autoAllocate(invoices: OpenInvoice[], amountPaise: number): Allocation[] {
  const sorted = [...invoices].sort(
    (a, b) =>
      a.dueDate.localeCompare(b.dueDate) ||
      a.invoiceDate.localeCompare(b.invoiceDate) ||
      a.invoiceNo.localeCompare(b.invoiceNo),
  );
  const out: Allocation[] = [];
  let left = amountPaise;
  for (const inv of sorted) {
    if (left <= 0) break;
    const take = Math.min(left, inv.balancePaise);
    if (take > 0) out.push({ invoiceId: inv.id, amountPaise: take });
    left -= take;
  }
  return out;
}

/**
 * Checks allocations typed by the user against the open invoices and the credit on hand.
 * Returns every problem at once (empty when fine).
 */
export function checkAllocations(
  allocations: Allocation[],
  invoices: OpenInvoice[],
  availablePaise: number,
): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  let total = 0;
  for (const a of allocations) {
    const inv = invoices.find((i) => i.id === a.invoiceId);
    if (!inv) {
      problems.push(`Invoice ${a.invoiceId} is not an open invoice of this customer`);
      continue;
    }
    if (seen.has(a.invoiceId)) problems.push(`${inv.invoiceNo} is listed twice`);
    seen.add(a.invoiceId);
    if (!Number.isInteger(a.amountPaise) || a.amountPaise <= 0)
      problems.push(`${inv.invoiceNo}: amount must be above zero`);
    else if (a.amountPaise > inv.balancePaise)
      problems.push(
        `${inv.invoiceNo}: ₹${rupees(a.amountPaise)} is more than its balance of ₹${rupees(inv.balancePaise)}`,
      );
    total += Math.max(0, a.amountPaise);
  }
  if (total > availablePaise)
    problems.push(
      `Applying ₹${rupees(total)} is more than the ₹${rupees(availablePaise)} available`,
    );
  return problems;
}

/**
 * Journal of a payment received:
 *   Dr deposit account     amount − bank charges
 *   Dr Bank charges        bank charges
 *   Dr TDS receivable      TDS the customer kept back
 *   Cr receivable          per invoice (clears that invoice's open item)
 *   Cr Customer advances   what is left over (an open item of this payment)
 * The customer is credited with amount + TDS; bank charges are our cost.
 */
export function paymentJournalLines(input: {
  paymentId: string;
  customerId: string;
  depositAccountId: string;
  receivableAccountId: string;
  advancesAccountId: string | null;
  bankChargesAccountId: string | null;
  tdsAccountId: string | null;
  amountPaise: number;
  bankChargesPaise: number;
  tdsPaise: number;
  allocations: Allocation[];
}): PostingLine[] {
  const party = input.customerId;
  const lines: PostingLine[] = [];
  const deposit = input.amountPaise - input.bankChargesPaise;
  if (deposit > 0)
    lines.push({ accountId: input.depositAccountId, debitPaise: deposit, creditPaise: 0 });
  if (input.bankChargesPaise > 0)
    lines.push({
      accountId: need(input.bankChargesAccountId, 'Bank charges'),
      debitPaise: input.bankChargesPaise,
      creditPaise: 0,
    });
  if (input.tdsPaise > 0)
    lines.push({
      accountId: need(input.tdsAccountId, 'TDS receivable'),
      debitPaise: input.tdsPaise,
      creditPaise: 0,
      partyId: party,
    });
  let applied = 0;
  for (const a of input.allocations) {
    applied += a.amountPaise;
    lines.push({
      accountId: input.receivableAccountId,
      debitPaise: 0,
      creditPaise: a.amountPaise,
      partyId: party,
      subLedgerKind: 'invoice',
      subLedgerId: a.invoiceId,
    });
  }
  const excess = input.amountPaise + input.tdsPaise - applied;
  if (excess > 0)
    lines.push({
      accountId: need(input.advancesAccountId, 'Customer advances'),
      debitPaise: 0,
      creditPaise: excess,
      partyId: party,
      subLedgerKind: 'payment',
      subLedgerId: input.paymentId,
    });
  return lines;
}

/**
 * Journal of a credit note — the invoice's journal turned around:
 *   Dr income (or Sales returns) per account and tax code
 *   Dr output GST (the engine's sale lines with sides swapped)
 *   Cr receivable: the part applied to the original invoice on that invoice's open item,
 *      the rest as an open credit of this credit note.
 */
export function creditNoteJournalLines(input: {
  creditNoteId: string;
  customerId: string;
  gstRegistrationId: string;
  receivableAccountId: string;
  totalPaise: number;
  appliedToInvoice: Allocation | null;
  income: Array<{ accountId: string; taxablePaise: number; taxCode: string }>;
  tax: Array<{ accountId: string; debitPaise: number; creditPaise: number; head: string }>;
}): PostingLine[] {
  const party = input.customerId;
  const gstin = input.gstRegistrationId;
  const lines: PostingLine[] = [];
  const byAccount = new Map<string, { amount: number; taxCode: string }>();
  for (const line of input.income) {
    const key = `${line.accountId}|${line.taxCode}`;
    const hit = byAccount.get(key);
    byAccount.set(key, { amount: (hit?.amount ?? 0) + line.taxablePaise, taxCode: line.taxCode });
  }
  for (const [key, { amount, taxCode }] of byAccount)
    if (amount !== 0)
      lines.push({
        accountId: key.split('|')[0],
        debitPaise: amount,
        creditPaise: 0,
        partyId: party,
        taxCode,
        gstRegistrationId: gstin,
      });
  for (const t of input.tax)
    lines.push({
      accountId: t.accountId,
      debitPaise: t.creditPaise,
      creditPaise: t.debitPaise,
      partyId: party,
      gstRegistrationId: gstin,
      description: t.head.toUpperCase().replace('_', ' '),
    });
  const applied = input.appliedToInvoice?.amountPaise ?? 0;
  if (applied > 0)
    lines.push({
      accountId: input.receivableAccountId,
      debitPaise: 0,
      creditPaise: applied,
      partyId: party,
      subLedgerKind: 'invoice',
      subLedgerId: input.appliedToInvoice!.invoiceId,
      gstRegistrationId: gstin,
    });
  if (input.totalPaise - applied > 0)
    lines.push({
      accountId: input.receivableAccountId,
      debitPaise: 0,
      creditPaise: input.totalPaise - applied,
      partyId: party,
      subLedgerKind: 'credit_note',
      subLedgerId: input.creditNoteId,
      gstRegistrationId: gstin,
    });
  return lines;
}

/** Where a customer's spare credit sits until it is used. */
export interface CreditSource {
  kind: 'payment' | 'credit_note';
  id: string;
  /** Customer advances for a payment; the receivable for a credit note. */
  accountId: string;
}

/** Moving spare credit onto an invoice: Dr the credit's open item, Cr the invoice's. */
export function applyJournalLines(
  source: CreditSource,
  customerId: string,
  receivableAccountId: string,
  allocation: Allocation,
): PostingLine[] {
  return [
    {
      accountId: source.accountId,
      debitPaise: allocation.amountPaise,
      creditPaise: 0,
      partyId: customerId,
      subLedgerKind: source.kind,
      subLedgerId: source.id,
    },
    {
      accountId: receivableAccountId,
      debitPaise: 0,
      creditPaise: allocation.amountPaise,
      partyId: customerId,
      subLedgerKind: 'invoice',
      subLedgerId: allocation.invoiceId,
    },
  ];
}

/**
 * Taking an application made inside the document's own journal off an invoice:
 * the invoice is owed again and the amount goes back to the credit's open item.
 */
export function unapplyJournalLines(
  source: CreditSource,
  customerId: string,
  receivableAccountId: string,
  allocation: Allocation,
): PostingLine[] {
  return applyJournalLines(source, customerId, receivableAccountId, allocation).map((l) => ({
    ...l,
    debitPaise: l.creditPaise,
    creditPaise: l.debitPaise,
  }));
}

/** Paying spare credit back to the customer: Dr the credit's open item, Cr bank or cash. */
export function refundJournalLines(
  source: CreditSource,
  customerId: string,
  paidFromAccountId: string,
  amountPaise: number,
): PostingLine[] {
  return [
    {
      accountId: source.accountId,
      debitPaise: amountPaise,
      creditPaise: 0,
      partyId: customerId,
      subLedgerKind: source.kind,
      subLedgerId: source.id,
    },
    { accountId: paidFromAccountId, debitPaise: 0, creditPaise: amountPaise },
  ];
}

/** Writing off what is left on an invoice: Dr Bad debts, Cr the invoice's open item. */
export function writeOffJournalLines(input: {
  invoiceId: string;
  customerId: string;
  receivableAccountId: string;
  badDebtsAccountId: string;
  amountPaise: number;
}): PostingLine[] {
  return [
    {
      accountId: input.badDebtsAccountId,
      debitPaise: input.amountPaise,
      creditPaise: 0,
      partyId: input.customerId,
    },
    {
      accountId: input.receivableAccountId,
      debitPaise: 0,
      creditPaise: input.amountPaise,
      partyId: input.customerId,
      subLedgerKind: 'invoice',
      subLedgerId: input.invoiceId,
    },
  ];
}

/**
 * Last day a credit note may reduce output GST (CGST Act s.34(2), as amended 2022): 30 November
 * after the end of the financial year of the original supply (the annual return date can make
 * it earlier; the CA confirms). `fyStartMonth` is 4 for April–March.
 */
export function gstCreditNoteDeadline(invoiceDate: string, fyStartMonth = 4): string {
  const [y, m] = invoiceDate.split('-').map(Number);
  const fyStartYear = m >= fyStartMonth ? y : y - 1;
  const fyEndYear = fyStartMonth === 1 ? fyStartYear : fyStartYear + 1;
  return `${fyEndYear}-11-30`;
}

/**
 * GSTR-1 table for a credit note, from the table of the supply it corrects: B2B, SEZ, deemed
 * exports, large inter-state B2C and exports go to 9B (CDNR / CDNUR); small B2C is netted in
 * table 7. To be confirmed by the CA with the GSTR-1 work in B6.
 */
export function creditNoteGstr1Table(saleTable: string | null): string | null {
  if (!saleTable) return null;
  return ['4A', '4B', '6B', '6C', '5A', '6A'].includes(saleTable) ? '9B' : saleTable;
}

function need(id: string | null, name: string): string {
  if (!id) throw new Error(`No ${name} account in the chart`);
  return id;
}

function rupees(paise: number): string {
  return (paise / 100).toFixed(2);
}
