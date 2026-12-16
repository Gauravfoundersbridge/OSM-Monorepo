import { effectiveOn, Versioned } from './effective';

/**
 * TDS sections Books deducts under (Income-tax Act, Chapter XVII-B), versioned by date.
 * Rates and limits as notified; Founders Bridge reviews this table before every release
 * (Spec 3 §11). To change a rate or limit, close the current row with `to` and add a row.
 * 195 (non-residents, DTAA) is Phase 2.
 */

export type DeducteeKind = 'individual_huf' | 'company' | 'firm' | 'other';

/**
 * How the threshold works:
 *  - single_or_annual: deduct when one payment exceeds the single limit or the year's total
 *    exceeds the annual limit (194C);
 *  - annual: deduct once the year's total exceeds the annual limit (194H, 194J);
 *  - monthly: deduct once the month's total exceeds the limit (194I from Apr 2025);
 *  - excess_over_annual: deduct only on the part above the annual limit (194Q);
 *  - annual_individual: the annual limit applies only to individuals/HUFs with PAN (194-O).
 */
export type ThresholdMode =
  'single_or_annual' | 'annual' | 'monthly' | 'excess_over_annual' | 'annual_individual' | 'none';

export interface TdsSectionRule extends Versioned {
  section: string;
  name: string;
  /** Rate for individuals and HUFs, in basis points. */
  rateIndividualBp: number;
  /** Rate for everyone else (companies, firms, others). */
  rateOtherBp: number;
  mode: ThresholdMode;
  singleLimitPaise?: number;
  /** Annual limit (or monthly limit when mode is `monthly`). */
  limitPaise?: number;
  /** Rate when the deductee has no PAN (s.206AA). */
  noPanRateBp: number;
  basis: string;
}

const NO_PAN = 2000;

export const TDS_SECTIONS: readonly TdsSectionRule[] = [
  {
    section: '194C',
    name: 'Payments to contractors (incl. courier, freight, job work, ads production)',
    from: '2016-06-01',
    rateIndividualBp: 100,
    rateOtherBp: 200,
    mode: 'single_or_annual',
    singleLimitPaise: 30_000_00,
    limitPaise: 1_00_000_00,
    noPanRateBp: NO_PAN,
    basis: 's.194C: 1% individual/HUF, 2% others; ₹30,000 single / ₹1,00,000 a year',
  },
  {
    section: '194H',
    name: 'Commission or brokerage',
    from: '2016-06-01',
    to: '2024-09-30',
    rateIndividualBp: 500,
    rateOtherBp: 500,
    mode: 'annual',
    limitPaise: 15_000_00,
    noPanRateBp: NO_PAN,
    basis: 's.194H: 5%, ₹15,000 a year',
  },
  {
    section: '194H',
    name: 'Commission or brokerage',
    from: '2024-10-01',
    to: '2025-03-31',
    rateIndividualBp: 200,
    rateOtherBp: 200,
    mode: 'annual',
    limitPaise: 15_000_00,
    noPanRateBp: NO_PAN,
    basis: 'Finance (No.2) Act 2024: 2% from 1 Oct 2024',
  },
  {
    section: '194H',
    name: 'Commission or brokerage',
    from: '2025-04-01',
    rateIndividualBp: 200,
    rateOtherBp: 200,
    mode: 'annual',
    limitPaise: 20_000_00,
    noPanRateBp: NO_PAN,
    basis: 'Finance Act 2025: limit ₹20,000 a year',
  },
  {
    section: '194I(a)',
    name: 'Rent of plant, machinery or equipment',
    from: '2016-06-01',
    to: '2025-03-31',
    rateIndividualBp: 200,
    rateOtherBp: 200,
    mode: 'annual',
    limitPaise: 2_40_000_00,
    noPanRateBp: NO_PAN,
    basis: 's.194I: 2%, ₹2,40,000 a year',
  },
  {
    section: '194I(a)',
    name: 'Rent of plant, machinery or equipment',
    from: '2025-04-01',
    rateIndividualBp: 200,
    rateOtherBp: 200,
    mode: 'monthly',
    limitPaise: 50_000_00,
    noPanRateBp: NO_PAN,
    basis: 'Finance Act 2025: ₹50,000 a month',
  },
  {
    section: '194I(b)',
    name: 'Rent of land, building or furniture (warehouse, office)',
    from: '2016-06-01',
    to: '2025-03-31',
    rateIndividualBp: 1000,
    rateOtherBp: 1000,
    mode: 'annual',
    limitPaise: 2_40_000_00,
    noPanRateBp: NO_PAN,
    basis: 's.194I: 10%, ₹2,40,000 a year',
  },
  {
    section: '194I(b)',
    name: 'Rent of land, building or furniture (warehouse, office)',
    from: '2025-04-01',
    rateIndividualBp: 1000,
    rateOtherBp: 1000,
    mode: 'monthly',
    limitPaise: 50_000_00,
    noPanRateBp: NO_PAN,
    basis: 'Finance Act 2025: ₹50,000 a month',
  },
  {
    section: '194J(a)',
    name: 'Fees for technical services, call centre, film royalty',
    from: '2020-04-01',
    to: '2025-03-31',
    rateIndividualBp: 200,
    rateOtherBp: 200,
    mode: 'annual',
    limitPaise: 30_000_00,
    noPanRateBp: NO_PAN,
    basis: 's.194J: 2%, ₹30,000 a year',
  },
  {
    section: '194J(a)',
    name: 'Fees for technical services, call centre, film royalty',
    from: '2025-04-01',
    rateIndividualBp: 200,
    rateOtherBp: 200,
    mode: 'annual',
    limitPaise: 50_000_00,
    noPanRateBp: NO_PAN,
    basis: 'Finance Act 2025: limit ₹50,000 a year',
  },
  {
    section: '194J(b)',
    name: 'Professional fees, royalty, non-compete (CA, lawyer, designer, influencer)',
    from: '2020-04-01',
    to: '2025-03-31',
    rateIndividualBp: 1000,
    rateOtherBp: 1000,
    mode: 'annual',
    limitPaise: 30_000_00,
    noPanRateBp: NO_PAN,
    basis: 's.194J: 10%, ₹30,000 a year',
  },
  {
    section: '194J(b)',
    name: 'Professional fees, royalty, non-compete (CA, lawyer, designer, influencer)',
    from: '2025-04-01',
    rateIndividualBp: 1000,
    rateOtherBp: 1000,
    mode: 'annual',
    limitPaise: 50_000_00,
    noPanRateBp: NO_PAN,
    basis: 'Finance Act 2025: limit ₹50,000 a year',
  },
  {
    section: '194Q',
    name: 'Purchase of goods (buyer turnover above ₹10 crore)',
    from: '2021-07-01',
    rateIndividualBp: 10,
    rateOtherBp: 10,
    mode: 'excess_over_annual',
    limitPaise: 50_00_000_00,
    noPanRateBp: 500,
    basis: 's.194Q: 0.1% on purchases above ₹50 lakh a year from one seller',
  },
  {
    section: '194-O',
    name: 'E-commerce operator on sales through its platform',
    from: '2020-10-01',
    to: '2024-09-30',
    rateIndividualBp: 100,
    rateOtherBp: 100,
    mode: 'annual_individual',
    limitPaise: 5_00_000_00,
    noPanRateBp: 500,
    basis: 's.194-O: 1%',
  },
  {
    section: '194-O',
    name: 'E-commerce operator on sales through its platform',
    from: '2024-10-01',
    rateIndividualBp: 10,
    rateOtherBp: 10,
    mode: 'annual_individual',
    limitPaise: 5_00_000_00,
    noPanRateBp: 500,
    basis: 'Finance (No.2) Act 2024: 0.1% from 1 Oct 2024',
  },
];

/**
 * s.206AB: higher rate (twice the rate, at least 5%) for "specified persons" who did not
 * file returns. Omitted by Finance Act 2025 from 1 Apr 2025.
 */
export const NON_FILER_206AB: readonly (Versioned & { minimumBp: number })[] = [
  { from: '2021-07-01', to: '2025-03-31', minimumBp: 500 },
];

/** PAN's 4th letter is the holder's status: P person, H HUF, C company, F firm, others. */
export function kindFromPan(pan: string): DeducteeKind {
  const status = pan[3];
  if (status === 'P' || status === 'H') return 'individual_huf';
  if (status === 'C') return 'company';
  if (status === 'F') return 'firm';
  return 'other';
}

export function sectionRule(section: string, date: string): TdsSectionRule | undefined {
  return effectiveOn(
    TDS_SECTIONS.filter((r) => r.section === section),
    date,
  );
}

/** Sections in force on `date`, one row per section. */
export function sectionsOn(date: string): TdsSectionRule[] {
  const codes = [...new Set(TDS_SECTIONS.map((r) => r.section))];
  return codes.map((c) => sectionRule(c, date)).filter((r): r is TdsSectionRule => !!r);
}

export function nonFiler206ABOn(date: string): { minimumBp: number } | undefined {
  return effectiveOn(NON_FILER_206AB, date);
}
