/** Shapes of accounting-service tax endpoints (docs/accounting/04-b2-tax.md). */

export type RegistrationType = 'regular' | 'composition' | 'sez_unit' | 'sez_developer' | 'casual';
export type TaxKind = 'gst' | 'exempt' | 'nil_rated' | 'non_gst';
export type GstDirection = 'sale' | 'purchase';
export type GstTreatment =
  | 'b2b'
  | 'b2c'
  | 'sez_with_payment'
  | 'sez_without_payment'
  | 'export_with_payment'
  | 'export_under_lut'
  | 'deemed_export';
export type DeducteeKind = 'individual_huf' | 'company' | 'firm' | 'other';

export interface GstState {
  code: string;
  name: string;
}

export interface GstinCheck {
  gstin: string;
  valid: boolean;
  stateCode: string | null;
  stateName: string | null;
  pan: string | null;
  problems: string[];
}

export interface GstAddress {
  line1?: string;
  line2?: string;
  city?: string;
  pincode?: string;
}

export interface GstRegistration {
  id: string;
  entityId: string;
  gstin: string;
  legalName: string;
  tradeName: string | null;
  stateCode: string;
  registrationType: RegistrationType;
  filingFrequency: 'monthly' | 'quarterly';
  effectiveFrom: string;
  cancelledOn: string | null;
  isPrimary: boolean;
  aatoAbove5Cr: boolean;
  einvoiceFrom: string | null;
  ewayBillEnabled: boolean;
  lutNumber: string | null;
  lutValidFrom: string | null;
  lutValidTo: string | null;
  roundOff: boolean;
  address: GstAddress | null;
  isActive: boolean;
  /** GSTR-3B: claim ITC only for bills matched in GSTR-2B (B6). */
  itcStrict: boolean;
  gspStatus: 'not_connected' | 'connected' | 'expired';
  portalUsername: string | null;
}

export type GstRegistrationInput = Partial<
  Omit<GstRegistration, 'id' | 'entityId' | 'stateCode' | 'gspStatus'>
>;

export interface TaxRate {
  id: string;
  entityId: string;
  code: string;
  name: string;
  kind: TaxKind;
  rateBp: number;
  cessBp: number;
  cessPerUnitPaise: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  isActive: boolean;
  isSystem: boolean;
}

export interface TaxRateInput {
  code: string;
  name: string;
  kind: TaxKind;
  rateBp: number;
  cessBp?: number;
  cessPerUnitPaise?: number;
  effectiveFrom: string;
}

export interface GstLineInput {
  description?: string;
  hsnSac?: string;
  isService?: boolean;
  quantity?: number;
  unitPricePaise?: number;
  discountPaise?: number;
  taxableValuePaise?: number;
  taxCode: string;
  itcBlocked?: boolean;
}

export interface GstComputeInput {
  entityId: string;
  gstRegistrationId?: string;
  date: string;
  direction: GstDirection;
  treatment: GstTreatment;
  counterpartyGstin?: string;
  placeOfSupply?: string;
  reverseCharge?: boolean;
  lines: GstLineInput[];
}

export interface GstIssue {
  level: 'error' | 'warning';
  code: string;
  message: string;
  line?: number;
}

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
  itcPaise: number;
  gstr1Table: string | null;
}

export interface GstComputation {
  supplyType: 'intra' | 'inter';
  zeroRated: boolean;
  reverseCharge: boolean;
  gstr1Table: string | null;
  placeOfSupply: string;
  registration: { id: string; gstin: string; stateCode: string };
  lines: GstLineResult[];
  totals: {
    taxablePaise: number;
    cgstPaise: number;
    sgstPaise: number;
    igstPaise: number;
    cessPaise: number;
    taxPaise: number;
    chargedTaxPaise: number;
    roundOffPaise: number;
    totalPaise: number;
    itcPaise: number;
  };
  einvoiceRequired: boolean;
  ewayBillRequired: boolean;
  postingLines: Array<{
    systemKey: string;
    head: string;
    debitPaise: number;
    creditPaise: number;
  }>;
  accounts: Array<{
    systemKey: string;
    accountId: string | null;
    code: string | null;
    name: string | null;
  }>;
  issues: GstIssue[];
  ok: boolean;
}

export interface TaxSettings {
  id?: string;
  entityId: string;
  tan: string | null;
  deductorCategory: string;
  responsiblePerson: string | null;
  responsibleDesignation: string | null;
  tdsEnabled: boolean;
  deducts194Q: boolean;
  tcs206C1HEnabled: boolean;
}

export type ThresholdMode =
  'single_or_annual' | 'annual' | 'monthly' | 'excess_over_annual' | 'annual_individual' | 'none';

export interface TdsSection {
  section: string;
  name: string;
  from: string;
  to?: string;
  rateIndividualBp: number;
  rateOtherBp: number;
  mode: ThresholdMode;
  singleLimitPaise?: number;
  limitPaise?: number;
  noPanRateBp: number;
  basis: string;
}

export interface DeducteeInput {
  entityId: string;
  partyId?: string;
  deducteeName: string;
  pan?: string;
  deducteeKind: DeducteeKind;
  section: string;
  date: string;
  amountPaise: number;
  nonFiler?: boolean;
}

export interface RecordDeductionInput extends DeducteeInput {
  sourceKind?: 'bill' | 'payment' | 'advance' | 'manual';
  reference?: string;
}

export type TdsReason =
  | 'normal'
  | 'below_threshold'
  | 'no_pan'
  | 'non_filer_206ab'
  | 'lower_certificate'
  | 'section_not_in_force';

export interface TdsComputation {
  section: string;
  sectionName: string | null;
  basis: string | null;
  applicable: boolean;
  amountPaise: number;
  taxableBasePaise: number;
  catchUpPaise: number;
  rateBp: number;
  certificateBasePaise: number;
  certificateRateBp: number | null;
  tdsPaise: number;
  reason: TdsReason;
  notes: string[];
  limitPaise: number | null;
  dueDate: string;
  deducteeKey: string;
  fy: string;
  quarter: number;
  history: {
    yearBasePaise: number;
    yearUntaxedPaise: number;
    monthBasePaise: number;
    monthUntaxedPaise: number;
  };
  certificate: {
    id: string;
    certificateNo: string;
    rateBp: number;
    remainingPaise: number;
  } | null;
}

export interface TdsDeduction {
  id: string;
  partyId: string | null;
  deducteeKey: string;
  deducteeName: string;
  pan: string | null;
  deducteeKind: DeducteeKind;
  section: string;
  txnDate: string;
  fy: string;
  quarter: number;
  basePaise: number;
  taxableBasePaise: number;
  rateBp: number;
  tdsPaise: number;
  reason: TdsReason;
  certificateId: string | null;
  sourceKind: 'bill' | 'payment' | 'advance' | 'manual';
  reference: string | null;
  challanId: string | null;
  status: 'active' | 'reversed';
  reversalReason: string | null;
  createdBy: string;
}

export interface TdsDeductionPage {
  items: TdsDeduction[];
  total: number;
  page: number;
  pageSize: number;
  totals: { basePaise: number; tdsPaise: number };
}

export interface ThresholdRow {
  section: string;
  sectionName: string | null;
  deducteeKey: string;
  deducteeName: string;
  pan: string | null;
  deductions: number;
  basePaise: number;
  taxableBasePaise: number;
  tdsPaise: number;
  limitPaise: number | null;
  mode: ThresholdMode | null;
  status: 'below' | 'crossed' | 'no_limit';
}

export interface TdsCertificate {
  id: string;
  partyId: string | null;
  deducteeName: string;
  pan: string;
  section: string;
  certificateNo: string;
  rateBp: number;
  limitPaise: number;
  validFrom: string;
  validTo: string;
  notes: string | null;
  isActive: boolean;
  usedPaise: number;
  remainingPaise: number;
}

export interface TdsCertificateInput {
  deducteeName: string;
  pan: string;
  section: string;
  certificateNo: string;
  rateBp: number;
  limitPaise: number;
  validFrom: string;
  validTo: string;
  notes?: string;
}
