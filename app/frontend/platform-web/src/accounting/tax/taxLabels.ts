import { GST_STATES } from '../states';
import {
  DeducteeKind,
  GstTreatment,
  RegistrationType,
  TaxKind,
  TdsReason,
  ThresholdMode,
} from './taxTypes';

export const REGISTRATION_TYPE_LABELS: Record<RegistrationType, string> = {
  regular: 'Regular',
  composition: 'Composition',
  sez_unit: 'SEZ unit',
  sez_developer: 'SEZ developer',
  casual: 'Casual taxable person',
};

export const TAX_KIND_LABELS: Record<TaxKind, string> = {
  gst: 'GST',
  exempt: 'Exempt',
  nil_rated: 'Nil rated',
  non_gst: 'Non-GST',
};

export const TREATMENT_LABELS: Record<GstTreatment, string> = {
  b2b: 'Registered business (B2B)',
  b2c: 'Consumer / unregistered (B2C)',
  sez_with_payment: 'SEZ, with tax paid',
  sez_without_payment: 'SEZ, without tax (LUT)',
  export_with_payment: 'Export, with IGST paid',
  export_under_lut: 'Export under LUT (no tax)',
  deemed_export: 'Deemed export',
};

export const DEDUCTEE_KIND_LABELS: Record<DeducteeKind, string> = {
  individual_huf: 'Individual / HUF',
  company: 'Company',
  firm: 'Firm / LLP',
  other: 'Others (AOP, trust…)',
};

export const TDS_REASON_LABELS: Record<TdsReason, string> = {
  normal: 'Normal rate',
  below_threshold: 'Below limit',
  no_pan: 'No PAN (higher rate)',
  non_filer_206ab: 'Non-filer (206AB)',
  lower_certificate: 'Lower deduction certificate',
  section_not_in_force: 'Section not in force',
};

export const THRESHOLD_MODE_LABELS: Record<ThresholdMode, string> = {
  single_or_annual: 'Per bill or per year',
  annual: 'Per year',
  monthly: 'Per month',
  excess_over_annual: 'Only above the yearly limit',
  annual_individual: 'Per year (individuals with PAN)',
  none: 'No limit',
};

export const GSTR1_TABLE_LABELS: Record<string, string> = {
  '4A': '4A · B2B',
  '4B': '4B · B2B reverse charge',
  '5A': '5A · B2C large (inter-state)',
  '6A': '6A · Exports',
  '6B': '6B · SEZ',
  '6C': '6C · Deemed exports',
  '7': '7 · B2C others',
  '8': '8 · Nil, exempt, non-GST',
};

/** Account system keys used in the GST journal lines, in words. */
export const POSTING_HEAD_LABELS: Record<string, string> = {
  cgst: 'CGST',
  sgst: 'SGST',
  igst: 'IGST',
  cess: 'Cess',
  round_off: 'Round off',
};

/** Basis points as a percentage for display: 1800 → "18%", 25 → "0.25%". */
export function formatPercent(basisPoints: number): string {
  return `${Number((basisPoints / 100).toFixed(4))}%`;
}

/** What people type as a percentage ("18", "0.25", "18%") → basis points; null if invalid. */
export function parsePercent(text: string): number | null {
  const clean = text.trim().replace(/%$/, '').trim();
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  const bp = Math.round(Number(clean) * 100);
  return bp <= 10000 ? bp : null;
}

/** PAN's 4th letter is the holder's status: P person, H HUF, C company, F firm. */
export function kindFromPan(pan: string): DeducteeKind | null {
  if (!PAN_FORMAT.test(pan)) return null;
  const status = pan[3];
  if (status === 'P' || status === 'H') return 'individual_huf';
  if (status === 'C') return 'company';
  if (status === 'F') return 'firm';
  return 'other';
}

export const PAN_FORMAT = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
export const TAN_FORMAT = /^[A-Z]{4}[0-9]{5}[A-Z]$/;

/** Financial years to choose from: from the books' start to the year after today. */
export function financialYears(booksBeginDate: string, today: string): string[] {
  const startOf = (date: string) => {
    const year = Number(date.slice(0, 4));
    return Number(date.slice(5, 7)) >= 4 ? year : year - 1;
  };
  const first = Math.min(startOf(booksBeginDate), startOf(today));
  const last = startOf(today);
  const years: string[] = [];
  for (let y = last; y >= first; y--) years.push(`${y}-${String((y + 1) % 100).padStart(2, '0')}`);
  return years;
}

/** Financial year of a date: 2026-12-10 → "2026-27". */
export function financialYearOf(date: string): string {
  const year = Number(date.slice(0, 4));
  const start = Number(date.slice(5, 7)) >= 4 ? year : year - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

export const QUARTER_LABELS: Record<number, string> = {
  1: 'Q1 · Apr–Jun',
  2: 'Q2 · Jul–Sep',
  3: 'Q3 · Oct–Dec',
  4: 'Q4 · Jan–Mar',
};

/** State code → name (01 → Jammu and Kashmir); 96 for exports. */
export const STATE_NAMES: Record<string, string> = {
  ...Object.fromEntries(GST_STATES),
  '96': 'Outside India',
};
