/** Shapes returned by the B6 GST and compliance endpoints of accounting-service. */

export interface Heads {
  igstPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  cessPaise: number;
}
export interface TaxableHeads extends Heads {
  taxablePaise: number;
}

export interface Issue {
  level: 'error' | 'warning';
  code: string;
  message: string;
  documentId?: string;
  documentNo?: string;
}

export type ReturnType = 'gstr1' | 'gstr3b';

export interface Gstr1SectionRow extends Record<string, unknown> {
  id?: string;
  number?: string;
}

export interface Gstr1Section {
  id: string;
  section: string;
  rows: Gstr1SectionRow[];
  documentIds: string[];
  taxablePaise: number;
  taxPaise: number;
}

export interface SectionSummary {
  key: string;
  table: string;
  label: string;
  totals: TaxableHeads & { count: number };
}

export interface Utilisation {
  head: 'igst' | 'cgst' | 'sgst' | 'cess';
  liabilityPaise: number;
  fromIgstPaise: number;
  fromCgstPaise: number;
  fromSgstPaise: number;
  fromCessPaise: number;
  cashPaise: number;
}

export interface Gstr3bInput {
  outwardTaxable: TaxableHeads;
  outwardZeroRated: TaxableHeads;
  outwardNilExemptPaise: number;
  inwardRcm: TaxableHeads;
  outwardNonGstPaise: number;
  interStateUnregistered: Array<{ placeOfSupply: string; taxablePaise: number; igstPaise: number }>;
  itc: { importGoods: Heads; importServices: Heads; rcm: Heads; isd: Heads; other: Heads };
  reversals: { rules: Heads; others: Heads };
  ineligible: { section17_5: Heads; others: Heads };
  exemptInward: { interPaise: number; intraPaise: number };
  openingCredit: Heads;
  interest: Heads;
  lateFee: Heads;
}

export interface Gstr3bResult {
  netItc: Heads;
  creditAvailable: Heads;
  outwardTax: Heads;
  utilisation: Utilisation[];
  creditUsed: Heads;
  cashForTax: Heads;
  cashForRcm: Heads;
  closingCredit: Heads;
  totalCashPaise: number;
  warnings: string[];
}

export interface GstReturn {
  id: string;
  entityId: string;
  gstRegistrationId: string;
  gstin: string;
  returnType: ReturnType;
  period: string;
  periodFrom: string;
  periodTo: string;
  status: 'prepared' | 'filed';
  dueDate: string;
  summary: {
    totals?: TaxableHeads;
    sections?: SectionSummary[];
    input?: Gstr3bInput;
    result?: Gstr3bResult;
    deferredItc?: Heads;
    rcmSalesPaise?: number;
    notes?: string[];
    openingCreditFrom?: string | null;
    lateFeeSuggestionPaise?: { cgstPaise: number; sgstPaise: number } | null;
  };
  payload: Record<string, unknown> | null;
  documentIds: string[];
  issues: Issue[];
  preparedAt: string;
  preparedBy: string;
  filedOn: string | null;
  arn: string | null;
  filedBy: string | null;
  journalId: string | null;
  sections?: Gstr1Section[];
}

export interface CalendarRow {
  kind: 'gstr1' | 'gstr3b' | 'tds_payment' | 'form26q';
  label: string;
  gstRegistrationId: string | null;
  gstin: string | null;
  period: string;
  dueDate: string;
  status: 'not_prepared' | 'prepared' | 'filed' | 'paid' | 'partly_paid' | 'due' | 'nothing_due';
  returnId: string | null;
  arn: string | null;
  filedOn: string | null;
  daysLate: number;
  lateFeeEstimatePaise: number;
}

// ---------- 2B and ITC ----------

export type Gstr2bMatch = 'matched' | 'mismatch' | 'not_in_books';
export type Gstr2bAction = 'pending' | 'accepted' | 'disputed';

export interface Gstr2bEntry extends Heads {
  id: string;
  period: string;
  docType: 'inv' | 'cn' | 'dn';
  supplierGstin: string;
  supplierName: string | null;
  invoiceNo: string;
  invoiceDate: string;
  invoiceValuePaise: number;
  taxablePaise: number;
  reverseCharge: boolean;
  itcAvailable: boolean;
  itcReason: string | null;
  supplierFiledOn: string | null;
  matchStatus: Gstr2bMatch;
  billId: string | null;
  vendorCreditId: string | null;
  differences: string[];
  action: Gstr2bAction;
  actionNote: string | null;
  bookNo: string | null;
  bookDate: string | null;
}

export interface NotIn2bBill {
  billId: string;
  billNo: string;
  billDate: string;
  vendorId: string;
  vendorName: string;
  vendorGstin: string;
  vendorEmail: string | null;
  vendorPhone: string | null;
  itcPaise: number;
  totalPaise: number;
}

export interface FollowUp {
  vendorId: string;
  vendorName: string;
  email: string | null;
  subject: string;
  body: string;
}

export interface Gstr2bView {
  gstRegistrationId: string;
  gstin: string;
  period: string;
  lastImport: {
    fileName: string | null;
    generatedOn: string | null;
    rowsRead: number;
    importedAt: string;
    importedBy: string;
  } | null;
  counts: {
    matched: number;
    mismatch: number;
    notInBooks: number;
    notIn2b: number;
    accepted: number;
    disputed: number;
  };
  entries: Gstr2bEntry[];
  notIn2b: NotIn2bBill[];
  followUps: FollowUp[];
  problems?: string[];
}

export interface ItcRow {
  kind: 'bill' | 'expense' | 'vendor_credit' | 'reversal' | 'reclaim';
  id: string;
  documentNo: string;
  date: string;
  party: string;
  eligiblePaise: number;
  ineligiblePaise: number;
  in2b: 'matched' | 'mismatch' | 'not_in_2b' | 'n/a';
  reason: string | null;
  journalId: string | null;
  status: 'posted' | 'void';
}

export interface ItcRegister {
  rows: ItcRow[];
  strict: boolean;
  totals: {
    eligiblePaise: number;
    ineligiblePaise: number;
    reversedPaise: number;
    reclaimedPaise: number;
    notIn2bPaise: number;
  };
}

export type ItcReason =
  'rule_37' | 'section_17_5' | 'rule_42_43' | 'gifts_samples' | 'not_received' | 'other';

export interface ItcAdjustmentInput extends Partial<Heads> {
  gstRegistrationId: string;
  period: string;
  kind: 'reversal' | 'reclaim';
  reasonCode: ItcReason;
  billId?: string;
  reason: string;
}

export interface RcmRow extends Heads {
  sourceKind: 'bill' | 'expense';
  sourceId: string;
  documentNo: string;
  date: string;
  supplierName: string;
  supplierGstin: string | null;
  taxablePaise: number;
  itcClaimed: boolean;
  selfInvoiceNo: string | null;
}

// ---------- e-invoice and e-way bill ----------

export interface GspStatus {
  mode: 'none' | 'mock';
  direct: boolean;
  note: string;
}

export type EDocKind = 'invoice' | 'credit_note';

export interface EDocRow {
  documentKind: EDocKind;
  documentId: string;
  documentNo: string;
  date: string;
  customer: string;
  customerGstin: string | null;
  totalPaise: number;
  status: 'pending' | 'generated' | 'failed' | 'cancelled';
  irn: string | null;
  ackNo: string | null;
  ackDate: string | null;
  source: 'gsp' | 'manual' | 'test' | null;
  error: string | null;
  guidance: string | null;
  einvoiceId: string | null;
  cancellableUntil: string | null;
}

export interface EInvoice {
  id: string;
  documentKind: EDocKind;
  documentId: string;
  documentNo: string;
  status: 'generated' | 'cancelled' | 'failed';
  source: 'gsp' | 'manual' | 'test';
  irn: string | null;
  ackNo: string | null;
  ackDate: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  guidance: string | null;
}

export interface EIssue {
  code: string;
  message: string;
  guidance: string;
}

export interface JsonExport {
  fileName: string;
  payload: Record<string, unknown>;
  issues: EIssue[];
}

export type TransportMode = 'road' | 'rail' | 'air' | 'ship';

export interface EwayBill {
  id: string;
  documentKind: 'invoice' | 'challan';
  documentId: string;
  documentNo: string;
  status: 'active' | 'cancelled' | 'failed';
  source: 'gsp' | 'manual' | 'test';
  ewbNo: string | null;
  ewbDate: string | null;
  validUntil: string | null;
  fromPincode: string | null;
  toPincode: string | null;
  distanceKm: number;
  transportMode: TransportMode;
  vehicleType: 'regular' | 'odc';
  vehicleNo: string | null;
  transporterId: string | null;
  transporterName: string | null;
  partBHistory: Array<{
    at: string;
    vehicleNo: string | null;
    transporterId: string | null;
    fromPlace: string | null;
    reason: string;
    by: string;
  }>;
  extensions: Array<{ at: string; reason: string; validUntil: string }>;
  errorMessage: string | null;
  guidance: string | null;
  cancelledAt: string | null;
  createdAt: string;
}

export interface EwayCandidate {
  documentKind: 'invoice' | 'challan';
  documentId: string;
  documentNo: string;
  date: string;
  customer: string;
  valuePaise: number;
  required: boolean;
  ewayBill: EwayBill | null;
}

export interface EwayInput {
  documentKind: 'invoice' | 'challan';
  documentId: string;
  distanceKm: number;
  transportMode: TransportMode;
  vehicleType?: 'regular' | 'odc';
  vehicleNo?: string;
  transporterId?: string;
  transporterName?: string;
  transportDocNo?: string;
  transportDocDate?: string;
}

// ---------- TDS ----------

export interface TdsPayableRow {
  id: string;
  section: string;
  deducteeName: string;
  pan: string | null;
  txnDate: string;
  fy: string;
  quarter: number;
  basePaise: number;
  rateBp: number;
  tdsPaise: number;
  sourceKind: string;
  reference: string | null;
  challanId: string | null;
  challanLabel: string | null;
}

export interface TdsChallan {
  id: string;
  section: string;
  fy: string;
  quarter: number;
  taxPaise: number;
  surchargePaise: number;
  cessPaise: number;
  interestPaise: number;
  feePaise: number;
  otherPaise: number;
  totalPaise: number;
  challanDate: string;
  bsrCode: string;
  challanSerial: string;
  journalId: string | null;
  status: 'active' | 'void';
  notes: string | null;
  allocatedPaise: number;
  deductions: number;
}

export interface ChallanInput {
  entityId: string;
  section: string;
  taxPaise: number;
  interestPaise?: number;
  feePaise?: number;
  challanDate: string;
  bsrCode: string;
  challanSerial: string;
  paidFromAccountId?: string;
  deductionIds: string[];
  notes?: string;
}

export interface Form26q {
  fy: string;
  quarter: number;
  dueDate: string;
  deductions: number;
  challans: number;
  tdsPaise: number;
  depositedPaise: number;
  problems: Array<{ level: 'error' | 'warning'; message: string }>;
  files: Array<{ fileName: string; content: string }>;
}

export interface Form26asEntry {
  id: string;
  deductorName: string;
  deductorTan: string;
  section: string;
  txnDate: string;
  amountPaidPaise: number;
  taxPaise: number;
  bookingStatus: string | null;
  matchStatus: Gstr2bMatch;
  contactId: string | null;
  contactName: string | null;
  note: string | null;
}

export interface Form26asView {
  fy: string;
  lastImport: { fileName: string | null; importedAt: string; rowsRead: number } | null;
  counts: { matched: number; mismatch: number; notInBooks: number };
  totalPaise: number;
  entries: Form26asEntry[];
  problems?: string[];
}

export interface TcsRow {
  account: string;
  accountName: string;
  journalId: string;
  journalNo: string | null;
  date: string;
  narration: string | null;
  party: string | null;
  debitPaise: number;
  creditPaise: number;
}

export interface TcsRegister {
  items: TcsRow[];
  totals: { collectedPaise: number; gstTcsReceivablePaise: number; tcs206cReceivablePaise: number };
}
