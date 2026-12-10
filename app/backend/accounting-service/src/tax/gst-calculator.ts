import { checkGstin, isStateCode, OUTSIDE_INDIA } from './gstin';
import { percentOf, roundPaise, roundToRupee } from './rules/effective';
import { b2cLargeLimit, ewayBillLimit, hsnDigitsRequired } from './rules/gst-rules';

/**
 * GST on one document (invoice, bill, credit note) — pure, no database (Spec 3 §11).
 * Sales documents (B3) and purchase documents (B4) call this through GstService; the
 * same input always gives the same tax, so a document can be re-computed for review.
 */

export type GstDirection = 'sale' | 'purchase';

/** How the supply is treated; decides the tax type and the GSTR-1 table. */
export type GstTreatment =
  | 'b2b' // registered buyer
  | 'b2c' // unregistered buyer or consumer
  | 'sez_with_payment'
  | 'sez_without_payment' // under LUT/bond, zero-rated
  | 'export_with_payment' // IGST paid, refund later
  | 'export_under_lut' // zero-rated, no tax
  | 'deemed_export';

export const GST_TREATMENTS: readonly GstTreatment[] = [
  'b2b',
  'b2c',
  'sez_with_payment',
  'sez_without_payment',
  'export_with_payment',
  'export_under_lut',
  'deemed_export',
];

export type TaxKind = 'gst' | 'exempt' | 'nil_rated' | 'non_gst';
export type RegistrationType = 'regular' | 'composition' | 'sez_unit' | 'sez_developer' | 'casual';

export interface RateInput {
  code: string;
  kind: TaxKind;
  /** GST rate in basis points (1800 = 18 %). */
  rateBp: number;
  /** Ad valorem cess in basis points. */
  cessBp: number;
  /** Specific cess per unit, in paise. */
  cessPerUnitPaise: number;
}

export interface GstLineInput {
  description?: string;
  hsnSac?: string;
  isService?: boolean;
  /** Quantity (may be fractional); needed for specific cess and qty × price. */
  quantity?: number;
  unitPricePaise?: number;
  /** Discount before tax (reduces the taxable value). */
  discountPaise?: number;
  /** Taxable value directly; overrides quantity × unit price − discount. */
  taxableValuePaise?: number;
  rate: RateInput;
  /** Purchases: input tax blocked under s.17(5) (motor vehicles, food, gifts…). */
  itcBlocked?: boolean;
}

export interface GstRegistrationInput {
  stateCode: string;
  registrationType: RegistrationType;
  aatoAbove5Cr: boolean;
  einvoiceFrom: string | null;
  roundOff: boolean;
  lutValidFrom: string | null;
  lutValidTo: string | null;
}

export interface GstDocumentInput {
  date: string;
  direction: GstDirection;
  treatment: GstTreatment;
  registration: GstRegistrationInput;
  /** Buyer's GSTIN on sales, vendor's on purchases. */
  counterpartyGstin?: string | null;
  /** State code where the supply is made (96 for outside India). */
  placeOfSupply: string;
  /** Tax paid by the recipient (RCM): purchases of GTA, legal, import of services… */
  reverseCharge?: boolean;
  lines: GstLineInput[];
}

export type SupplyType = 'intra' | 'inter';
export type Gstr1Table = '4A' | '4B' | '5A' | '6A' | '6B' | '6C' | '7' | '8';

export interface GstLineResult {
  index: number;
  rateCode: string;
  kind: TaxKind;
  hsnSac: string | null;
  taxablePaise: number;
  rateBp: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  cessPaise: number;
  taxPaise: number;
  totalPaise: number;
  /** Purchases: input tax that can be claimed (0 when blocked, RCM counts here too). */
  itcPaise: number;
  gstr1Table: Gstr1Table | null;
}

export interface GstIssue {
  level: 'error' | 'warning';
  code: string;
  message: string;
  line?: number;
}

/** A tax line for the journal: account by system key (resolved to an id by GstService). */
export interface GstPostingLine {
  systemKey: string;
  debitPaise: number;
  creditPaise: number;
  head: 'cgst' | 'sgst' | 'igst' | 'cess' | 'round_off';
}

export interface GstResult {
  supplyType: SupplyType;
  zeroRated: boolean;
  reverseCharge: boolean;
  gstr1Table: Gstr1Table | null;
  lines: GstLineResult[];
  totals: {
    taxablePaise: number;
    cgstPaise: number;
    sgstPaise: number;
    igstPaise: number;
    cessPaise: number;
    taxPaise: number;
    /** Tax the counterparty pays us (sales) or we pay the vendor (purchases); 0 under RCM. */
    chargedTaxPaise: number;
    roundOffPaise: number;
    /** Document total: taxable + charged tax + round-off. */
    totalPaise: number;
    itcPaise: number;
  };
  einvoiceRequired: boolean;
  ewayBillRequired: boolean;
  postingLines: GstPostingLine[];
  issues: GstIssue[];
  ok: boolean;
}

const ZERO_RATED: readonly GstTreatment[] = ['sez_without_payment', 'export_under_lut'];
const ALWAYS_INTER: readonly GstTreatment[] = [
  'sez_with_payment',
  'sez_without_payment',
  'export_with_payment',
  'export_under_lut',
];
const EINVOICE_TREATMENTS: readonly GstTreatment[] = [
  'b2b',
  'sez_with_payment',
  'sez_without_payment',
  'export_with_payment',
  'export_under_lut',
  'deemed_export',
];

/** Intra-state when the registration's state is the place of supply; SEZ and exports never are. */
export function supplyTypeOf(
  registrationState: string,
  placeOfSupply: string,
  treatment: GstTreatment,
): SupplyType {
  if (ALWAYS_INTER.includes(treatment)) return 'inter';
  return registrationState === placeOfSupply ? 'intra' : 'inter';
}

/**
 * Place of supply (IGST Act s.10, s.12): goods → delivery state; services → the
 * recipient's registered state, else the recipient's location; outside India → 96.
 */
export function placeOfSupplyFor(input: {
  isService: boolean;
  deliveryStateCode?: string | null;
  recipientGstin?: string | null;
  recipientStateCode?: string | null;
  outsideIndia?: boolean;
}): string | null {
  if (input.outsideIndia) return OUTSIDE_INDIA;
  const registered = input.recipientGstin ? input.recipientGstin.slice(0, 2) : null;
  if (input.isService) return registered ?? input.recipientStateCode ?? null;
  return input.deliveryStateCode ?? registered ?? input.recipientStateCode ?? null;
}

function lineTaxable(line: GstLineInput): number {
  if (line.taxableValuePaise !== undefined) return line.taxableValuePaise;
  const gross = roundPaise((line.quantity ?? 1) * (line.unitPricePaise ?? 0));
  return gross - (line.discountPaise ?? 0);
}

function gstr1TableFor(
  input: GstDocumentInput,
  supplyType: SupplyType,
  invoiceValue: number,
): Gstr1Table | null {
  if (input.direction !== 'sale') return null;
  switch (input.treatment) {
    case 'b2b':
      return input.reverseCharge ? '4B' : '4A';
    case 'deemed_export':
      return '6C';
    case 'sez_with_payment':
    case 'sez_without_payment':
      return '6B';
    case 'export_with_payment':
    case 'export_under_lut':
      return '6A';
    case 'b2c':
      return supplyType === 'inter' && invoiceValue > b2cLargeLimit(input.date) ? '5A' : '7';
  }
}

export function computeGst(input: GstDocumentInput): GstResult {
  const issues: GstIssue[] = [];
  const reg = input.registration;
  const sale = input.direction === 'sale';
  const reverseCharge = !!input.reverseCharge;
  const zeroRated = ZERO_RATED.includes(input.treatment);

  // ---- document checks ----
  if (input.lines.length === 0)
    issues.push({ level: 'error', code: 'gst.no_lines', message: 'Add at least one line' });
  const exporting = input.treatment.startsWith('export');
  if (exporting && input.placeOfSupply !== '96')
    issues.push({
      level: 'error',
      code: 'gst.export_place',
      message: 'Exports have place of supply 96 (outside India)',
    });
  if (!exporting && !isStateCode(input.placeOfSupply))
    issues.push({
      level: 'error',
      code: 'gst.place_of_supply',
      message: `${input.placeOfSupply} is not a valid place of supply`,
    });
  if (sale && reg.registrationType === 'composition')
    issues.push({
      level: 'error',
      code: 'gst.composition_sale',
      message: 'A composition registration cannot charge GST on sales (bill of supply)',
    });
  if (sale && reverseCharge && input.treatment !== 'b2b')
    issues.push({
      level: 'error',
      code: 'gst.rcm_needs_b2b',
      message: 'Reverse charge on a sale applies only to registered buyers',
    });

  const gstinRequired =
    (sale &&
      ['b2b', 'sez_with_payment', 'sez_without_payment', 'deemed_export'].includes(
        input.treatment,
      )) ||
    (!sale && input.treatment === 'b2b');
  if (input.counterpartyGstin) {
    const check = checkGstin(input.counterpartyGstin);
    if (!check.valid)
      issues.push({ level: 'error', code: 'gst.counterparty_gstin', message: check.problems[0] });
  } else if (gstinRequired) {
    issues.push({
      level: 'error',
      code: 'gst.gstin_missing',
      message: sale ? 'B2B, SEZ and deemed exports need the buyer GSTIN' : 'Vendor GSTIN missing',
    });
  }

  if (zeroRated) {
    const lutOk =
      !!reg.lutValidFrom &&
      reg.lutValidFrom <= input.date &&
      (!reg.lutValidTo || input.date <= reg.lutValidTo);
    if (sale && !lutOk)
      issues.push({
        level: 'error',
        code: 'gst.lut_missing',
        message: 'Zero-rated supply without tax needs a valid LUT on the registration',
      });
  }

  // Purchases from an unregistered vendor carry no GST unless reverse charge applies.
  const unregisteredVendor = !sale && !input.counterpartyGstin;

  // The supplier's state decides intra or inter: ours on sales; on purchases the vendor's
  // (from its GSTIN), else ours when the vendor is unregistered and its state is unknown.
  const supplierState = sale
    ? reg.stateCode
    : input.counterpartyGstin && isStateCode(input.counterpartyGstin.slice(0, 2))
      ? input.counterpartyGstin.slice(0, 2)
      : reg.stateCode;
  const supplyType = supplyTypeOf(supplierState, input.placeOfSupply, input.treatment);
  const hsnDigits = hsnDigitsRequired(input.date, reg.aatoAbove5Cr);
  const hsnRequired = sale && (reg.aatoAbove5Cr || input.treatment !== 'b2c');

  // ---- lines ----
  const lines: GstLineResult[] = input.lines.map((line, index) => {
    const n = index + 1;
    const taxable = lineTaxable(line);
    if (taxable < 0)
      issues.push({
        level: 'error',
        code: 'gst.negative_taxable',
        message: 'Discount is more than the line value',
        line: n,
      });
    const hsn = line.hsnSac?.trim() || null;
    if (hsn && !/^(\d{4}|\d{6}|\d{8})$/.test(hsn))
      issues.push({
        level: 'error',
        code: 'gst.hsn_format',
        message: 'HSN/SAC must be 4, 6 or 8 digits',
        line: n,
      });
    else if (hsn && hsn.length < hsnDigits && hsnRequired)
      issues.push({
        level: 'warning',
        code: 'gst.hsn_digits',
        message: `Use at least ${hsnDigits}-digit HSN/SAC for this turnover`,
        line: n,
      });
    else if (!hsn && hsnRequired && line.rate.kind !== 'non_gst')
      issues.push({
        level: 'warning',
        code: 'gst.hsn_missing',
        message: 'HSN/SAC missing',
        line: n,
      });
    if (hsn && line.isService && !hsn.startsWith('99'))
      issues.push({
        level: 'warning',
        code: 'gst.sac_prefix',
        message: 'Service codes (SAC) start with 99',
        line: n,
      });

    const taxed =
      line.rate.kind === 'gst' &&
      !zeroRated &&
      !(unregisteredVendor && !reverseCharge) &&
      !(sale && reg.registrationType === 'composition');
    if (unregisteredVendor && !reverseCharge && line.rate.kind === 'gst' && line.rate.rateBp > 0)
      issues.push({
        level: 'warning',
        code: 'gst.unregistered_vendor',
        message:
          'Unregistered vendors cannot charge GST; no tax computed (use reverse charge if it applies)',
        line: n,
      });

    let cgst = 0;
    let sgst = 0;
    let igst = 0;
    let cess = 0;
    if (taxed && taxable > 0) {
      if (supplyType === 'intra') {
        cgst = percentOf(taxable, line.rate.rateBp / 2);
        sgst = cgst;
      } else {
        igst = percentOf(taxable, line.rate.rateBp);
      }
      cess =
        percentOf(taxable, line.rate.cessBp) +
        roundPaise((line.quantity ?? 0) * line.rate.cessPerUnitPaise);
    }
    const tax = cgst + sgst + igst + cess;
    const itc = !sale && !line.itcBlocked ? tax : 0;
    const exemptLike = line.rate.kind !== 'gst';
    return {
      index: n,
      rateCode: line.rate.code,
      kind: line.rate.kind,
      hsnSac: hsn,
      taxablePaise: taxable,
      rateBp: line.rate.kind === 'gst' ? line.rate.rateBp : 0,
      cgstPaise: cgst,
      sgstPaise: sgst,
      igstPaise: igst,
      cessPaise: cess,
      taxPaise: tax,
      totalPaise: taxable + (reverseCharge ? 0 : tax),
      itcPaise: itc,
      gstr1Table: sale && exemptLike ? '8' : null,
    };
  });

  const sum = (pick: (l: GstLineResult) => number) => lines.reduce((t, l) => t + pick(l), 0);
  const taxablePaise = sum((l) => l.taxablePaise);
  const cgstPaise = sum((l) => l.cgstPaise);
  const sgstPaise = sum((l) => l.sgstPaise);
  const igstPaise = sum((l) => l.igstPaise);
  const cessPaise = sum((l) => l.cessPaise);
  const taxPaise = cgstPaise + sgstPaise + igstPaise + cessPaise;
  const chargedTaxPaise = reverseCharge ? 0 : taxPaise;
  const beforeRound = taxablePaise + chargedTaxPaise;
  const roundOffPaise = reg.roundOff ? roundToRupee(beforeRound) - beforeRound : 0;
  const totalPaise = beforeRound + roundOffPaise;
  const itcPaise = sum((l) => l.itcPaise);

  const gstr1Table = gstr1TableFor(input, supplyType, totalPaise);
  for (const line of lines) if (sale && !line.gstr1Table) line.gstr1Table = gstr1Table;

  const hasGoods = input.lines.some((l) => !l.isService);
  const consignmentValue = sum((l) => (l.kind === 'gst' ? l.taxablePaise + l.taxPaise : 0));
  const ewayBillRequired = hasGoods && consignmentValue > ewayBillLimit(input.date);
  const einvoiceRequired =
    sale &&
    !!reg.einvoiceFrom &&
    reg.einvoiceFrom <= input.date &&
    EINVOICE_TREATMENTS.includes(input.treatment);

  const postingLines = postingLinesFor(input.direction, reverseCharge, lines, roundOffPaise);
  return {
    supplyType,
    zeroRated,
    reverseCharge,
    gstr1Table,
    lines,
    totals: {
      taxablePaise,
      cgstPaise,
      sgstPaise,
      igstPaise,
      cessPaise,
      taxPaise,
      chargedTaxPaise,
      roundOffPaise,
      totalPaise,
      itcPaise,
    },
    einvoiceRequired,
    ewayBillRequired,
    postingLines,
    issues,
    ok: !issues.some((i) => i.level === 'error'),
  };
}

const HEADS = ['cgst', 'sgst', 'igst', 'cess'] as const;

/**
 * Tax lines of the document's journal (the party, revenue/expense and round-off lines
 * belong to the document). Sales: Cr output tax. Purchases: Dr input tax, blocked input
 * to "Ineligible input GST". Reverse charge (purchases): Dr input (claimable) and
 * Cr "GST payable - reverse charge" — the vendor is not paid the tax.
 */
function postingLinesFor(
  direction: GstDirection,
  reverseCharge: boolean,
  lines: GstLineResult[],
  roundOffPaise: number,
): GstPostingLine[] {
  const out: GstPostingLine[] = [];
  const add = (systemKey: string, head: GstPostingLine['head'], dr: number, cr: number) => {
    if (dr === 0 && cr === 0) return;
    const hit = out.find((l) => l.systemKey === systemKey && l.head === head);
    if (hit) {
      hit.debitPaise += dr;
      hit.creditPaise += cr;
    } else out.push({ systemKey, head, debitPaise: dr, creditPaise: cr });
  };
  for (const line of lines)
    for (const head of HEADS) {
      const amount = line[`${head}Paise`];
      if (!amount) continue;
      if (direction === 'sale') {
        if (!reverseCharge) add(`output_gst.${head}`, head, 0, amount);
        continue;
      }
      const claimable = line.itcPaise > 0;
      if (reverseCharge) {
        add('output_gst.rcm', head, 0, amount);
        add(claimable ? 'input_gst.rcm' : 'gst_ineligible_itc', head, amount, 0);
      } else {
        add(claimable ? `input_gst.${head}` : 'gst_ineligible_itc', head, amount, 0);
      }
    }
  if (roundOffPaise !== 0) {
    // Sales: a rounded-up total is extra income (credit); purchases the other way round.
    const upward = roundOffPaise > 0;
    const credit = direction === 'sale' ? upward : !upward;
    const amount = Math.abs(roundOffPaise);
    add('round_off', 'round_off', credit ? 0 : amount, credit ? amount : 0);
  }
  return out;
}
