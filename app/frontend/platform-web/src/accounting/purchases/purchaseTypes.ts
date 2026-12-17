import { Address } from '../contacts/contactTypes';
import { PaymentMode } from '../receivables/receivableTypes';
import { GstIssue, GstTreatment } from '../tax/taxTypes';

/** Books B4 purchases (accounting-service `/books/purchase-*`, `/books/bills`…). */

export interface PurchaseLine {
  id: string;
  lineNo: number;
  itemId: string | null;
  description: string | null;
  hsnSac: string | null;
  isService: boolean;
  quantity: number;
  unit: string | null;
  unitPricePaise: number;
  discountPaise: number;
  overallDiscountPaise: number;
  taxablePaise: number;
  taxCode: string;
  rateBp: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  cessPaise: number;
  amountPaise: number;
  itcPaise: number;
  itcBlocked: boolean;
  accountId: string;
  externalRefs: Record<string, string>;
  /** Foreign documents (B7): price and amount in the party's currency. */
  fcUnitPricePaise?: number | null;
  fcAmountPaise?: number | null;
}

/** GST header and totals shared by POs, bills and vendor credits. */
export interface PurchaseDocument {
  id: string;
  entityId: string;
  gstRegistrationId: string;
  vendorId: string;
  vendorName: string;
  referenceNo: string | null;
  gstTreatment: GstTreatment;
  placeOfSupply: string;
  vendorGstin: string | null;
  reverseCharge: boolean;
  supplyType: 'intra' | 'inter' | null;
  /** B7: INR unless the vendor deals in another currency. */
  currency: string;
  exchangeRate: string;
  fcTotalPaise: number | null;
  fcBalancePaise: number | null;
  subtotalPaise: number;
  discountPaise: number;
  overallDiscountPaise: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  cessPaise: number;
  roundOffPaise: number;
  totalPaise: number;
  notes: string | null;
  version: number;
}

/** A line as sent: item or free text. */
export interface PurchaseLineInput {
  itemId?: string;
  description?: string;
  hsnSac?: string;
  isService?: boolean;
  quantity: number;
  unit?: string;
  unitPricePaise?: number;
  discountPaise?: number;
  taxCode?: string;
  accountId?: string;
  itcBlocked?: boolean;
  purchaseOrderLineId?: string;
  receiveLineId?: string;
  landedCostReceiveId?: string;
}

export interface PurchaseHeaderInput {
  vendorId?: string;
  gstRegistrationId?: string;
  referenceNo?: string | null;
  gstTreatment?: GstTreatment;
  placeOfSupply?: string;
  reverseCharge?: boolean;
  overallDiscountPaise?: number;
  notes?: string | null;
  lines?: PurchaseLineInput[];
}

// ---------- purchase orders ----------

export type PoStatus = 'draft' | 'issued' | 'closed' | 'cancelled';
export type PoDisplayStatus =
  | 'draft'
  | 'issued'
  | 'partially_received'
  | 'received'
  | 'partially_billed'
  | 'billed'
  | 'closed'
  | 'cancelled';
export type PoTab = 'all' | PoDisplayStatus;
export type PoAction =
  'edit' | 'delete' | 'issue' | 'receive' | 'bill' | 'close' | 'reopen' | 'cancel';

export interface PurchaseOrder extends PurchaseDocument {
  poNo: string | null;
  poDate: string;
  expectedDate: string | null;
  status: PoStatus;
  displayStatus: PoDisplayStatus;
  deliveryAddress: Address | null;
  terms: string | null;
  statusNote: string | null;
}

export interface PoLine extends PurchaseLine {
  receivedQuantity: number;
  billedQuantity: number;
}

export interface PurchaseOrderView extends PurchaseOrder {
  lines: PoLine[];
  receives: Array<{
    id: string;
    receiveNo: string;
    receiveDate: string;
    status: string;
    valuePaise: number;
  }>;
  bills: Array<{
    id: string;
    billNo: string;
    billDate: string;
    status: string;
    totalPaise: number;
  }>;
  actions: PoAction[];
  issues: GstIssue[];
}

export interface PurchaseOrderInput extends PurchaseHeaderInput {
  poDate?: string;
  expectedDate?: string | null;
  terms?: string | null;
  issue?: boolean;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface PoPage extends Page<PurchaseOrder> {
  counts: Record<PoTab, number>;
}

// ---------- goods received ----------

export interface Receive {
  id: string;
  vendorId: string;
  vendorName: string;
  purchaseOrderId: string | null;
  purchaseOrderNo: string | null;
  receiveNo: string;
  receiveDate: string;
  status: 'posted' | 'void';
  source: 'manual' | 'wms' | 'import';
  externalId: string | null;
  valuePaise: number;
  notes: string | null;
  journalId: string;
  voidReason: string | null;
}

export interface ReceiveLine {
  id: string;
  lineNo: number;
  purchaseOrderLineId: string | null;
  itemId: string;
  itemName: string;
  description: string | null;
  quantity: number;
  unit: string | null;
  unitCostPaise: number;
  valuePaise: number;
  billedQuantity: number;
}

export interface ReceiveView extends Receive {
  lines: ReceiveLine[];
  journalNo: string | null;
}

export interface ReceiveInput {
  vendorId?: string;
  purchaseOrderId?: string;
  receiveDate: string;
  notes?: string;
  lines: Array<{
    itemId?: string;
    purchaseOrderLineId?: string;
    quantity: number;
    unitCostPaise?: number;
  }>;
}

// ---------- bills ----------

export type BillStatus = 'draft' | 'posted' | 'void';
export type BillDisplayStatus = 'draft' | 'open' | 'overdue' | 'partially_paid' | 'paid' | 'void';
export type BillTab = 'all' | BillDisplayStatus;

export interface BillLine extends PurchaseLine {
  purchaseOrderLineId: string | null;
  receiveLineId: string | null;
  landedCostReceiveId: string | null;
}

export interface Bill extends PurchaseDocument {
  billNo: string;
  billDate: string;
  dueDate: string;
  paymentTermsDays: number | null;
  status: BillStatus;
  displayStatus: BillDisplayStatus;
  purchaseOrderId: string | null;
  itcPaise: number;
  tdsSection: string | null;
  tdsRateBp: number;
  tdsBasePaise: number;
  tdsPaise: number;
  payablePaise: number;
  appliedPaise: number;
  balancePaise: number;
  msmeDueDate: string | null;
  matchStatus: 'not_applicable' | 'matched' | 'variance_accepted';
  matchNote: string | null;
  source: 'manual' | 'purchase_order' | 'wms' | 'import' | 'opening';
  journalId: string | null;
  voidedAt: string | null;
  voidReason: string | null;
}

export interface PayableApplication {
  id: string;
  vendorId: string;
  sourceKind: 'payment' | 'vendor_credit';
  paymentId: string | null;
  vendorCreditId: string | null;
  targetKind: 'bill' | 'refund';
  billId: string | null;
  amountPaise: number;
  appliedDate: string;
  refundMode: PaymentMode | null;
  referenceNo: string | null;
  note: string | null;
  journalId: string | null;
  status: 'active' | 'undone';
  sourceNo: string | null;
  billNo: string | null;
  journalNo: string | null;
}

export interface BillView extends Bill {
  lines: BillLine[];
  journalNo: string | null;
  purchaseOrderNo: string | null;
  applications: PayableApplication[];
  receiveMatches: Array<{
    id: string;
    receiveId: string;
    receiveNo: string;
    quantity: number;
    valuePaise: number;
  }>;
  landedCost: Array<{ id: string; receiveId: string; receiveNo: string; amountPaise: number }>;
  issues: GstIssue[];
}

export interface BillInput extends PurchaseHeaderInput {
  billNo?: string;
  billDate?: string;
  dueDate?: string;
  paymentTermsDays?: number | null;
  purchaseOrderId?: string | null;
  tdsSection?: string | null;
  /** Foreign vendors (B7): INR per unit; default the saved rate of the day. */
  exchangeRate?: string;
}

export interface BillPage extends Page<Bill> {
  counts: Record<BillTab, number>;
  outstandingPaise: number;
}

// ---------- vendor credits ----------

export type VendorCreditReason =
  'purchase_return' | 'discount' | 'price_correction' | 'deficiency' | 'cancellation' | 'other';
export type VendorCreditTab = 'all' | 'draft' | 'open' | 'closed' | 'void';

export interface VendorCredit extends PurchaseDocument {
  billId: string | null;
  creditNo: string | null;
  creditDate: string;
  status: 'draft' | 'posted' | 'void';
  reason: VendorCreditReason;
  itcPaise: number;
  appliedPaise: number;
  refundedPaise: number;
  balancePaise: number;
  journalId: string | null;
  voidReason: string | null;
}

export interface VendorCreditView extends VendorCredit {
  lines: PurchaseLine[];
  billNo: string | null;
  journalNo: string | null;
  applications: PayableApplication[];
  issues: GstIssue[];
}

export interface VendorCreditInput extends PurchaseHeaderInput {
  billId?: string | null;
  creditDate?: string;
  reason?: VendorCreditReason;
  post?: boolean;
}

// ---------- payments made ----------

export interface PaymentMade {
  id: string;
  vendorId: string;
  vendorName: string;
  paymentNo: string;
  paymentDate: string;
  status: 'posted' | 'void';
  mode: PaymentMode;
  referenceNo: string | null;
  chequeNo: string | null;
  paidThroughAccountId: string;
  amountPaise: number;
  bankChargesPaise: number;
  appliedPaise: number;
  refundedPaise: number;
  unappliedPaise: number;
  paymentRunId: string | null;
  notes: string | null;
  journalId: string;
  voidReason: string | null;
}

export interface PaymentMadeView extends PaymentMade {
  paidThroughName: string;
  journalNo: string | null;
  applications: PayableApplication[];
}

export interface BillAllocation {
  billId: string;
  amountPaise: number;
}

export interface PaymentMadeInput {
  vendorId: string;
  paymentDate: string;
  mode: PaymentMode;
  referenceNo?: string;
  chequeNo?: string;
  paidThroughAccountId: string;
  amountPaise: number;
  bankChargesPaise?: number;
  notes?: string;
  /** Foreign vendors (B7): the amount in their currency; allocations are then in it too. */
  fcAmountPaise?: number;
  allocations?: BillAllocation[];
}

export interface VendorCreditsAvailable {
  payments: Array<{ id: string; paymentNo: string; paymentDate: string; unappliedPaise: number }>;
  vendorCredits: Array<{ id: string; creditNo: string; creditDate: string; balancePaise: number }>;
  totalPaise: number;
}

// ---------- expenses ----------

export interface Expense {
  id: string;
  expenseDate: string;
  status: 'posted' | 'void';
  expenseAccountId: string;
  expenseAccountName: string;
  paidThroughAccountId: string;
  vendorId: string | null;
  vendorName: string | null;
  referenceNo: string | null;
  description: string | null;
  isService: boolean;
  hsnSac: string | null;
  taxCode: string | null;
  itcBlocked: boolean;
  reverseCharge: boolean;
  amountPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  cessPaise: number;
  itcPaise: number;
  totalPaise: number;
  notes: string | null;
  journalId: string;
  voidReason: string | null;
}

export interface ExpenseView extends Expense {
  paidThroughName: string;
  journalNo: string | null;
}

export interface ExpenseInput {
  expenseDate: string;
  expenseAccountId: string;
  paidThroughAccountId: string;
  vendorId?: string;
  amountPaise: number;
  taxCode?: string;
  hsnSac?: string;
  isService?: boolean;
  itcBlocked?: boolean;
  reverseCharge?: boolean;
  referenceNo?: string;
  description?: string;
  notes?: string;
}

export interface ExpensePage extends Page<Expense> {
  totalPaise: number;
}

// ---------- payment runs ----------

export type PaymentRunStatus = 'draft' | 'approved' | 'paid' | 'cancelled';

export interface PaymentRun {
  id: string;
  runNo: string;
  paymentDate: string;
  paidThroughAccountId: string;
  status: PaymentRunStatus;
  totalPaise: number;
  notes: string | null;
  createdBy: string;
  approvedBy: string | null;
  approvedAt: string | null;
  paidBy: string | null;
  paidAt: string | null;
  cancelReason: string | null;
  createdAt: string;
}

export interface PaymentRunItem {
  id: string;
  billId: string;
  vendorId: string;
  amountPaise: number;
  paymentId: string | null;
  billNo: string;
  billDate: string;
  dueDate: string;
  balancePaise: number;
  vendorName: string;
  paymentNo: string | null;
}

export interface PaymentRunView extends PaymentRun {
  items: PaymentRunItem[];
  vendors: number;
  problems: string[];
}

export interface PaymentRunInput {
  paymentDate: string;
  paidThroughAccountId: string;
  bills?: Array<{ billId: string; amountPaise?: number }>;
  dueBy?: string;
  notes?: string;
}

export interface PurchaseSettings {
  priceToleranceBp: number;
  quantityToleranceBp: number;
  requireReceipt: boolean;
}
