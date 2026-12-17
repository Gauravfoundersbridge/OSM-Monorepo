/**
 * Foreign currency (Spec 3 §11 "Multi-currency and FX"), pure and exact. Books keeps every
 * existing amount in rupees (GST, reports, ageing all read paise in INR); a foreign
 * document also carries its currency, the rate on its date and its figures in that
 * currency (`fc_*`, minor units: cents). The rupee figures are the truth for the ledger;
 * the foreign ones are what the customer or vendor owes and pays.
 *
 * Rates are INR per one unit of the currency, up to 8 decimals, kept as strings and
 * multiplied with integers, never floats.
 */

/** ISO 4217 codes Books accepts for customers and vendors (two-decimal currencies). */
export const CURRENCIES: Record<string, { name: string; symbol: string }> = {
  USD: { name: 'US dollar', symbol: '$' },
  EUR: { name: 'Euro', symbol: '€' },
  GBP: { name: 'Pound sterling', symbol: '£' },
  AED: { name: 'UAE dirham', symbol: 'AED ' },
  SGD: { name: 'Singapore dollar', symbol: 'S$' },
  AUD: { name: 'Australian dollar', symbol: 'A$' },
  CAD: { name: 'Canadian dollar', symbol: 'C$' },
  CHF: { name: 'Swiss franc', symbol: 'CHF ' },
  CNY: { name: 'Chinese yuan', symbol: 'CN¥' },
  HKD: { name: 'Hong Kong dollar', symbol: 'HK$' },
  SAR: { name: 'Saudi riyal', symbol: 'SAR ' },
  MYR: { name: 'Malaysian ringgit', symbol: 'RM ' },
  THB: { name: 'Thai baht', symbol: '฿' },
  NZD: { name: 'New Zealand dollar', symbol: 'NZ$' },
};

const SCALE = 100_000_000n;
const RATE = /^\d{1,10}(\.\d{1,8})?$/;

export function isRate(text: string): boolean {
  return RATE.test(text) && rateUnits(text) > 0n;
}

/** "83.2512" → 8325120000n (rate × 10^8). */
function rateUnits(rate: string): bigint {
  const [whole, frac = ''] = rate.split('.');
  return BigInt(whole) * SCALE + BigInt((frac + '00000000').slice(0, 8));
}

/** Rounds a/b half away from zero. */
function divRound(a: bigint, b: bigint): bigint {
  const negative = a < 0n !== b < 0n;
  const x = a < 0n ? -a : a;
  const y = b < 0n ? -b : b;
  const q = (x * 2n + y) / (y * 2n);
  return negative ? -q : q;
}

/** Foreign minor units → paise at a rate: $10.00 (1000) × 83.25 → ₹832.50 (83250). */
export function toBase(fcPaise: number, rate: string): number {
  return Number(divRound(BigInt(fcPaise) * rateUnits(rate), SCALE));
}

/** Paise → foreign minor units at a rate (the reverse, rounded). */
export function toForeign(paise: number, rate: string): number {
  return Number(divRound(BigInt(paise) * SCALE, rateUnits(rate)));
}

/** Normalises a rate to 8 decimals, for storage and comparison. */
export function normaliseRate(rate: string): string {
  const units = rateUnits(rate);
  return `${units / SCALE}.${String(units % SCALE).padStart(8, '0')}`;
}

export interface ForeignOpen {
  id: string;
  /** Rupees still carried for the document (its INR balance). */
  balancePaise: number;
  /** Foreign amount still owed. */
  fcBalancePaise: number;
  rate: string;
}

export interface Settlement {
  id: string;
  fcPaise: number;
  /** Rupees taken off the document (its carrying value for this part). */
  carriedPaise: number;
  /** Rupees this part of the payment was worth on the payment date. */
  paidPaise: number;
}

/**
 * Splits a foreign payment over the documents it settles. Each document gives up the
 * rupees it carries for the part paid (all of them when fully paid, so nothing is left
 * behind); the rupees received are shared by foreign amount, the last part taking the
 * rounding. Gain = received − carried (positive: exchange gain on a receipt).
 */
export function settle(
  open: ForeignOpen[],
  allocations: Array<{ id: string; fcPaise: number }>,
  receivedPaise: number,
): { parts: Settlement[]; carriedPaise: number; gainPaise: number; problems: string[] } {
  const problems: string[] = [];
  const totalFc = allocations.reduce((t, a) => t + a.fcPaise, 0);
  const parts: Settlement[] = [];
  let shared = 0;
  allocations.forEach((a, i) => {
    const doc = open.find((d) => d.id === a.id);
    if (!doc) {
      problems.push(`Document ${a.id} is not open for this party`);
      return;
    }
    if (a.fcPaise <= 0) problems.push('Each amount must be above zero');
    if (a.fcPaise > doc.fcBalancePaise)
      problems.push(`More than the ${doc.fcBalancePaise / 100} still owed on a document`);
    const carried =
      a.fcPaise === doc.fcBalancePaise
        ? doc.balancePaise
        : Math.min(doc.balancePaise, toBase(a.fcPaise, doc.rate));
    const paid =
      i === allocations.length - 1
        ? receivedPaise - shared
        : totalFc
          ? Number(divRound(BigInt(receivedPaise) * BigInt(a.fcPaise), BigInt(totalFc)))
          : 0;
    shared += paid;
    parts.push({ id: a.id, fcPaise: a.fcPaise, carriedPaise: carried, paidPaise: paid });
  });
  const carriedPaise = parts.reduce((t, p) => t + p.carriedPaise, 0);
  return { parts, carriedPaise, gainPaise: receivedPaise - carriedPaise, problems };
}

export interface RevaluationInput {
  id: string;
  balancePaise: number;
  fcBalancePaise: number;
}

/**
 * Month-end revaluation of an open foreign document at the closing rate. For a receivable
 * a higher value is a gain; for a payable a higher value is a loss (`sign` −1).
 */
export function revalue(doc: RevaluationInput, closingRate: string) {
  const revaluedPaise = toBase(doc.fcBalancePaise, closingRate);
  return { revaluedPaise, differencePaise: revaluedPaise - doc.balancePaise };
}

/** The journal lines of a foreign receipt or payment: bank, charges, the open items, FX. */
export function foreignSettlementLines(input: {
  direction: 'receipt' | 'payment';
  partyId: string;
  moneyAccountId: string;
  /** Used for parts that carry no `accountId` of their own. */
  openItemAccountId?: string;
  fxAccountId: string;
  bankChargesAccountId: string | null;
  /** Rupees received (receipt) or paid (payment), before bank charges. */
  amountPaise: number;
  bankChargesPaise: number;
  parts: Array<Settlement & { accountId?: string }>;
  subLedgerKind: 'invoice' | 'bill';
}) {
  const lines: Array<{
    accountId: string;
    debitPaise: number;
    creditPaise: number;
    partyId?: string;
    subLedgerKind?: string;
    subLedgerId?: string;
    description?: string;
  }> = [];
  const receipt = input.direction === 'receipt';
  const bank = receipt
    ? input.amountPaise - input.bankChargesPaise
    : input.amountPaise + input.bankChargesPaise;
  if (bank > 0)
    lines.push(
      receipt
        ? { accountId: input.moneyAccountId, debitPaise: bank, creditPaise: 0 }
        : { accountId: input.moneyAccountId, debitPaise: 0, creditPaise: bank },
    );
  if (input.bankChargesPaise > 0) {
    if (!input.bankChargesAccountId) throw new Error('No Bank charges account');
    lines.push({
      accountId: input.bankChargesAccountId,
      debitPaise: input.bankChargesPaise,
      creditPaise: 0,
    });
  }
  for (const p of input.parts)
    lines.push({
      accountId: p.accountId ?? input.openItemAccountId ?? '',
      debitPaise: receipt ? 0 : p.carriedPaise,
      creditPaise: receipt ? p.carriedPaise : 0,
      partyId: input.partyId,
      subLedgerKind: input.subLedgerKind,
      subLedgerId: p.id,
    });
  const carried = input.parts.reduce((t, p) => t + p.carriedPaise, 0);
  // Receipt: received − carried > 0 is a gain (credit). Payment: paid − carried > 0 is a loss (debit).
  const difference = input.amountPaise - carried;
  if (difference !== 0) {
    const gain = receipt ? difference > 0 : difference < 0;
    const abs = Math.abs(difference);
    lines.push({
      accountId: input.fxAccountId,
      debitPaise: gain ? 0 : abs,
      creditPaise: gain ? abs : 0,
      description: `Realised exchange ${gain ? 'gain' : 'loss'}`,
    });
  }
  return { lines, gainPaise: receipt ? difference : -difference };
}
