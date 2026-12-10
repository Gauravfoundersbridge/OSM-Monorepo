import { GstTreatment as ContactTreatment } from '../contacts/contacts.entities';
import { PostingLine, spreadDiscount } from '../invoices/invoice-rules';
import { GstTreatment } from '../tax/gst-calculator';
import { roundPaise } from '../tax/rules/effective';
import { BillDisplayStatus, BillStatus, PurchaseOrderDisplayStatus } from './purchases.entities';

/**
 * Purchase arithmetic and rules — pure, unit-tested (Spec 3 purchases; Zoho Books parity).
 * The services load data, call these and write what they return.
 */

// ---------- defaults ----------

/**
 * A purchase's GST treatment from the vendor's, in the tax engine's terms:
 *  - registered, composition, deemed export: `b2b` (the vendor charges GST; a composition
 *    vendor's bill of supply carries none — use a non-GST rate on its lines);
 *  - unregistered: `b2c` (no GST unless reverse charge applies);
 *  - SEZ unit: `sez_with_payment` (always inter-state, IGST);
 *  - overseas: `export_with_payment` with place of supply 96 — the engine's "outside India"
 *    treatment: IGST, and reverse charge on by default (import of services, IGST Act s.5(3)).
 *    Imported goods pay IGST at customs (bill of entry), not on the vendor's bill: switch
 *    reverse charge off on such bills.
 */
export function purchaseTreatment(vendor: ContactTreatment): {
  treatment: GstTreatment;
  reverseCharge: boolean;
} {
  switch (vendor) {
    case 'registered':
    case 'composition':
    case 'deemed_export':
      return { treatment: 'b2b', reverseCharge: false };
    case 'sez':
      return { treatment: 'sez_with_payment', reverseCharge: false };
    case 'unregistered':
    case 'consumer':
      return { treatment: 'b2c', reverseCharge: false };
    case 'overseas':
      return { treatment: 'export_with_payment', reverseCharge: true };
  }
}

/** Date + days. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Pay-by date for a micro or small vendor (MSMED Act s.15): the agreed terms, at most 45
 * days; 15 days when nothing is agreed. Paying later loses the deduction until paid
 * (Income-tax s.43B(h)). Medium enterprises and others: none.
 */
export function msmeDueDate(
  billDate: string,
  msmeType: 'micro' | 'small' | 'medium' | null,
  termsDays: number | null,
): string | null {
  if (msmeType !== 'micro' && msmeType !== 'small') return null;
  return addDays(
    billDate,
    termsDays === null || termsDays === undefined ? 15 : Math.min(termsDays, 45),
  );
}

/** Draft / open / overdue / partially paid / paid / void, for tabs and badges. */
export function billDisplayStatus(
  bill: { status: BillStatus; payablePaise: number; balancePaise: number; dueDate: string },
  today: string,
): BillDisplayStatus {
  if (bill.status !== 'posted') return bill.status;
  if (bill.balancePaise === 0) return 'paid';
  if (bill.dueDate < today) return 'overdue';
  return bill.balancePaise < bill.payablePaise ? 'partially_paid' : 'open';
}

export interface PoLineProgress {
  isGoods: boolean;
  ordered: number;
  received: number;
  billed: number;
}

/**
 * A purchase order's display status from its lines: received (goods) and billed (all).
 * Billing is the later step, so it wins once anything is billed.
 */
export function purchaseOrderDisplayStatus(
  status: 'draft' | 'issued' | 'closed' | 'cancelled',
  lines: PoLineProgress[],
): PurchaseOrderDisplayStatus {
  if (status !== 'issued') return status;
  const eps = 1e-9;
  const billedAll = lines.every((l) => l.billed + eps >= l.ordered);
  const billedAny = lines.some((l) => l.billed > eps);
  if (billedAll) return 'billed';
  if (billedAny) return 'partially_billed';
  const goods = lines.filter((l) => l.isGoods);
  if (goods.length && goods.every((l) => l.received + eps >= l.ordered)) return 'received';
  if (goods.some((l) => l.received > eps)) return 'partially_received';
  return 'issued';
}

// ---------- three-way match ----------

export interface MatchLine {
  lineNo: number;
  name: string;
  isGoods: boolean;
  /** On the PO line. */
  ordered: number;
  /** Received on that PO line (posted receives). */
  received: number;
  /** Billed on that PO line by other bills that are not void. */
  billedBefore: number;
  /** On this bill line. */
  quantity: number;
  /** Net price per unit (after line discount) on the PO and on the bill. */
  poUnitPaise: number;
  billUnitPaise: number;
}

export interface MatchSettings {
  priceToleranceBp: number;
  quantityToleranceBp: number;
  requireReceipt: boolean;
}

/**
 * Three-way match of bill lines against their PO lines and the goods received. Returns
 * every difference in words; empty when the bill matches. Services are matched to the PO
 * only (nothing is received).
 */
export function matchProblems(lines: MatchLine[], settings: MatchSettings): string[] {
  const problems: string[] = [];
  const fmt = (n: number) => String(Math.round(n * 10000) / 10000);
  for (const l of lines) {
    const label = `Line ${l.lineNo} (${l.name})`;
    const billed = l.billedBefore + l.quantity;
    const qtyLimit = (base: number) => base * (1 + settings.quantityToleranceBp / 10000) + 1e-9;
    if (billed > qtyLimit(l.ordered))
      problems.push(
        `${label}: billing ${fmt(billed)} in all, but the order is for ${fmt(l.ordered)}`,
      );
    else if (l.isGoods && settings.requireReceipt && billed > qtyLimit(l.received))
      problems.push(
        l.received === 0
          ? `${label}: nothing has been received yet`
          : `${label}: billing ${fmt(billed)} in all, but only ${fmt(l.received)} received`,
      );
    if (l.poUnitPaise > 0) {
      const diff = l.billUnitPaise - l.poUnitPaise;
      if (Math.abs(diff) * 10000 > l.poUnitPaise * settings.priceToleranceBp + 1e-9)
        problems.push(
          `${label}: price ₹${rupees(l.billUnitPaise)} differs from the order's ₹${rupees(l.poUnitPaise)}`,
        );
    } else if (l.billUnitPaise > 0 && settings.priceToleranceBp === 0)
      problems.push(`${label}: the order line has no price`);
  }
  return problems;
}

export interface OpenReceiptLine {
  receiveLineId: string;
  receiveId: string;
  receiveDate: string;
  receiveNo: string;
  /** Received and not yet matched to a bill. */
  openQuantity: number;
  unitCostPaise: number;
}

export interface ReceiptMatch {
  receiveLineId: string;
  receiveId: string;
  quantity: number;
  valuePaise: number;
}

/**
 * Takes `quantity` from received lines, oldest first, at their received cost. What cannot be
 * matched (billed before it was received, when allowed) is returned as `unmatched`.
 */
export function matchReceipts(
  open: OpenReceiptLine[],
  quantity: number,
): { matches: ReceiptMatch[]; unmatched: number } {
  const sorted = [...open].sort(
    (a, b) => a.receiveDate.localeCompare(b.receiveDate) || a.receiveNo.localeCompare(b.receiveNo),
  );
  const matches: ReceiptMatch[] = [];
  let left = quantity;
  for (const r of sorted) {
    if (left <= 1e-9) break;
    const take = Math.min(left, r.openQuantity);
    if (take <= 1e-9) continue;
    matches.push({
      receiveLineId: r.receiveLineId,
      receiveId: r.receiveId,
      quantity: take,
      valuePaise: roundPaise(take * r.unitCostPaise),
    });
    left -= take;
  }
  return { matches, unmatched: left > 1e-9 ? left : 0 };
}

/** Spreads a landed cost (freight, duty…) over received lines by their value. */
export function allocateLandedCost(
  amountPaise: number,
  lines: Array<{ receiveLineId: string; valuePaise: number }>,
): Array<{ receiveLineId: string; amountPaise: number }> {
  const parts = spreadDiscount(
    lines.map((l) => l.valuePaise),
    amountPaise,
  );
  return lines.map((l, i) => ({ receiveLineId: l.receiveLineId, amountPaise: parts[i] }));
}

// ---------- journals ----------

/** A debit (positive) or credit (negative) to a cost account on a purchase. */
export interface CostLine {
  accountId: string;
  amountPaise: number;
  taxCode?: string;
  /** GRNI open item of a receive, when the bill clears received goods. */
  subLedger?: { kind: string; id: string };
  description?: string;
}

export interface TaxLine {
  accountId: string;
  debitPaise: number;
  creditPaise: number;
  head: string;
}

function costPostings(
  costs: CostLine[],
  partyId: string,
  gstRegistrationId: string | undefined,
  sign: 1 | -1,
): PostingLine[] {
  const merged = new Map<string, CostLine>();
  for (const c of costs) {
    const key = `${c.accountId}|${c.taxCode ?? ''}|${c.subLedger?.kind ?? ''}|${c.subLedger?.id ?? ''}|${c.description ?? ''}`;
    const hit = merged.get(key);
    if (hit) hit.amountPaise += c.amountPaise;
    else merged.set(key, { ...c });
  }
  const out: PostingLine[] = [];
  for (const c of merged.values()) {
    const amount = c.amountPaise * sign;
    if (amount === 0) continue;
    out.push({
      accountId: c.accountId,
      debitPaise: amount > 0 ? amount : 0,
      creditPaise: amount < 0 ? -amount : 0,
      partyId,
      ...(c.taxCode ? { taxCode: c.taxCode } : {}),
      ...(gstRegistrationId ? { gstRegistrationId } : {}),
      ...(c.subLedger ? { subLedgerKind: c.subLedger.kind, subLedgerId: c.subLedger.id } : {}),
      ...(c.description ? { description: c.description } : {}),
    });
  }
  return out;
}

function taxPostings(
  tax: TaxLine[],
  partyId: string,
  gstRegistrationId: string,
  swap: boolean,
): PostingLine[] {
  return tax.map((t) => ({
    accountId: t.accountId,
    debitPaise: swap ? t.creditPaise : t.debitPaise,
    creditPaise: swap ? t.debitPaise : t.creditPaise,
    partyId,
    gstRegistrationId,
    description: t.head.toUpperCase().replace('_', ' '),
  }));
}

/**
 * The bill's journal:
 *   Dr cost accounts (expense, inventory, GRNI for received goods, price variance ±)
 *   Dr input GST (or ineligible GST); reverse charge: Dr input, Cr GST payable (RCM)
 *   Cr Accounts payable    total − TDS, as an open item of this bill
 *   Cr TDS payable         TDS deducted
 */
export function billJournalLines(input: {
  billId: string;
  vendorId: string;
  gstRegistrationId: string;
  payableAccountId: string;
  payablePaise: number;
  tdsAccountId: string | null;
  tdsPaise: number;
  tdsSection: string | null;
  costs: CostLine[];
  tax: TaxLine[];
}): PostingLine[] {
  const party = input.vendorId;
  const lines = [
    ...costPostings(input.costs, party, input.gstRegistrationId, 1),
    ...taxPostings(input.tax, party, input.gstRegistrationId, false),
  ];
  if (input.payablePaise > 0)
    lines.push({
      accountId: input.payableAccountId,
      debitPaise: 0,
      creditPaise: input.payablePaise,
      partyId: party,
      subLedgerKind: 'bill',
      subLedgerId: input.billId,
      gstRegistrationId: input.gstRegistrationId,
    });
  if (input.tdsPaise > 0)
    lines.push({
      accountId: need(input.tdsAccountId, 'TDS payable'),
      debitPaise: 0,
      creditPaise: input.tdsPaise,
      partyId: party,
      description: `TDS ${input.tdsSection ?? ''}`.trim(),
    });
  return lines;
}

/**
 * A vendor credit's journal — the bill's turned around:
 *   Dr Accounts payable: the part set against the bill on the bill's open item, the rest as
 *      an open item of this credit
 *   Cr cost accounts; Cr input GST (the credit taken is reversed)
 */
export function vendorCreditJournalLines(input: {
  vendorCreditId: string;
  vendorId: string;
  gstRegistrationId: string;
  payableAccountId: string;
  totalPaise: number;
  appliedToBill: { billId: string; amountPaise: number } | null;
  costs: CostLine[];
  tax: TaxLine[];
}): PostingLine[] {
  const party = input.vendorId;
  const lines: PostingLine[] = [];
  const applied = input.appliedToBill?.amountPaise ?? 0;
  if (applied > 0)
    lines.push({
      accountId: input.payableAccountId,
      debitPaise: applied,
      creditPaise: 0,
      partyId: party,
      subLedgerKind: 'bill',
      subLedgerId: input.appliedToBill!.billId,
      gstRegistrationId: input.gstRegistrationId,
    });
  if (input.totalPaise - applied > 0)
    lines.push({
      accountId: input.payableAccountId,
      debitPaise: input.totalPaise - applied,
      creditPaise: 0,
      partyId: party,
      subLedgerKind: 'vendor_credit',
      subLedgerId: input.vendorCreditId,
      gstRegistrationId: input.gstRegistrationId,
    });
  lines.push(...costPostings(input.costs, party, input.gstRegistrationId, -1));
  lines.push(...taxPostings(input.tax, party, input.gstRegistrationId, true));
  return lines;
}

/**
 * A payment made:
 *   Dr Accounts payable    per bill (clears that bill's open item)
 *   Dr Vendor advances     what is left over (an open item of this payment)
 *   Dr Bank charges        our bank's charges
 *   Cr paid-through        amount + bank charges
 */
export function paymentMadeJournalLines(input: {
  paymentId: string;
  vendorId: string;
  paidThroughAccountId: string;
  payableAccountFor: (billId: string) => string;
  advancesAccountId: string | null;
  bankChargesAccountId: string | null;
  amountPaise: number;
  bankChargesPaise: number;
  allocations: Array<{ billId: string; amountPaise: number }>;
}): PostingLine[] {
  const party = input.vendorId;
  const lines: PostingLine[] = [];
  let applied = 0;
  for (const a of input.allocations) {
    applied += a.amountPaise;
    lines.push({
      accountId: input.payableAccountFor(a.billId),
      debitPaise: a.amountPaise,
      creditPaise: 0,
      partyId: party,
      subLedgerKind: 'bill',
      subLedgerId: a.billId,
    });
  }
  const excess = input.amountPaise - applied;
  if (excess > 0)
    lines.push({
      accountId: need(input.advancesAccountId, 'Vendor advances'),
      debitPaise: excess,
      creditPaise: 0,
      partyId: party,
      subLedgerKind: 'payment_made',
      subLedgerId: input.paymentId,
    });
  if (input.bankChargesPaise > 0)
    lines.push({
      accountId: need(input.bankChargesAccountId, 'Bank charges'),
      debitPaise: input.bankChargesPaise,
      creditPaise: 0,
    });
  lines.push({
    accountId: input.paidThroughAccountId,
    debitPaise: 0,
    creditPaise: input.amountPaise + input.bankChargesPaise,
  });
  return lines;
}

/** Where a vendor credit or spare payment sits until it is used. */
export interface PayableCreditSource {
  kind: 'payment_made' | 'vendor_credit';
  id: string;
  /** Vendor advances for a payment; Accounts payable for a vendor credit. */
  accountId: string;
}

/** Setting spare credit against a bill: Dr the bill's open item, Cr the credit's. */
export function payableApplyJournalLines(
  source: PayableCreditSource,
  vendorId: string,
  payableAccountId: string,
  allocation: { billId: string; amountPaise: number },
): PostingLine[] {
  return [
    {
      accountId: payableAccountId,
      debitPaise: allocation.amountPaise,
      creditPaise: 0,
      partyId: vendorId,
      subLedgerKind: 'bill',
      subLedgerId: allocation.billId,
    },
    {
      accountId: source.accountId,
      debitPaise: 0,
      creditPaise: allocation.amountPaise,
      partyId: vendorId,
      subLedgerKind: source.kind,
      subLedgerId: source.id,
    },
  ];
}

/** Taking an application back: the bill is owed again and the credit returns. */
export function payableUnapplyJournalLines(
  source: PayableCreditSource,
  vendorId: string,
  payableAccountId: string,
  allocation: { billId: string; amountPaise: number },
): PostingLine[] {
  return payableApplyJournalLines(source, vendorId, payableAccountId, allocation).map((l) => ({
    ...l,
    debitPaise: l.creditPaise,
    creditPaise: l.debitPaise,
  }));
}

/** The vendor pays spare credit back to us: Dr bank or cash, Cr the credit's open item. */
export function vendorRefundJournalLines(
  source: PayableCreditSource,
  vendorId: string,
  receivedIntoAccountId: string,
  amountPaise: number,
): PostingLine[] {
  return [
    { accountId: receivedIntoAccountId, debitPaise: amountPaise, creditPaise: 0 },
    {
      accountId: source.accountId,
      debitPaise: 0,
      creditPaise: amountPaise,
      partyId: vendorId,
      subLedgerKind: source.kind,
      subLedgerId: source.id,
    },
  ];
}

/** Goods received: Dr Inventory at cost, Cr GRNI as an open item of this receive. */
export function receiveJournalLines(input: {
  receiveId: string;
  vendorId: string;
  grniAccountId: string;
  lines: Array<{ accountId: string; valuePaise: number }>;
}): PostingLine[] {
  const byAccount = new Map<string, number>();
  for (const l of input.lines)
    byAccount.set(l.accountId, (byAccount.get(l.accountId) ?? 0) + l.valuePaise);
  const total = input.lines.reduce((a, l) => a + l.valuePaise, 0);
  const out: PostingLine[] = [...byAccount]
    .filter(([, v]) => v > 0)
    .map(([accountId, v]) => ({
      accountId,
      debitPaise: v,
      creditPaise: 0,
      partyId: input.vendorId,
    }));
  if (total > 0)
    out.push({
      accountId: input.grniAccountId,
      debitPaise: 0,
      creditPaise: total,
      partyId: input.vendorId,
      subLedgerKind: 'purchase_receive',
      subLedgerId: input.receiveId,
    });
  return out;
}

/** An expense: Dr expense, Dr input GST (reverse charge as on bills), Cr paid-through. */
export function expenseJournalLines(input: {
  vendorId: string | null;
  gstRegistrationId: string | null;
  expenseAccountId: string;
  paidThroughAccountId: string;
  amountPaise: number;
  totalPaise: number;
  taxCode: string | null;
  tax: TaxLine[];
}): PostingLine[] {
  const party = input.vendorId ?? undefined;
  const lines: PostingLine[] = [
    {
      accountId: input.expenseAccountId,
      debitPaise: input.amountPaise,
      creditPaise: 0,
      ...(party ? { partyId: party } : {}),
      ...(input.taxCode ? { taxCode: input.taxCode } : {}),
      ...(input.gstRegistrationId ? { gstRegistrationId: input.gstRegistrationId } : {}),
    },
  ];
  for (const t of input.tax)
    lines.push({
      accountId: t.accountId,
      debitPaise: t.debitPaise,
      creditPaise: t.creditPaise,
      ...(party ? { partyId: party } : {}),
      ...(input.gstRegistrationId ? { gstRegistrationId: input.gstRegistrationId } : {}),
      description: t.head.toUpperCase().replace('_', ' '),
    });
  lines.push({
    accountId: input.paidThroughAccountId,
    debitPaise: 0,
    creditPaise: input.totalPaise,
  });
  return lines;
}

// ---------- payment runs ----------

/** RTGS from ₹2 lakh (RBI), NEFT below. */
export const RTGS_FROM_PAISE = 2_00_000_00;

export interface BankFileRow {
  vendorName: string;
  accountName: string | null;
  accountNumber: string | null;
  ifsc: string | null;
  email: string | null;
  amountPaise: number;
  billNos: string[];
}

/**
 * Generic bulk-payment file (one row per vendor) that most Indian banks' corporate portals
 * accept after mapping columns; bank-specific layouts can be added when the bank is known.
 * Returns the rows and a problem for each vendor without bank details.
 */
export function bankFileRows(
  runNo: string,
  paymentDate: string,
  rows: BankFileRow[],
): { header: string[]; rows: Array<Array<string | number | null>>; problems: string[] } {
  const problems: string[] = [];
  for (const r of rows)
    if (!r.accountNumber || !r.ifsc)
      problems.push(`${r.vendorName} has no bank account and IFSC: add them on the vendor`);
  return {
    header: [
      'Payment Type',
      'Beneficiary Name',
      'Beneficiary Account Number',
      'IFSC',
      'Amount',
      'Payment Date',
      'Remarks',
      'Beneficiary Email',
    ],
    rows: rows.map((r) => [
      r.amountPaise >= RTGS_FROM_PAISE ? 'RTGS' : 'NEFT',
      (r.accountName || r.vendorName).slice(0, 35),
      r.accountNumber,
      r.ifsc,
      (r.amountPaise / 100).toFixed(2),
      paymentDate,
      `${runNo} ${r.billNos.join(' ')}`.slice(0, 30),
      r.email,
    ]),
    problems,
  };
}

function need(id: string | null, name: string): string {
  if (!id) throw new Error(`No ${name} account in the chart`);
  return id;
}

export function rupees(paise: number): string {
  return (paise / 100).toFixed(2);
}
