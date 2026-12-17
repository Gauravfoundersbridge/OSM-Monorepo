import { isRate, shortRate } from '../fx/fxForm';
import { foreignRate } from '../invoices/invoiceForm';
import { formatInr, paiseToInput, parseRupees } from '../../shared/format';
import { BadgeTone } from '../../shared/ui';
import { GstTreatment as ContactTreatment, Item } from '../contacts/contactTypes';
import { blankRow, InvoiceRow, salesLinesInput } from '../invoices/invoiceForm';
import { PaymentMode } from '../receivables/receivableTypes';
import { GstLineInput, GstTreatment } from '../tax/taxTypes';
import { Account } from '../types';
import {
  Bill,
  BillAllocation,
  BillDisplayStatus,
  BillInput,
  BillLine,
  ExpenseInput,
  PaymentMadeInput,
  PaymentRunStatus,
  PoDisplayStatus,
  PoLine,
  PurchaseLine,
  PurchaseOrder,
  PurchaseOrderInput,
  ReceiveInput,
  PurchaseLineInput,
  VendorCredit,
  VendorCreditInput,
  VendorCreditReason,
} from './purchaseTypes';

// ---------- labels ----------

export const PO_STATUS_LABELS: Record<PoDisplayStatus, string> = {
  draft: 'Draft',
  issued: 'Issued',
  partially_received: 'Partly received',
  received: 'Received',
  partially_billed: 'Partly billed',
  billed: 'Billed',
  closed: 'Closed',
  cancelled: 'Cancelled',
};
export const PO_STATUS_TONES: Record<PoDisplayStatus, BadgeTone> = {
  draft: 'neutral',
  issued: 'info',
  partially_received: 'warning',
  received: 'info',
  partially_billed: 'warning',
  billed: 'success',
  closed: 'neutral',
  cancelled: 'neutral',
};

export const BILL_STATUS_LABELS: Record<BillDisplayStatus, string> = {
  draft: 'Draft',
  open: 'Open',
  overdue: 'Overdue',
  partially_paid: 'Partially paid',
  paid: 'Paid',
  void: 'Void',
};
export const BILL_STATUS_TONES: Record<BillDisplayStatus, BadgeTone> = {
  draft: 'neutral',
  open: 'info',
  overdue: 'danger',
  partially_paid: 'warning',
  paid: 'success',
  void: 'neutral',
};

export const MATCH_LABELS: Record<Bill['matchStatus'], string> = {
  not_applicable: 'No purchase order',
  matched: 'Matched to order and receipt',
  variance_accepted: 'Differences accepted',
};

export const VENDOR_CREDIT_REASONS: Record<VendorCreditReason, string> = {
  purchase_return: 'Goods returned',
  discount: 'Discount after purchase',
  price_correction: 'Price correction',
  deficiency: 'Deficiency in goods or service',
  cancellation: 'Cancellation',
  other: 'Other',
};

export const CREDIT_STATUS: Record<VendorCreditDisplay, [string, BadgeTone]> = {
  draft: ['Draft', 'neutral'],
  open: ['Open', 'info'],
  closed: ['Closed', 'success'],
  void: ['Void', 'neutral'],
};

export type VendorCreditDisplay = 'draft' | 'open' | 'closed' | 'void';
export function vendorCreditStatus(
  c: Pick<VendorCredit, 'status' | 'balancePaise'>,
): VendorCreditDisplay {
  if (c.status !== 'posted') return c.status;
  return c.balancePaise > 0 ? 'open' : 'closed';
}

export const RUN_STATUS_LABELS: Record<PaymentRunStatus, string> = {
  draft: 'Draft',
  approved: 'Approved',
  paid: 'Paid',
  cancelled: 'Cancelled',
};
export const RUN_STATUS_TONES: Record<PaymentRunStatus, BadgeTone> = {
  draft: 'neutral',
  approved: 'info',
  paid: 'success',
  cancelled: 'neutral',
};

// ---------- defaults ----------

/** The purchase-side names of the GST treatments a purchase can carry. */
export const PURCHASE_TREATMENT_LABELS: Partial<Record<GstTreatment, string>> = {
  b2b: 'From a registered vendor (input credit)',
  b2c: 'From an unregistered vendor',
  sez_with_payment: 'From an SEZ unit',
  export_with_payment: 'Import (outside India)',
};

/** Treatment, reverse charge and place of supply of a purchase, as the service decides them. */
export function purchaseGstHeader(
  vendor: { gstTreatment: ContactTreatment } | undefined,
  registrationState: string,
  reverseChargeOverride: '' | 'yes' | 'no',
): { treatment: GstTreatment; reverseCharge: boolean; placeOfSupply: string } {
  const base = vendor
    ? purchaseTreatmentFor(vendor.gstTreatment)
    : { treatment: 'b2b' as GstTreatment, reverseCharge: false };
  return {
    treatment: base.treatment,
    reverseCharge: reverseChargeOverride ? reverseChargeOverride === 'yes' : base.reverseCharge,
    // We are the recipient: our state; imports are outside India (96).
    placeOfSupply: base.treatment === 'export_with_payment' ? '96' : registrationState,
  };
}

/** Same as the service: the vendor's treatment decides the purchase's (and reverse charge). */
export function purchaseTreatmentFor(vendor: ContactTreatment): {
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

/** Accounts a purchase line may debit: expenses, cost of goods, inventory and other assets. */
const COST_TYPES = new Set([
  'expense',
  'other_expense',
  'cost_of_goods_sold',
  'stock',
  'fixed_asset',
  'intangible_asset',
  'other_current_asset',
  'other_asset',
  'non_current_asset',
]);
export function costAccounts(accounts: Account[]): Account[] {
  return accounts.filter((a) => a.isActive && COST_TYPES.has(a.accountType) && !a.isControl);
}

/** Where a payment made can come from: bank, cash or credit card. */
export function paidThroughAccounts(accounts: Account[]): Account[] {
  return accounts.filter(
    (a) => a.isActive && (a.isBank || ['bank', 'cash', 'credit_card'].includes(a.accountType)),
  );
}

/** An expense can also be paid by an employee (Employee reimbursements). */
export function expensePaidThroughAccounts(accounts: Account[]): Account[] {
  return accounts.filter(
    (a) =>
      a.isActive &&
      (a.isBank ||
        ['bank', 'cash', 'credit_card'].includes(a.accountType) ||
        a.systemKey === 'employee_reimbursements'),
  );
}

// ---------- lines ----------

/** One editable purchase line (the sales row plus purchase links and blocked credit). */
export interface PurchaseRow extends InvoiceRow {
  itcBlocked: boolean;
  purchaseOrderLineId?: string;
  receiveLineId?: string;
  landedCostReceiveId?: string;
}

export function blankPurchaseRow(): PurchaseRow {
  return { ...blankRow(), itcBlocked: false };
}

/** Picking an item fills the line with its purchase side (price, description, account). */
export function rowWithPurchaseItem(row: PurchaseRow, item: Item | undefined): PurchaseRow {
  if (!item) return { ...row, itemId: '' };
  return {
    ...row,
    itemId: item.id,
    description: item.purchaseDescription || item.name,
    hsnSac: item.hsnSac ?? '',
    isService: item.itemType === 'service',
    unit: item.unit ?? '',
    price: item.purchasePricePaise != null ? paiseToInput(item.purchasePricePaise) : row.price,
    taxCode: item.taxCode ?? row.taxCode,
    accountId: item.purchaseAccountId ?? '',
  };
}

export function rowsFromPurchaseLines(
  lines: Array<PurchaseLine | BillLine>,
  rate: string | null = null,
): PurchaseRow[] {
  const minor = (paise: number) => (rate ? Math.round(paise / Number(rate)) : paise);
  return lines.map((l) => ({
    ...blankRow(),
    itemId: l.itemId ?? '',
    description: l.description ?? '',
    hsnSac: l.hsnSac ?? '',
    isService: l.isService,
    quantity: String(l.quantity),
    unit: l.unit ?? '',
    price:
      paiseToInput(rate ? (l.fcUnitPricePaise ?? minor(l.unitPricePaise)) : l.unitPricePaise) ||
      '0',
    discount: l.discountPaise ? paiseToInput(minor(l.discountPaise)) : '',
    taxCode: l.taxCode,
    accountId: l.accountId,
    itcBlocked: l.itcBlocked,
    purchaseOrderLineId:
      'purchaseOrderLineId' in l ? (l.purchaseOrderLineId ?? undefined) : undefined,
    receiveLineId: 'receiveLineId' in l ? (l.receiveLineId ?? undefined) : undefined,
    landedCostReceiveId:
      'landedCostReceiveId' in l ? (l.landedCostReceiveId ?? undefined) : undefined,
  }));
}

const isBlank = (r: InvoiceRow) => !r.itemId && !r.description.trim() && !r.price.trim();

/** Rows → API lines, GST preview lines (with blocked credit) and every problem. */
export function purchaseLinesInput(
  rows: PurchaseRow[],
  overallText: string,
  docLabel: string,
): {
  lines: PurchaseLineInput[];
  overallPaise: number;
  preview: GstLineInput[];
  problems: string[];
} {
  const built = salesLinesInput(rows, overallText, docLabel);
  const kept = rows.filter((r) => !isBlank(r));
  kept.forEach((r, i) => {
    if (!r.itemId && !r.accountId)
      built.problems.push(`Line ${i + 1}: choose the account it goes to`);
  });
  return {
    lines: built.lines.map((l, i) => {
      const r = kept[i];
      const { sourceLineId: _unused, ...line } = l;
      void _unused;
      return {
        ...line,
        itcBlocked: r.itcBlocked || undefined,
        purchaseOrderLineId: r.purchaseOrderLineId,
        receiveLineId: r.receiveLineId,
        landedCostReceiveId: r.landedCostReceiveId,
      };
    }),
    overallPaise: built.overallPaise,
    preview: built.preview.map((p, i) => ({ ...p, itcBlocked: kept[i]?.itcBlocked || undefined })),
    problems: built.problems,
  };
}

// ---------- bill form ----------

export interface BillFormState {
  vendorId: string;
  billNo: string;
  billDate: string;
  dueDate: string;
  dueTouched: boolean;
  termsDays: string;
  referenceNo: string;
  /** '' = the vendor's default; '-' = no TDS on this bill. */
  tdsSection: string;
  reverseCharge: '' | 'yes' | 'no';
  overallDiscount: string;
  notes: string;
  /** Foreign vendors (B7): INR per unit; blank = the saved rate of the day. */
  exchangeRate: string;
  rows: PurchaseRow[];
}

export function billFormFrom(
  bill: (Bill & { lines: BillLine[] }) | null,
  today: string,
): BillFormState {
  return {
    vendorId: bill?.vendorId ?? '',
    billNo: bill?.billNo ?? '',
    billDate: bill?.billDate ?? today,
    dueDate: bill?.dueDate ?? today,
    dueTouched: false,
    termsDays: bill?.paymentTermsDays != null ? String(bill.paymentTermsDays) : '',
    referenceNo: bill?.referenceNo ?? '',
    tdsSection: bill ? (bill.tdsSection ?? '-') : '',
    reverseCharge: bill ? (bill.reverseCharge ? 'yes' : 'no') : '',
    overallDiscount: bill?.overallDiscountPaise
      ? paiseToInput(
          foreignRate(bill)
            ? Math.round(bill.overallDiscountPaise / Number(foreignRate(bill)))
            : bill.overallDiscountPaise,
        )
      : '',
    notes: bill?.notes ?? '',
    exchangeRate: foreignRate(bill) ? shortRate(bill!.exchangeRate) : '',
    rows: bill?.lines.length
      ? rowsFromPurchaseLines(bill.lines, foreignRate(bill))
      : [blankPurchaseRow()],
  };
}

export function billInput(
  form: BillFormState,
  foreign = false,
): {
  input: BillInput | null;
  preview: GstLineInput[];
  problems: string[];
} {
  const problems: string[] = [];
  if (!form.vendorId) problems.push('Choose a vendor');
  if (!form.billNo.trim()) problems.push("Enter the vendor's bill number");
  if (!form.billDate) problems.push('Enter the bill date');
  if (form.dueDate && form.billDate && form.dueDate < form.billDate)
    problems.push('Due date is before the bill date');
  const built = purchaseLinesInput(form.rows, form.overallDiscount, 'bill');
  problems.push(...built.problems);
  if (foreign && form.exchangeRate.trim() && !isRate(form.exchangeRate))
    problems.push('Exchange rate must be a number above zero, up to 8 decimals');
  if (problems.length) return { input: null, preview: built.preview, problems };
  return {
    input: {
      vendorId: form.vendorId,
      billNo: form.billNo.trim(),
      billDate: form.billDate,
      dueDate: form.dueDate || undefined,
      paymentTermsDays: form.termsDays === '' ? null : Number(form.termsDays),
      referenceNo: form.referenceNo.trim() || null,
      ...(form.tdsSection ? { tdsSection: form.tdsSection === '-' ? null : form.tdsSection } : {}),
      ...(form.reverseCharge ? { reverseCharge: form.reverseCharge === 'yes' } : {}),
      overallDiscountPaise: built.overallPaise,
      notes: form.notes.trim() || null,
      ...(foreign && form.exchangeRate.trim() ? { exchangeRate: form.exchangeRate.trim() } : {}),
      lines: built.lines,
    },
    preview: built.preview,
    problems,
  };
}

/** "Line 1 (…): …" problems from a refused three-way match, without the closing hint. */
export function matchDifferences(errors: string[]): string[] {
  return errors.filter((e) => !e.startsWith('Correct the bill, or post it accepting'));
}

// ---------- purchase order form ----------

export interface PoFormState {
  vendorId: string;
  poDate: string;
  expectedDate: string;
  referenceNo: string;
  reverseCharge: '' | 'yes' | 'no';
  overallDiscount: string;
  terms: string;
  notes: string;
  rows: PurchaseRow[];
}

export function poFormFrom(
  po: (PurchaseOrder & { lines: PoLine[] }) | null,
  today: string,
): PoFormState {
  return {
    vendorId: po?.vendorId ?? '',
    poDate: po?.poDate ?? today,
    expectedDate: po?.expectedDate ?? '',
    referenceNo: po?.referenceNo ?? '',
    reverseCharge: po ? (po.reverseCharge ? 'yes' : 'no') : '',
    overallDiscount: po?.overallDiscountPaise ? paiseToInput(po.overallDiscountPaise) : '',
    terms: po?.terms ?? '',
    notes: po?.notes ?? '',
    rows: po?.lines.length ? rowsFromPurchaseLines(po.lines) : [blankPurchaseRow()],
  };
}

export function poInput(form: PoFormState): {
  input: PurchaseOrderInput | null;
  preview: GstLineInput[];
  problems: string[];
} {
  const problems: string[] = [];
  if (!form.vendorId) problems.push('Choose a vendor');
  if (!form.poDate) problems.push('Enter the order date');
  if (form.expectedDate && form.expectedDate < form.poDate)
    problems.push('Expected delivery is before the order date');
  const built = purchaseLinesInput(form.rows, form.overallDiscount, 'order');
  problems.push(...built.problems);
  if (problems.length) return { input: null, preview: built.preview, problems };
  return {
    input: {
      vendorId: form.vendorId,
      poDate: form.poDate,
      expectedDate: form.expectedDate || null,
      referenceNo: form.referenceNo.trim() || null,
      ...(form.reverseCharge ? { reverseCharge: form.reverseCharge === 'yes' } : {}),
      overallDiscountPaise: built.overallPaise,
      terms: form.terms.trim() || null,
      notes: form.notes.trim() || null,
      lines: built.lines,
    },
    preview: built.preview,
    problems,
  };
}

/** Quantities typed in the receive / bill dialogs → lines; blank or 0 skips the line. */
export function quantityLines(
  lines: PoLine[],
  typed: Record<string, string>,
  /** Left to receive or bill; over it is refused here only when given (the service has tolerances). */
  room?: (line: PoLine) => number,
): { lines: Array<{ lineId: string; quantity: number }>; problems: string[] } {
  const out: Array<{ lineId: string; quantity: number }> = [];
  const problems: string[] = [];
  for (const l of lines) {
    const text = (typed[l.id] ?? '').trim();
    if (!text) continue;
    if (!/^\d+(\.\d{1,4})?$/.test(text)) {
      problems.push(`Line ${l.lineNo}: quantity must be a number (up to 4 decimals)`);
      continue;
    }
    const q = Number(text);
    if (q === 0) continue;
    if (room && q > room(l) + 1e-9) problems.push(`Line ${l.lineNo}: only ${room!(l)} left`);
    else out.push({ lineId: l.id, quantity: q });
  }
  if (!out.length && !problems.length) problems.push('Enter a quantity on at least one line');
  return { lines: out, problems };
}

// ---------- payments made ----------

export function openBills<T extends Pick<Bill, 'status' | 'balancePaise'>>(bills: T[]): T[] {
  return bills.filter((b) => b.status === 'posted' && b.balancePaise > 0);
}

/** Same rule as the service: oldest due first, then bill date, then number. */
export function autoAllocateBills(
  bills: Array<Pick<Bill, 'id' | 'billNo' | 'billDate' | 'dueDate' | 'balancePaise'>>,
  amountPaise: number,
): Record<string, number> {
  const sorted = [...bills].sort(
    (a, b) =>
      a.dueDate.localeCompare(b.dueDate) ||
      a.billDate.localeCompare(b.billDate) ||
      a.billNo.localeCompare(b.billNo),
  );
  const out: Record<string, number> = {};
  let left = amountPaise;
  for (const b of sorted) {
    if (left <= 0) break;
    const take = Math.min(left, b.balancePaise);
    if (take > 0) out[b.id] = take;
    left -= take;
  }
  return out;
}

export interface PaymentMadeFormState {
  vendorId: string;
  paymentDate: string;
  mode: PaymentMode;
  referenceNo: string;
  chequeNo: string;
  paidThroughAccountId: string;
  amount: string;
  bankCharges: string;
  notes: string;
  allocations: Record<string, string>;
  allocationsTouched: boolean;
}

export function blankPaymentMade(today: string, vendorId = ''): PaymentMadeFormState {
  return {
    vendorId,
    paymentDate: today,
    mode: 'bank_transfer',
    referenceNo: '',
    chequeNo: '',
    paidThroughAccountId: '',
    amount: '',
    bankCharges: '',
    notes: '',
    allocations: {},
    allocationsTouched: false,
  };
}

const money = (text: string) => (text.trim() ? parseRupees(text) : 0);

/** Amounts typed against bills → allocations, with problems. */
export function billAllocationsFrom(
  typed: Record<string, string>,
  bills: Array<Pick<Bill, 'id' | 'billNo' | 'balancePaise'>>,
  availablePaise: number,
): { allocations: BillAllocation[]; problems: string[]; totalPaise: number } {
  const problems: string[] = [];
  const allocations: BillAllocation[] = [];
  for (const b of bills) {
    const text = typed[b.id] ?? '';
    if (!text.trim()) continue;
    const value = parseRupees(text);
    if (value === null) problems.push(`Bill ${b.billNo}: amount must be rupees`);
    else if (value > b.balancePaise)
      problems.push(`Bill ${b.billNo}: more than its balance of ${formatInr(b.balancePaise)}`);
    else if (value > 0) allocations.push({ billId: b.id, amountPaise: value });
  }
  const totalPaise = allocations.reduce((a, x) => a + x.amountPaise, 0);
  if (totalPaise > availablePaise)
    problems.push(
      `${formatInr(totalPaise)} is more than the ${formatInr(availablePaise)} available`,
    );
  return { allocations, problems, totalPaise };
}

export function paymentMadeInput(
  form: PaymentMadeFormState,
  eligible: Array<Pick<Bill, 'id' | 'billNo' | 'balancePaise'>>,
): {
  input: PaymentMadeInput | null;
  problems: string[];
  summary: { appliedPaise: number; advancePaise: number; totalOutPaise: number };
} {
  const problems: string[] = [];
  const amount = money(form.amount);
  const charges = money(form.bankCharges);
  if (!form.vendorId) problems.push('Choose a vendor');
  if (!form.paymentDate) problems.push('Enter the payment date');
  if (amount === null) problems.push('Amount must be rupees with up to 2 decimals');
  else if (amount <= 0) problems.push('Enter the amount paid');
  if (charges === null) problems.push('Bank charges must be rupees with up to 2 decimals');
  if (!form.paidThroughAccountId) problems.push('Choose the account it was paid from');
  if (form.mode === 'cheque' && !form.chequeNo.trim()) problems.push('Enter the cheque number');
  const alloc = billAllocationsFrom(form.allocations, eligible, amount ?? 0);
  problems.push(...alloc.problems);
  const summary = {
    appliedPaise: alloc.totalPaise,
    advancePaise: Math.max(0, (amount ?? 0) - alloc.totalPaise),
    totalOutPaise: (amount ?? 0) + (charges ?? 0),
  };
  if (problems.length) return { input: null, problems, summary };
  return {
    input: {
      vendorId: form.vendorId,
      paymentDate: form.paymentDate,
      mode: form.mode,
      referenceNo: form.referenceNo.trim() || undefined,
      chequeNo: form.mode === 'cheque' ? form.chequeNo.trim() : undefined,
      paidThroughAccountId: form.paidThroughAccountId,
      amountPaise: amount!,
      bankChargesPaise: charges || undefined,
      notes: form.notes.trim() || undefined,
      allocations: alloc.allocations,
    },
    problems,
    summary,
  };
}

// ---------- expenses ----------

export interface ExpenseFormState {
  expenseDate: string;
  expenseAccountId: string;
  paidThroughAccountId: string;
  vendorId: string;
  amount: string;
  taxCode: string;
  hsnSac: string;
  isService: boolean;
  itcBlocked: boolean;
  reverseCharge: boolean;
  referenceNo: string;
  description: string;
  notes: string;
}

export function blankExpense(today: string): ExpenseFormState {
  return {
    expenseDate: today,
    expenseAccountId: '',
    paidThroughAccountId: '',
    vendorId: '',
    amount: '',
    taxCode: '',
    hsnSac: '',
    isService: true,
    itcBlocked: false,
    reverseCharge: false,
    referenceNo: '',
    description: '',
    notes: '',
  };
}

export function expenseInput(form: ExpenseFormState): {
  input: ExpenseInput | null;
  problems: string[];
} {
  const problems: string[] = [];
  const amount = money(form.amount);
  if (!form.expenseDate) problems.push('Enter the date');
  if (!form.expenseAccountId) problems.push('Choose the expense account');
  if (!form.paidThroughAccountId) problems.push('Choose what it was paid through');
  if (amount === null) problems.push('Amount must be rupees with up to 2 decimals');
  else if (amount <= 0) problems.push('Enter the amount (before tax)');
  if (form.hsnSac.trim() && !/^(\d{4}|\d{6}|\d{8})$/.test(form.hsnSac.trim()))
    problems.push('HSN/SAC must be 4, 6 or 8 digits');
  if (problems.length) return { input: null, problems };
  return {
    input: {
      expenseDate: form.expenseDate,
      expenseAccountId: form.expenseAccountId,
      paidThroughAccountId: form.paidThroughAccountId,
      vendorId: form.vendorId || undefined,
      amountPaise: amount!,
      taxCode: form.taxCode || undefined,
      hsnSac: form.hsnSac.trim() || undefined,
      isService: form.isService,
      itcBlocked: form.taxCode ? form.itcBlocked || undefined : undefined,
      reverseCharge: form.taxCode ? form.reverseCharge || undefined : undefined,
      referenceNo: form.referenceNo.trim() || undefined,
      description: form.description.trim() || undefined,
      notes: form.notes.trim() || undefined,
    },
    problems,
  };
}

/** "200" (basis points) ↔ "2" (%). */
export function bpToPercent(bp: number): string {
  return String(bp / 100);
}
export function percentToBp(text: string): number | null {
  if (!/^\d+(\.\d{1,2})?$/.test(text.trim())) return null;
  const bp = Math.round(Number(text) * 100);
  return bp <= 5000 ? bp : null;
}

// ---------- manual goods received ----------

export interface ReceiveRow {
  key: number;
  itemId: string;
  quantity: string;
  unitCost: string;
}

let receiveKey = 0;
export function blankReceiveRow(): ReceiveRow {
  receiveKey += 1;
  return { key: receiveKey, itemId: '', quantity: '1', unitCost: '' };
}

export function receiveInput(
  vendorId: string,
  receiveDate: string,
  notes: string,
  rows: ReceiveRow[],
): { input: ReceiveInput | null; problems: string[] } {
  const problems: string[] = [];
  if (!vendorId) problems.push('Choose a vendor');
  if (!receiveDate) problems.push('Enter the date received');
  const kept = rows.filter((r) => r.itemId || r.unitCost.trim());
  if (!kept.length) problems.push('Add at least one item');
  const lines: ReceiveInput['lines'] = [];
  kept.forEach((r, i) => {
    const n = i + 1;
    const q = Number(r.quantity);
    const cost = r.unitCost.trim() ? parseRupees(r.unitCost) : undefined;
    if (!r.itemId) problems.push(`Line ${n}: choose the item`);
    if (!/^\d+(\.\d{1,4})?$/.test(r.quantity.trim()) || q <= 0)
      problems.push(`Line ${n}: quantity must be above 0 (up to 4 decimals)`);
    if (cost === null) problems.push(`Line ${n}: unit cost must be rupees with up to 2 decimals`);
    lines.push({ itemId: r.itemId, quantity: q, ...(cost != null ? { unitCostPaise: cost } : {}) });
  });
  if (problems.length) return { input: null, problems };
  return {
    input: { vendorId, receiveDate, notes: notes.trim() || undefined, lines },
    problems,
  };
}

// ---------- vendor credit form ----------

export interface VendorCreditFormState {
  vendorId: string;
  billId: string;
  creditDate: string;
  reason: VendorCreditReason;
  referenceNo: string;
  notes: string;
  rows: PurchaseRow[];
}

/** From an existing credit, or from a bill (its lines to cut down), or blank. */
export function vendorCreditFormFrom(
  credit: (VendorCredit & { lines: PurchaseLine[] }) | null,
  bill: (Bill & { lines: BillLine[] }) | null,
  today: string,
): VendorCreditFormState {
  const source = credit ?? bill;
  return {
    vendorId: source?.vendorId ?? '',
    billId: credit?.billId ?? bill?.id ?? '',
    creditDate: credit?.creditDate ?? today,
    reason: credit?.reason ?? 'purchase_return',
    referenceNo: credit?.referenceNo ?? '',
    notes: credit?.notes ?? '',
    rows: source?.lines.length
      ? rowsFromPurchaseLines(source.lines).map((r) => ({
          ...r,
          // From a bill, item lines take the service's account: the bill's, or Inventory
          // for received goods (the bill line itself sits on GRNI, which a credit cannot use).
          accountId: !credit && r.itemId ? '' : r.accountId,
          purchaseOrderLineId: undefined,
          receiveLineId: undefined,
          landedCostReceiveId: undefined,
        }))
      : [blankPurchaseRow()],
  };
}

export function vendorCreditInput(form: VendorCreditFormState): {
  input: VendorCreditInput | null;
  preview: GstLineInput[];
  problems: string[];
} {
  const problems: string[] = [];
  if (!form.vendorId) problems.push('Choose a vendor');
  if (!form.creditDate) problems.push('Enter the credit date');
  const built = purchaseLinesInput(form.rows, '', 'credit');
  problems.push(...built.problems);
  if (problems.length) return { input: null, preview: built.preview, problems };
  return {
    input: {
      vendorId: form.vendorId,
      billId: form.billId || null,
      creditDate: form.creditDate,
      reason: form.reason,
      referenceNo: form.referenceNo.trim() || null,
      notes: form.notes.trim() || null,
      lines: built.lines,
    },
    preview: built.preview,
    problems,
  };
}
