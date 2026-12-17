import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  VersionColumn,
} from 'typeorm';
import { paiseTransformer } from '../common/money';
import { Address } from '../contacts/contacts.entities';
import { PaymentMode } from '../receivables/receivables.entities';
import { GstTreatment } from '../tax/gst-calculator';

/** numeric(18,4) quantity ↔ number. */
const quantityTransformer = {
  to: (value: number) => value,
  from: (value: string | null) => (value === null ? null : Number(value)),
};
const money = (name: string) =>
  Column({ name, type: 'bigint', transformer: paiseTransformer }) as PropertyDecorator;
const quantity = (name = 'quantity') =>
  Column({
    name,
    type: 'numeric',
    precision: 18,
    scale: 4,
    transformer: quantityTransformer,
  }) as PropertyDecorator;

export type PurchaseSource = 'manual' | 'wms' | 'import';
export type BillSource = 'manual' | 'purchase_order' | 'wms' | 'import' | 'opening';

/** Three-way match tolerances (Settings → Purchases). */
@Entity({ schema: 'books', name: 'purchase_settings' })
export class PurchaseSettings {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  /** Bill price may differ from the PO price by this much (100 = 1 %). */
  @Column({ name: 'price_tolerance_bp', type: 'integer' }) priceToleranceBp!: number;
  /** Bill quantity may exceed what was received by this much. */
  @Column({ name: 'quantity_tolerance_bp', type: 'integer' }) quantityToleranceBp!: number;
  /** Goods on a PO must be received before they are billed. */
  @Column({ name: 'require_receipt', type: 'boolean' }) requireReceipt!: boolean;
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

/** GST header shared by purchase orders, bills and vendor credits. */
abstract class PurchaseDocument {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'gst_registration_id', type: 'uuid' }) gstRegistrationId!: string;
  @Column({ name: 'vendor_id', type: 'uuid' }) vendorId!: string;
  @Column({ name: 'reference_no', type: 'varchar', length: 64, nullable: true })
  referenceNo!: string | null;
  @Column({ name: 'gst_treatment', type: 'varchar', length: 24 }) gstTreatment!: GstTreatment;
  @Column({ name: 'place_of_supply', type: 'char', length: 2 }) placeOfSupply!: string;
  @Column({ name: 'vendor_gstin', type: 'char', length: 15, nullable: true })
  vendorGstin!: string | null;
  @Column({ name: 'reverse_charge', type: 'boolean' }) reverseCharge!: boolean;
  @Column({ name: 'supply_type', type: 'varchar', length: 8, nullable: true })
  supplyType!: 'intra' | 'inter' | null;
  @Column({ type: 'char', length: 3 }) currency!: string;
  /** INR per unit of the currency on the document date (1 for INR), B7. */
  @Column({ name: 'exchange_rate', type: 'numeric', precision: 18, scale: 8, default: 1 })
  exchangeRate!: string;
  /** In the document's currency (cents); null for INR documents. */
  @Column({ name: 'fc_total_paise', type: 'bigint', nullable: true, transformer: paiseTransformer })
  fcTotalPaise!: number | null;
  /** Still owed in the document's currency (bills, vendor credits). */
  @Column({
    name: 'fc_balance_paise',
    type: 'bigint',
    nullable: true,
    transformer: paiseTransformer,
  })
  fcBalancePaise!: number | null;
  @money('subtotal_paise') subtotalPaise!: number;
  @money('discount_paise') discountPaise!: number;
  @money('overall_discount_paise') overallDiscountPaise!: number;
  @money('taxable_paise') taxablePaise!: number;
  @money('cgst_paise') cgstPaise!: number;
  @money('sgst_paise') sgstPaise!: number;
  @money('igst_paise') igstPaise!: number;
  @money('cess_paise') cessPaise!: number;
  @money('round_off_paise') roundOffPaise!: number;
  @money('total_paise') totalPaise!: number;
  @Column({ type: 'text', nullable: true }) notes!: string | null;
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

/** A priced line with GST (PO, bill, vendor credit). */
export abstract class PurchaseLine {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'line_no', type: 'integer' }) lineNo!: number;
  @Column({ name: 'item_id', type: 'uuid', nullable: true }) itemId!: string | null;
  @Column({ type: 'text', nullable: true }) description!: string | null;
  @Column({ name: 'hsn_sac', type: 'varchar', length: 8, nullable: true }) hsnSac!: string | null;
  @Column({ name: 'is_service', type: 'boolean' }) isService!: boolean;
  @quantity() quantity!: number;
  @Column({ type: 'varchar', length: 16, nullable: true }) unit!: string | null;
  @money('unit_price_paise') unitPricePaise!: number;
  @money('discount_paise') discountPaise!: number;
  @money('overall_discount_paise') overallDiscountPaise!: number;
  @money('taxable_paise') taxablePaise!: number;
  @Column({ name: 'tax_code', type: 'varchar', length: 32 }) taxCode!: string;
  @Column({ name: 'rate_bp', type: 'integer' }) rateBp!: number;
  @money('cgst_paise') cgstPaise!: number;
  @money('sgst_paise') sgstPaise!: number;
  @money('igst_paise') igstPaise!: number;
  @money('cess_paise') cessPaise!: number;
  /** Taxable value plus tax charged by the vendor (not under reverse charge). */
  @money('amount_paise') amountPaise!: number;
  /** Input tax we can claim on the line. */
  @money('itc_paise') itcPaise!: number;
  /** Blocked credit, CGST Act s.17(5): the tax becomes part of the cost. */
  @Column({ name: 'itc_blocked', type: 'boolean' }) itcBlocked!: boolean;
  /** Price and amount in the document's currency (cents); null for INR documents. */
  @Column({
    name: 'fc_unit_price_paise',
    type: 'bigint',
    nullable: true,
    transformer: paiseTransformer,
  })
  fcUnitPricePaise!: number | null;
  @Column({
    name: 'fc_amount_paise',
    type: 'bigint',
    nullable: true,
    transformer: paiseTransformer,
  })
  fcAmountPaise!: number | null;
  /** Expense, inventory or asset account debited (credited on a vendor credit). */
  @Column({ name: 'account_id', type: 'uuid' }) accountId!: string;
  /** Ids in other modules, e.g. { "wms.poLineId": "…" }. */
  @Column({ name: 'external_refs', type: 'jsonb' }) externalRefs!: Record<string, string>;
}

// ---------- purchase orders ----------

export type PurchaseOrderStatus = 'draft' | 'issued' | 'closed' | 'cancelled';
/** What users see, from status and received / billed quantities. */
export type PurchaseOrderDisplayStatus =
  | 'draft'
  | 'issued'
  | 'partially_received'
  | 'received'
  | 'partially_billed'
  | 'billed'
  | 'closed'
  | 'cancelled';

@Entity({ schema: 'books', name: 'purchase_orders' })
export class PurchaseOrder extends PurchaseDocument {
  @Column({ name: 'po_no', type: 'varchar', length: 40, nullable: true }) poNo!: string | null;
  @Column({ name: 'po_date', type: 'date' }) poDate!: string;
  @Column({ name: 'expected_date', type: 'date', nullable: true }) expectedDate!: string | null;
  @Column({ type: 'varchar', length: 12 }) status!: PurchaseOrderStatus;
  /** Where the goods go (our warehouse). */
  @Column({ name: 'delivery_address', type: 'jsonb', nullable: true })
  deliveryAddress!: Address | null;
  @Column({ type: 'text', nullable: true }) terms!: string | null;
  @Column({ name: 'status_note', type: 'text', nullable: true }) statusNote!: string | null;
  @Column({ type: 'varchar', length: 12 }) source!: PurchaseSource;
  /** Ids in other modules, e.g. { "wms.poId": "…" }. */
  @Column({ name: 'external_refs', type: 'jsonb' }) externalRefs!: Record<string, string>;
  @Column({ name: 'issued_at', type: 'timestamptz', nullable: true }) issuedAt!: Date | null;
}

@Entity({ schema: 'books', name: 'purchase_order_lines' })
export class PurchaseOrderLine extends PurchaseLine {
  @Column({ name: 'purchase_order_id', type: 'uuid' }) purchaseOrderId!: string;
}

// ---------- goods received ----------

/** Goods received from a vendor (Zoho "Purchase Receive"). Posted when saved. */
@Entity({ schema: 'books', name: 'purchase_receives' })
export class PurchaseReceive {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'vendor_id', type: 'uuid' }) vendorId!: string;
  @Column({ name: 'purchase_order_id', type: 'uuid', nullable: true })
  purchaseOrderId!: string | null;
  @Column({ name: 'receive_no', type: 'varchar', length: 40 }) receiveNo!: string;
  @Column({ name: 'receive_date', type: 'date' }) receiveDate!: string;
  @Column({ type: 'varchar', length: 12 }) status!: 'posted' | 'void';
  @Column({ type: 'varchar', length: 12 }) source!: PurchaseSource;
  /** The warehouse's receipt (GRN) id: sending it again returns this receive. */
  @Column({ name: 'external_id', type: 'varchar', length: 100, nullable: true })
  externalId!: string | null;
  @Column({ name: 'external_refs', type: 'jsonb' }) externalRefs!: Record<string, string>;
  /** Cost booked to inventory (Dr Inventory, Cr GRNI). */
  @money('value_paise') valuePaise!: number;
  @Column({ type: 'text', nullable: true }) notes!: string | null;
  @Column({ name: 'journal_id', type: 'uuid' }) journalId!: string;
  @Column({ name: 'voided_at', type: 'timestamptz', nullable: true }) voidedAt!: Date | null;
  @Column({ name: 'voided_by', type: 'varchar', length: 128, nullable: true })
  voidedBy!: string | null;
  @Column({ name: 'void_reason', type: 'text', nullable: true }) voidReason!: string | null;
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

@Entity({ schema: 'books', name: 'purchase_receive_lines' })
export class PurchaseReceiveLine {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'receive_id', type: 'uuid' }) receiveId!: string;
  @Column({ name: 'line_no', type: 'integer' }) lineNo!: number;
  @Column({ name: 'purchase_order_line_id', type: 'uuid', nullable: true })
  purchaseOrderLineId!: string | null;
  @Column({ name: 'item_id', type: 'uuid' }) itemId!: string;
  @Column({ type: 'text', nullable: true }) description!: string | null;
  @quantity() quantity!: number;
  @Column({ type: 'varchar', length: 16, nullable: true }) unit!: string | null;
  /** Cost per unit before tax: the PO's net price, else the item's purchase price. */
  @money('unit_cost_paise') unitCostPaise!: number;
  @money('value_paise') valuePaise!: number;
  /** Inventory account debited. */
  @Column({ name: 'account_id', type: 'uuid' }) accountId!: string;
  @Column({ name: 'external_refs', type: 'jsonb' }) externalRefs!: Record<string, string>;
}

// ---------- bills ----------

export type BillStatus = 'draft' | 'posted' | 'void';
export type BillDisplayStatus = 'draft' | 'open' | 'overdue' | 'partially_paid' | 'paid' | 'void';
export type MatchStatus = 'not_applicable' | 'matched' | 'variance_accepted';

/** A vendor's bill (Zoho "Bills"). Carries the vendor's own number; posting books it. */
@Entity({ schema: 'books', name: 'bills' })
export class Bill extends PurchaseDocument {
  /** The vendor's invoice number (unique per vendor unless void). */
  @Column({ name: 'bill_no', type: 'varchar', length: 64 }) billNo!: string;
  @Column({ name: 'bill_date', type: 'date' }) billDate!: string;
  @Column({ name: 'due_date', type: 'date' }) dueDate!: string;
  @Column({ name: 'payment_terms_days', type: 'integer', nullable: true })
  paymentTermsDays!: number | null;
  @Column({ type: 'varchar', length: 12 }) status!: BillStatus;
  @Column({ name: 'purchase_order_id', type: 'uuid', nullable: true })
  purchaseOrderId!: string | null;
  @money('itc_paise') itcPaise!: number;
  /** TDS deducted on this bill (section, rate, base = taxable value, amount). */
  @Column({ name: 'tds_section', type: 'varchar', length: 12, nullable: true })
  tdsSection!: string | null;
  @Column({ name: 'tds_rate_bp', type: 'integer' }) tdsRateBp!: number;
  @money('tds_base_paise') tdsBasePaise!: number;
  @money('tds_paise') tdsPaise!: number;
  @Column({ name: 'tds_deduction_id', type: 'uuid', nullable: true })
  tdsDeductionId!: string | null;
  /** What we owe the vendor: total − TDS. */
  @money('payable_paise') payablePaise!: number;
  @money('applied_paise') appliedPaise!: number;
  @money('balance_paise') balancePaise!: number;
  /** Micro or small vendor: pay by this date (MSMED Act s.15; Income-tax s.43B(h)). */
  @Column({ name: 'msme_due_date', type: 'date', nullable: true }) msmeDueDate!: string | null;
  @Column({ name: 'match_status', type: 'varchar', length: 20 }) matchStatus!: MatchStatus;
  @Column({ name: 'match_note', type: 'text', nullable: true }) matchNote!: string | null;
  @Column({ type: 'varchar', length: 16 }) source!: BillSource;
  @Column({ name: 'external_refs', type: 'jsonb' }) externalRefs!: Record<string, string>;
  @Column({ name: 'journal_id', type: 'uuid', nullable: true }) journalId!: string | null;
  @Column({ name: 'posted_at', type: 'timestamptz', nullable: true }) postedAt!: Date | null;
  @Column({ name: 'posted_by', type: 'varchar', length: 128, nullable: true })
  postedBy!: string | null;
  @Column({ name: 'voided_at', type: 'timestamptz', nullable: true }) voidedAt!: Date | null;
  @Column({ name: 'voided_by', type: 'varchar', length: 128, nullable: true })
  voidedBy!: string | null;
  @Column({ name: 'void_reason', type: 'text', nullable: true }) voidReason!: string | null;
}

@Entity({ schema: 'books', name: 'bill_lines' })
export class BillLine extends PurchaseLine {
  @Column({ name: 'bill_id', type: 'uuid' }) billId!: string;
  /** The PO line it bills (three-way match). */
  @Column({ name: 'purchase_order_line_id', type: 'uuid', nullable: true })
  purchaseOrderLineId!: string | null;
  /** A received line it bills, when chosen directly (receipts without a PO). */
  @Column({ name: 'receive_line_id', type: 'uuid', nullable: true })
  receiveLineId!: string | null;
  /** Freight, duty… added to the cost of the goods of this receive (landed cost). */
  @Column({ name: 'landed_cost_receive_id', type: 'uuid', nullable: true })
  landedCostReceiveId!: string | null;
}

/** Which received goods a bill line cleared from GRNI, and at what received value. */
@Entity({ schema: 'books', name: 'bill_receive_matches' })
export class BillReceiveMatch {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'bill_id', type: 'uuid' }) billId!: string;
  @Column({ name: 'bill_line_id', type: 'uuid' }) billLineId!: string;
  @Column({ name: 'receive_id', type: 'uuid' }) receiveId!: string;
  @Column({ name: 'receive_line_id', type: 'uuid' }) receiveLineId!: string;
  @quantity() quantity!: number;
  @money('value_paise') valuePaise!: number;
}

@Entity({ schema: 'books', name: 'landed_cost_allocations' })
export class LandedCostAllocation {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'bill_id', type: 'uuid' }) billId!: string;
  @Column({ name: 'bill_line_id', type: 'uuid' }) billLineId!: string;
  @Column({ name: 'receive_id', type: 'uuid' }) receiveId!: string;
  @Column({ name: 'receive_line_id', type: 'uuid' }) receiveLineId!: string;
  @money('amount_paise') amountPaise!: number;
}

// ---------- vendor credits ----------

export const VENDOR_CREDIT_REASONS = [
  'purchase_return',
  'discount',
  'price_correction',
  'deficiency',
  'cancellation',
  'other',
] as const;
export type VendorCreditReason = (typeof VENDOR_CREDIT_REASONS)[number];

/** Credit from a vendor (Zoho "Vendor Credits"; our debit note under GST). */
@Entity({ schema: 'books', name: 'vendor_credits' })
export class VendorCredit extends PurchaseDocument {
  /** The bill it corrects, if any. */
  @Column({ name: 'bill_id', type: 'uuid', nullable: true }) billId!: string | null;
  @Column({ name: 'credit_no', type: 'varchar', length: 40, nullable: true })
  creditNo!: string | null;
  @Column({ name: 'credit_date', type: 'date' }) creditDate!: string;
  @Column({ type: 'varchar', length: 12 }) status!: 'draft' | 'posted' | 'void';
  @Column({ type: 'varchar', length: 24 }) reason!: VendorCreditReason;
  @money('itc_paise') itcPaise!: number;
  @money('applied_paise') appliedPaise!: number;
  @money('refunded_paise') refundedPaise!: number;
  @money('balance_paise') balancePaise!: number;
  @Column({ name: 'journal_id', type: 'uuid', nullable: true }) journalId!: string | null;
  @Column({ name: 'posted_at', type: 'timestamptz', nullable: true }) postedAt!: Date | null;
  @Column({ name: 'posted_by', type: 'varchar', length: 128, nullable: true })
  postedBy!: string | null;
  @Column({ name: 'voided_at', type: 'timestamptz', nullable: true }) voidedAt!: Date | null;
  @Column({ name: 'voided_by', type: 'varchar', length: 128, nullable: true })
  voidedBy!: string | null;
  @Column({ name: 'void_reason', type: 'text', nullable: true }) voidReason!: string | null;
}

@Entity({ schema: 'books', name: 'vendor_credit_lines' })
export class VendorCreditLine extends PurchaseLine {
  @Column({ name: 'vendor_credit_id', type: 'uuid' }) vendorCreditId!: string;
}

// ---------- payments made ----------

/** Money paid to a vendor (Zoho "Payments Made"). Posted when saved. */
@Entity({ schema: 'books', name: 'payments_made' })
export class PaymentMade {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'vendor_id', type: 'uuid' }) vendorId!: string;
  @Column({ name: 'payment_no', type: 'varchar', length: 40 }) paymentNo!: string;
  @Column({ name: 'payment_date', type: 'date' }) paymentDate!: string;
  @Column({ type: 'varchar', length: 12 }) status!: 'posted' | 'void';
  @Column({ type: 'varchar', length: 16 }) mode!: PaymentMode;
  @Column({ name: 'reference_no', type: 'varchar', length: 64, nullable: true })
  referenceNo!: string | null;
  @Column({ name: 'cheque_no', type: 'varchar', length: 16, nullable: true })
  chequeNo!: string | null;
  /** Foreign payments (B7): currency, rate on the payment date, amount in that currency. */
  @Column({ type: 'char', length: 3, default: 'INR' }) currency!: string;
  @Column({ name: 'exchange_rate', type: 'numeric', precision: 18, scale: 8, default: 1 })
  exchangeRate!: string;
  @Column({
    name: 'fc_amount_paise',
    type: 'bigint',
    nullable: true,
    transformer: paiseTransformer,
  })
  fcAmountPaise!: number | null;
  /** Realised exchange gain (positive) or loss (negative) in paise. */
  @Column({ name: 'fx_gain_paise', type: 'bigint', default: 0, transformer: paiseTransformer })
  fxGainPaise!: number;
  /** Bank, cash or credit card account the money left from. */
  @Column({ name: 'paid_through_account_id', type: 'uuid' }) paidThroughAccountId!: string;
  /** What the vendor gets. */
  @money('amount_paise') amountPaise!: number;
  /** Charged by our bank on top; our expense. */
  @money('bank_charges_paise') bankChargesPaise!: number;
  @money('applied_paise') appliedPaise!: number;
  @money('refunded_paise') refundedPaise!: number;
  /** Spare: an advance to the vendor until applied to bills or refunded. */
  @money('unapplied_paise') unappliedPaise!: number;
  @Column({ name: 'payment_run_id', type: 'uuid', nullable: true }) paymentRunId!: string | null;
  @Column({ type: 'text', nullable: true }) notes!: string | null;
  @Column({ name: 'journal_id', type: 'uuid' }) journalId!: string;
  @Column({ name: 'voided_at', type: 'timestamptz', nullable: true }) voidedAt!: Date | null;
  @Column({ name: 'voided_by', type: 'varchar', length: 128, nullable: true })
  voidedBy!: string | null;
  @Column({ name: 'void_reason', type: 'text', nullable: true }) voidReason!: string | null;
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

export type PayableSource = 'payment' | 'vendor_credit';

/**
 * One use of a vendor payment or vendor credit: on a bill, or refunded by the vendor.
 * Same rules as receivable applications (B3c), on the payable side.
 */
@Entity({ schema: 'books', name: 'payable_applications' })
export class PayableApplication {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'vendor_id', type: 'uuid' }) vendorId!: string;
  @Column({ name: 'source_kind', type: 'varchar', length: 14 }) sourceKind!: PayableSource;
  @Column({ name: 'payment_id', type: 'uuid', nullable: true }) paymentId!: string | null;
  @Column({ name: 'vendor_credit_id', type: 'uuid', nullable: true })
  vendorCreditId!: string | null;
  @Column({ name: 'target_kind', type: 'varchar', length: 8 }) targetKind!: 'bill' | 'refund';
  @Column({ name: 'bill_id', type: 'uuid', nullable: true }) billId!: string | null;
  @money('amount_paise') amountPaise!: number;
  /** Foreign amount settled (B7); null for INR. */
  @Column({
    name: 'fc_amount_paise',
    type: 'bigint',
    nullable: true,
    transformer: paiseTransformer,
  })
  fcAmountPaise!: number | null;
  @Column({ name: 'applied_date', type: 'date' }) appliedDate!: string;
  @Column({ name: 'refund_account_id', type: 'uuid', nullable: true })
  refundAccountId!: string | null;
  @Column({ name: 'refund_mode', type: 'varchar', length: 16, nullable: true })
  refundMode!: PaymentMode | null;
  @Column({ name: 'reference_no', type: 'varchar', length: 64, nullable: true })
  referenceNo!: string | null;
  @Column({ type: 'text', nullable: true }) note!: string | null;
  @Column({ name: 'journal_id', type: 'uuid', nullable: true }) journalId!: string | null;
  @Column({ type: 'varchar', length: 10 }) status!: 'active' | 'undone';
  @Column({ name: 'undo_journal_id', type: 'uuid', nullable: true })
  undoJournalId!: string | null;
  @Column({ name: 'undone_at', type: 'timestamptz', nullable: true }) undoneAt!: Date | null;
  @Column({ name: 'undone_by', type: 'varchar', length: 128, nullable: true })
  undoneBy!: string | null;
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
}

// ---------- expenses ----------

/** A direct expense (Zoho "Expenses"): paid on the spot, no bill. Posted when saved. */
@Entity({ schema: 'books', name: 'expenses' })
export class Expense {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'expense_date', type: 'date' }) expenseDate!: string;
  @Column({ type: 'varchar', length: 12 }) status!: 'posted' | 'void';
  @Column({ name: 'expense_account_id', type: 'uuid' }) expenseAccountId!: string;
  /** Bank, cash, credit card, or Employee reimbursements (paid by an employee). */
  @Column({ name: 'paid_through_account_id', type: 'uuid' }) paidThroughAccountId!: string;
  @Column({ name: 'vendor_id', type: 'uuid', nullable: true }) vendorId!: string | null;
  @Column({ name: 'gst_registration_id', type: 'uuid', nullable: true })
  gstRegistrationId!: string | null;
  @Column({ name: 'reference_no', type: 'varchar', length: 64, nullable: true })
  referenceNo!: string | null;
  @Column({ type: 'text', nullable: true }) description!: string | null;
  @Column({ name: 'is_service', type: 'boolean' }) isService!: boolean;
  @Column({ name: 'hsn_sac', type: 'varchar', length: 8, nullable: true }) hsnSac!: string | null;
  /** GST rate; empty when the expense carries no GST. */
  @Column({ name: 'tax_code', type: 'varchar', length: 32, nullable: true })
  taxCode!: string | null;
  @Column({ name: 'itc_blocked', type: 'boolean' }) itcBlocked!: boolean;
  @Column({ name: 'gst_treatment', type: 'varchar', length: 24, nullable: true })
  gstTreatment!: GstTreatment | null;
  @Column({ name: 'place_of_supply', type: 'char', length: 2, nullable: true })
  placeOfSupply!: string | null;
  @Column({ name: 'vendor_gstin', type: 'char', length: 15, nullable: true })
  vendorGstin!: string | null;
  @Column({ name: 'reverse_charge', type: 'boolean' }) reverseCharge!: boolean;
  /** Before tax. */
  @money('amount_paise') amountPaise!: number;
  @money('cgst_paise') cgstPaise!: number;
  @money('sgst_paise') sgstPaise!: number;
  @money('igst_paise') igstPaise!: number;
  @money('cess_paise') cessPaise!: number;
  @money('itc_paise') itcPaise!: number;
  /** Paid: amount plus tax charged (no tax under reverse charge). */
  @money('total_paise') totalPaise!: number;
  @Column({ name: 'external_refs', type: 'jsonb' }) externalRefs!: Record<string, string>;
  @Column({ type: 'text', nullable: true }) notes!: string | null;
  @Column({ name: 'journal_id', type: 'uuid' }) journalId!: string;
  @Column({ name: 'voided_at', type: 'timestamptz', nullable: true }) voidedAt!: Date | null;
  @Column({ name: 'voided_by', type: 'varchar', length: 128, nullable: true })
  voidedBy!: string | null;
  @Column({ name: 'void_reason', type: 'text', nullable: true }) voidReason!: string | null;
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

// ---------- payment runs ----------

export type PaymentRunStatus = 'draft' | 'approved' | 'paid' | 'cancelled';

/** Bills chosen for payment together, approved, exported as a bank file, then paid. */
@Entity({ schema: 'books', name: 'payment_runs' })
export class PaymentRun {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'run_no', type: 'varchar', length: 40 }) runNo!: string;
  @Column({ name: 'payment_date', type: 'date' }) paymentDate!: string;
  @Column({ name: 'paid_through_account_id', type: 'uuid' }) paidThroughAccountId!: string;
  @Column({ type: 'varchar', length: 12 }) status!: PaymentRunStatus;
  @money('total_paise') totalPaise!: number;
  @Column({ type: 'text', nullable: true }) notes!: string | null;
  @Column({ name: 'approved_by', type: 'varchar', length: 128, nullable: true })
  approvedBy!: string | null;
  @Column({ name: 'approved_at', type: 'timestamptz', nullable: true }) approvedAt!: Date | null;
  @Column({ name: 'paid_by', type: 'varchar', length: 128, nullable: true }) paidBy!: string | null;
  @Column({ name: 'paid_at', type: 'timestamptz', nullable: true }) paidAt!: Date | null;
  @Column({ name: 'cancel_reason', type: 'text', nullable: true }) cancelReason!: string | null;
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

@Entity({ schema: 'books', name: 'payment_run_items' })
export class PaymentRunItem {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'payment_run_id', type: 'uuid' }) paymentRunId!: string;
  @Column({ name: 'bill_id', type: 'uuid' }) billId!: string;
  @Column({ name: 'vendor_id', type: 'uuid' }) vendorId!: string;
  @money('amount_paise') amountPaise!: number;
  @Column({ name: 'payment_id', type: 'uuid', nullable: true }) paymentId!: string | null;
}
