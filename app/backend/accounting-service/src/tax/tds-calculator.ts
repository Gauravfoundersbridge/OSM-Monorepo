import { percentOf, roundToRupee } from './rules/effective';
import { DeducteeKind, nonFiler206ABOn, sectionRule, TdsSectionRule } from './rules/tds-rules';

/**
 * TDS on one payment or bill — pure (Spec 3 §11). The caller passes what was already
 * paid to the same deductee under the same section this financial year (and month, for
 * monthly limits), so thresholds are tracked across bills and advances.
 */

export interface TdsHistory {
  /** Amounts already counted this financial year (with or without TDS). */
  yearBasePaise: number;
  /** Of those, the amounts on which no TDS was deducted yet (below the limit). */
  yearUntaxedPaise: number;
  monthBasePaise: number;
  monthUntaxedPaise: number;
}

export const NO_HISTORY: TdsHistory = {
  yearBasePaise: 0,
  yearUntaxedPaise: 0,
  monthBasePaise: 0,
  monthUntaxedPaise: 0,
};

export interface TdsInput {
  section: string;
  date: string;
  deducteeKind: DeducteeKind;
  hasPan: boolean;
  /** Specified person under s.206AB (non-filer), where that section is in force. */
  nonFiler?: boolean;
  amountPaise: number;
  history?: TdsHistory;
  /** Lower or nil deduction certificate (s.197) valid on `date`. */
  certificate?: { rateBp: number; remainingPaise: number } | null;
}

export type TdsReason =
  | 'normal'
  | 'below_threshold'
  | 'no_pan'
  | 'non_filer_206ab'
  | 'lower_certificate'
  | 'section_not_in_force';

export interface TdsResult {
  section: string;
  sectionName: string | null;
  basis: string | null;
  applicable: boolean;
  amountPaise: number;
  /** Amount TDS is computed on: this payment plus any earlier untaxed amounts (catch-up). */
  taxableBasePaise: number;
  catchUpPaise: number;
  /** Rate applied to the base (the certificate's rate shown separately). */
  rateBp: number;
  certificateBasePaise: number;
  certificateRateBp: number | null;
  tdsPaise: number;
  reason: TdsReason;
  notes: string[];
  limitPaise: number | null;
  /** Deposit with the government by this date (7th of next month; 30 April for March). */
  dueDate: string;
}

/** TDS deducted in a month is deposited by the 7th of the next month; March's by 30 April. */
export function tdsDueDate(date: string): string {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  if (month === 3) return `${year}-04-30`;
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  return `${nextYear}-${String(nextMonth).padStart(2, '0')}-07`;
}

function taxableBase(
  rule: TdsSectionRule,
  input: TdsInput,
  h: TdsHistory,
): { base: number; note?: string } {
  const amount = input.amountPaise;
  const limit = rule.limitPaise ?? 0;
  switch (rule.mode) {
    case 'none':
      return { base: amount };
    case 'single_or_annual':
      if (h.yearBasePaise + amount > limit)
        return { base: amount + h.yearUntaxedPaise, note: 'Annual limit crossed' };
      if (amount > (rule.singleLimitPaise ?? 0))
        return { base: amount, note: 'Single payment above the limit' };
      return { base: 0 };
    case 'annual':
      return h.yearBasePaise + amount > limit
        ? { base: amount + h.yearUntaxedPaise, note: 'Annual limit crossed' }
        : { base: 0 };
    case 'monthly':
      return h.monthBasePaise + amount > limit
        ? { base: amount + h.monthUntaxedPaise, note: 'Monthly limit crossed' }
        : { base: 0 };
    case 'excess_over_annual': {
      const above = h.yearBasePaise + amount - Math.max(limit, h.yearBasePaise);
      return { base: Math.max(0, above), note: above > 0 ? 'Only the part above the limit' : '' };
    }
    case 'annual_individual':
      if (input.deducteeKind !== 'individual_huf' || !input.hasPan) return { base: amount };
      return h.yearBasePaise + amount > limit
        ? { base: amount + h.yearUntaxedPaise, note: 'Annual limit crossed' }
        : { base: 0 };
  }
}

export function computeTds(input: TdsInput): TdsResult {
  const rule = sectionRule(input.section, input.date);
  const dueDate = tdsDueDate(input.date);
  const blank = {
    section: input.section,
    amountPaise: input.amountPaise,
    catchUpPaise: 0,
    certificateBasePaise: 0,
    certificateRateBp: null,
    dueDate,
  };
  if (!rule)
    return {
      ...blank,
      sectionName: null,
      basis: null,
      applicable: false,
      taxableBasePaise: 0,
      rateBp: 0,
      tdsPaise: 0,
      reason: 'section_not_in_force',
      notes: [`Section ${input.section} is not in force on ${input.date}`],
      limitPaise: null,
    };

  const notes: string[] = [];
  const { base, note } = taxableBase(rule, input, input.history ?? NO_HISTORY);
  if (note) notes.push(note);
  const common = {
    ...blank,
    sectionName: rule.name,
    basis: rule.basis,
    limitPaise: rule.limitPaise ?? null,
  };
  if (base <= 0)
    return {
      ...common,
      applicable: false,
      taxableBasePaise: 0,
      rateBp: 0,
      tdsPaise: 0,
      reason: 'below_threshold',
      notes: [...notes, 'Below the limit: no TDS yet; the amount still counts towards the limit'],
    };

  let rateBp = input.deducteeKind === 'individual_huf' ? rule.rateIndividualBp : rule.rateOtherBp;
  let reason: TdsReason = 'normal';
  if (!input.hasPan) {
    rateBp = Math.max(rateBp, rule.noPanRateBp);
    reason = 'no_pan';
    notes.push('No PAN: higher rate under s.206AA');
  }
  const nonFiler = input.nonFiler ? nonFiler206ABOn(input.date) : undefined;
  if (nonFiler) {
    const higher = Math.max(rateBp * 2, nonFiler.minimumBp);
    if (higher > rateBp) {
      rateBp = higher;
      reason = 'non_filer_206ab';
      notes.push('Non-filer: higher rate under s.206AB');
    }
  } else if (input.nonFiler) {
    notes.push('s.206AB no longer applies on this date');
  }

  let certificateBase = 0;
  let certificateRate: number | null = null;
  if (input.certificate && input.hasPan && input.certificate.remainingPaise > 0) {
    certificateBase = Math.min(base, input.certificate.remainingPaise);
    certificateRate = input.certificate.rateBp;
    reason = 'lower_certificate';
    notes.push(
      certificateBase < base
        ? 'Certificate limit used up part-way; the rest at the normal rate'
        : 'Lower deduction certificate (s.197)',
    );
  }
  const tds = roundToRupee(
    percentOf(certificateBase, certificateRate ?? 0) + percentOf(base - certificateBase, rateBp),
  );
  return {
    ...common,
    applicable: true,
    taxableBasePaise: base,
    catchUpPaise: Math.max(0, base - input.amountPaise),
    rateBp,
    certificateBasePaise: certificateBase,
    certificateRateBp: certificateRate,
    tdsPaise: tds,
    reason,
    notes,
  };
}
