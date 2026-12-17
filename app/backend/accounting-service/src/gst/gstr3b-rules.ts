/**
 * GSTR-3B workings — pure, no database (Spec 3 §8.1 "GSTR-3B").
 *
 * The service adds up the month's documents into the tables of the return; this file nets
 * the ITC and suggests how it is used against the tax (CGST Act s.49, rule 88A):
 *  1. IGST credit pays IGST first; what is left pays CGST and SGST (any order) — it must be
 *     used up before CGST or SGST credit is touched;
 *  2. CGST credit pays CGST, then IGST — never SGST;
 *  3. SGST credit pays SGST, then IGST — never CGST;
 *  4. cess credit pays only cess;
 *  5. tax under reverse charge (3.1(d)) is paid in cash only.
 */

export interface Heads {
  igstPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  cessPaise: number;
}
export interface TaxableHeads extends Heads {
  taxablePaise: number;
}
export const HEAD_KEYS = ['igst', 'cgst', 'sgst', 'cess'] as const;
export type Head = (typeof HEAD_KEYS)[number];

export const noHeads = (): Heads => ({ igstPaise: 0, cgstPaise: 0, sgstPaise: 0, cessPaise: 0 });
export const noTaxable = (): TaxableHeads => ({ taxablePaise: 0, ...noHeads() });
export const sumHeads = (...list: Heads[]): Heads => {
  const out = noHeads();
  for (const h of list) for (const k of HEAD_KEYS) out[`${k}Paise`] += h[`${k}Paise`];
  return out;
};
export const minusHeads = (a: Heads, b: Heads): Heads => {
  const out = noHeads();
  for (const k of HEAD_KEYS) out[`${k}Paise`] = a[`${k}Paise`] - b[`${k}Paise`];
  return out;
};
export const totalOf = (h: Heads): number => h.igstPaise + h.cgstPaise + h.sgstPaise + h.cessPaise;

export interface Gstr3bInput {
  /** 3.1(a) taxable outward supplies (not zero rated, nil or exempt), credit notes netted. */
  outwardTaxable: TaxableHeads;
  /** 3.1(b) zero rated: exports and SEZ (IGST when with payment). */
  outwardZeroRated: TaxableHeads;
  /** 3.1(c) nil rated and exempt. */
  outwardNilExemptPaise: number;
  /** 3.1(d) inward supplies liable to reverse charge. */
  inwardRcm: TaxableHeads;
  /** 3.1(e) non-GST outward supplies. */
  outwardNonGstPaise: number;
  /** 3.2 inter-state supplies to unregistered persons, by place of supply. */
  interStateUnregistered: Array<{ placeOfSupply: string; taxablePaise: number; igstPaise: number }>;
  itc: {
    importGoods: Heads;
    importServices: Heads;
    /** 4A(3) inward supplies under reverse charge. */
    rcm: Heads;
    isd: Heads;
    /** 4A(5) all other ITC (net of vendor credit notes, plus reclaims). */
    other: Heads;
  };
  reversals: {
    /** 4B(1) rules 38, 42, 43 and s.17(5). */
    rules: Heads;
    /** 4B(2) others (rule 37 non-payment, goods not received…). */
    others: Heads;
  };
  ineligible: {
    /** 4D(1) blocked under s.17(5), informational. */
    section17_5: Heads;
    /** 4D(2) others (e.g. not in 2B under strict claiming). */
    others: Heads;
  };
  /** 5: exempt, nil and non-GST inward supplies. */
  exemptInward: { interPaise: number; intraPaise: number };
  /** Credit left in the electronic credit ledger from earlier months. */
  openingCredit: Heads;
  interest: Heads;
  lateFee: Heads;
}

export interface Utilisation {
  head: Head;
  liabilityPaise: number;
  fromIgstPaise: number;
  fromCgstPaise: number;
  fromSgstPaise: number;
  fromCessPaise: number;
  cashPaise: number;
}

export interface Gstr3bResult {
  /** 4C net ITC of the month. */
  netItc: Heads;
  /** Credit to use: opening + net ITC (negative heads count as zero). */
  creditAvailable: Heads;
  /** Tax on outward supplies (3.1 a and b), excluding reverse charge. */
  outwardTax: Heads;
  utilisation: Utilisation[];
  /** Credit used, by credit head. */
  creditUsed: Heads;
  /** Cash for outward tax by head (after credit). */
  cashForTax: Heads;
  /** Reverse-charge tax, always cash. */
  cashForRcm: Heads;
  closingCredit: Heads;
  /** Cash to pay: tax + RCM + interest + late fee. */
  totalCashPaise: number;
  warnings: string[];
}

export function setOff(
  liability: Heads,
  credit: Heads,
): { used: Record<Head, Record<Head, number>>; left: Heads } {
  const left = { ...credit };
  const due = { ...liability };
  const used: Record<Head, Record<Head, number>> = {
    igst: { igst: 0, cgst: 0, sgst: 0, cess: 0 },
    cgst: { igst: 0, cgst: 0, sgst: 0, cess: 0 },
    sgst: { igst: 0, cgst: 0, sgst: 0, cess: 0 },
    cess: { igst: 0, cgst: 0, sgst: 0, cess: 0 },
  };
  /** Pays `liab` head from `from` credit, as far as both go. */
  const pay = (liab: Head, from: Head, cap = Infinity) => {
    const amount = Math.max(0, Math.min(due[`${liab}Paise`], left[`${from}Paise`], cap));
    due[`${liab}Paise`] -= amount;
    left[`${from}Paise`] -= amount;
    used[liab][from] += amount;
  };
  // 1. IGST credit: IGST, then CGST and SGST — first where their own credit falls short, so
  //    less cash is paid overall.
  pay('igst', 'igst');
  const shortC = Math.max(0, due.cgstPaise - left.cgstPaise);
  const shortS = Math.max(0, due.sgstPaise - left.sgstPaise);
  pay('cgst', 'igst', shortC);
  pay('sgst', 'igst', shortS);
  pay('cgst', 'igst');
  pay('sgst', 'igst');
  // 2–3. CGST and SGST credit: own head, then IGST.
  pay('cgst', 'cgst');
  pay('sgst', 'sgst');
  pay('igst', 'cgst');
  pay('igst', 'sgst');
  // 4. Cess.
  pay('cess', 'cess');
  return { used, left };
}

export function computeGstr3b(input: Gstr3bInput): Gstr3bResult {
  const warnings: string[] = [];
  const gross = sumHeads(
    input.itc.importGoods,
    input.itc.importServices,
    input.itc.rcm,
    input.itc.isd,
    input.itc.other,
  );
  const netItc = minusHeads(gross, sumHeads(input.reversals.rules, input.reversals.others));
  const available = sumHeads(input.openingCredit, netItc);
  const creditAvailable = noHeads();
  for (const k of HEAD_KEYS) {
    const v = available[`${k}Paise`];
    if (v < 0)
      warnings.push(
        `${k.toUpperCase()} credit is negative after reversals (₹${(-v / 100).toFixed(2)}): pay it in cash`,
      );
    creditAvailable[`${k}Paise`] = Math.max(0, v);
  }
  const outwardTax = sumHeads(input.outwardTaxable, input.outwardZeroRated);
  // A negative credit (reversals above ITC) is a liability paid in cash.
  const liability = { ...outwardTax };
  for (const k of HEAD_KEYS)
    if (available[`${k}Paise`] < 0) liability[`${k}Paise`] -= available[`${k}Paise`];
  for (const k of HEAD_KEYS)
    if (liability[`${k}Paise`] < 0) {
      warnings.push(
        `${k.toUpperCase()} on sales is negative (more credit notes than sales): nothing to pay on it`,
      );
      liability[`${k}Paise`] = 0;
    }

  const { used, left } = setOff(liability, creditAvailable);
  const utilisation: Utilisation[] = HEAD_KEYS.map((head) => {
    const u = used[head];
    const paid = u.igst + u.cgst + u.sgst + u.cess;
    return {
      head,
      liabilityPaise: liability[`${head}Paise`],
      fromIgstPaise: u.igst,
      fromCgstPaise: u.cgst,
      fromSgstPaise: u.sgst,
      fromCessPaise: u.cess,
      cashPaise: liability[`${head}Paise`] - paid,
    };
  });
  const creditUsed = noHeads();
  for (const from of HEAD_KEYS)
    for (const liab of HEAD_KEYS) creditUsed[`${from}Paise`] += used[liab][from];
  const cashForTax = noHeads();
  for (const u of utilisation) cashForTax[`${u.head}Paise`] = u.cashPaise;
  const cashForRcm: Heads = {
    igstPaise: input.inwardRcm.igstPaise,
    cgstPaise: input.inwardRcm.cgstPaise,
    sgstPaise: input.inwardRcm.sgstPaise,
    cessPaise: input.inwardRcm.cessPaise,
  };
  const totalCashPaise =
    totalOf(cashForTax) + totalOf(cashForRcm) + totalOf(input.interest) + totalOf(input.lateFee);
  return {
    netItc,
    creditAvailable,
    outwardTax,
    utilisation,
    creditUsed,
    cashForTax,
    cashForRcm,
    closingCredit: left,
    totalCashPaise,
    warnings,
  };
}

/** Last day of the month: "2026-11" → "2026-11-30". */
export function monthEnd(period: string): string {
  const [y, m] = period.split('-').map(Number);
  const d = new Date(Date.UTC(y, m, 0));
  return d.toISOString().slice(0, 10);
}

/** Months of a return: monthly → that month; quarterly → the quarter ending in `period`. */
export function periodRange(
  period: string,
  frequency: 'monthly' | 'quarterly',
): { from: string; to: string } {
  const [y, m] = period.split('-').map(Number);
  const to = monthEnd(period);
  if (frequency === 'monthly') return { from: `${period}-01`, to };
  const start = new Date(Date.UTC(y, m - 3, 1));
  return { from: start.toISOString().slice(0, 10), to };
}

/** Quarterly returns are keyed by the quarter's last month (June, September, December, March). */
export function isQuarterEnd(period: string): boolean {
  return [3, 6, 9, 12].includes(Number(period.slice(5, 7)));
}
