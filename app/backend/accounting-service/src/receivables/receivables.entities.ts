import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  VersionColumn,
} from 'typeorm';
import { paiseTransformer } from '../common/money';
import { GstTreatment } from '../tax/gst-calculator';

const quantityTransformer = {
  to: (value: number) => value,
  from: (value: string | null) => (value === null ? null : Number(value)),
};
const money = (name: string) =>
  Column({ name, type: 'bigint', transformer: paiseTransformer }) as PropertyDecorator;

export const PAYMENT_MODES = [
  'bank_transfer',
  'upi',
  'cheque',
  'cash',
  'card',
  'gateway',
  'other',
] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];

/** Money received from a customer (Spec 3 §5 "Payments received"). Posted when saved. */
@Entity({ schema: 'books', name: 'payments_received' })
export class PaymentReceived {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'customer_id', type: 'uuid' }) customerId!: string;
  @Column({ name: 'payment_no', type: 'varchar', length: 40 }) paymentNo!: string;
  @Column({ name: 'payment_date', type: 'date' }) paymentDate!: string;
  @Column({ type: 'varchar', length: 12 }) status!: 'posted' | 'void';
  @Column({ type: 'varchar', length: 16 }) mode!: PaymentMode;
  @Column({ name: 'reference_no', type: 'varchar', length: 64, nullable: true })
  referenceNo!: string | null;
  @Column({ name: 'cheque_no', type: 'varchar', length: 16, nullable: true })
  chequeNo!: string | null;
  @Column({ name: 'cheque_date', type: 'date', nullable: true }) chequeDate!: string | null;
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
  /** Bank or cash account the money went into. */
  @Column({ name: 'deposit_account_id', type: 'uuid' }) depositAccountId!: string;
  /** What the customer sent, before bank charges. */
  @money('amount_paise') amountPaise!: number;
  /** Taken by the bank; our expense, not the customer's. */
  @money('bank_charges_paise') bankChargesPaise!: number;
  /** TDS the customer deducted; counts as paid on the invoices. */
  @money('tds_paise') tdsPaise!: number;
  /** On invoices now (amount + TDS = applied + refunded + unapplied). */
  @money('applied_paise') appliedPaise!: number;
  @money('refunded_paise') refundedPaise!: number;
  /** Spare: sits in Customer advances until applied or refunded. */
  @money('unapplied_paise') unappliedPaise!: number;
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

export const CREDIT_NOTE_REASONS = [
  'sales_return',
  'discount',
  'price_correction',
  'deficiency',
  'cancellation',
  'other',
] as const;
export type CreditNoteReason = (typeof CREDIT_NOTE_REASONS)[number];

/** A GST credit note to a customer (Spec 3 §5). Numbered at posting. */
@Entity({ schema: 'books', name: 'credit_notes' })
export class CreditNote {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'gst_registration_id', type: 'uuid' }) gstRegistrationId!: string;
  @Column({ name: 'customer_id', type: 'uuid' }) customerId!: string;
  /** The invoice being corrected (GSTR-1 reports it); empty for a general credit. */
  @Column({ name: 'invoice_id', type: 'uuid', nullable: true }) invoiceId!: string | null;
  @Column({ name: 'credit_note_no', type: 'varchar', length: 40, nullable: true })
  creditNoteNo!: string | null;
  @Column({ name: 'credit_note_date', type: 'date' }) creditNoteDate!: string;
  @Column({ type: 'varchar', length: 12 }) status!: 'draft' | 'posted' | 'void';
  @Column({ type: 'varchar', length: 24 }) reason!: CreditNoteReason;
  @Column({ name: 'reference_no', type: 'varchar', length: 64, nullable: true })
  referenceNo!: string | null;
  @Column({ name: 'gst_treatment', type: 'varchar', length: 24 }) gstTreatment!: GstTreatment;
  @Column({ name: 'place_of_supply', type: 'char', length: 2 }) placeOfSupply!: string;
  @Column({ name: 'customer_gstin', type: 'char', length: 15, nullable: true })
  customerGstin!: string | null;
  @Column({ name: 'reverse_charge', type: 'boolean' }) reverseCharge!: boolean;
  @Column({ name: 'supply_type', type: 'varchar', length: 8, nullable: true })
  supplyType!: 'intra' | 'inter' | null;
  @Column({ name: 'gstr1_table', type: 'varchar', length: 4, nullable: true })
  gstr1Table!: string | null;
  @Column({ name: 'original_invoice_no', type: 'varchar', length: 40, nullable: true })
  originalInvoiceNo!: string | null;
  @Column({ name: 'original_invoice_date', type: 'date', nullable: true })
  originalInvoiceDate!: string | null;
  @Column({ type: 'char', length: 3 }) currency!: string;
  /** INR per unit of the currency on the document date (1 for INR), B7. */
  @Column({ name: 'exchange_rate', type: 'numeric', precision: 18, scale: 8, default: 1 })
  exchangeRate!: string;
  /** In the document's currency (cents); null for INR documents. */
  @Column({ name: 'fc_total_paise', type: 'bigint', nullable: true, transformer: paiseTransformer })
  fcTotalPaise!: number | null;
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
  @money('applied_paise') appliedPaise!: number;
  @money('refunded_paise') refundedPaise!: number;
  /** Credit still to use (total = applied + refunded + balance once posted). */
  @money('balance_paise') balancePaise!: number;
  @Column({ name: 'einvoice_required', type: 'boolean' }) einvoiceRequired!: boolean;
  @Column({ type: 'text', nullable: true }) notes!: string | null;
  /** Sender's id of the reversal (OMS cancellation, RTO or return), B7. */
  @Column({ name: 'external_id', type: 'varchar', length: 128, nullable: true })
  externalId!: string | null;
  @Column({ name: 'journal_id', type: 'uuid', nullable: true }) journalId!: string | null;
  @Column({ name: 'posted_at', type: 'timestamptz', nullable: true }) postedAt!: Date | null;
  @Column({ name: 'posted_by', type: 'varchar', length: 128, nullable: true })
  postedBy!: string | null;
  @Column({ name: 'voided_at', type: 'timestamptz', nullable: true }) voidedAt!: Date | null;
  @Column({ name: 'voided_by', type: 'varchar', length: 128, nullable: true })
  voidedBy!: string | null;
  @Column({ name: 'void_reason', type: 'text', nullable: true }) voidReason!: string | null;
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

@Entity({ schema: 'books', name: 'credit_note_lines' })
export class CreditNoteLine {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'credit_note_id', type: 'uuid' }) creditNoteId!: string;
  @Column({ name: 'line_no', type: 'integer' }) lineNo!: number;
  @Column({ name: 'item_id', type: 'uuid', nullable: true }) itemId!: string | null;
  @Column({ type: 'text', nullable: true }) description!: string | null;
  @Column({ name: 'hsn_sac', type: 'varchar', length: 8, nullable: true }) hsnSac!: string | null;
  @Column({ name: 'is_service', type: 'boolean' }) isService!: boolean;
  @Column({ type: 'numeric', precision: 18, scale: 4, transformer: quantityTransformer })
  quantity!: number;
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
  @money('amount_paise') amountPaise!: number;
  /** Debited for the taxable value (Sales returns by default). */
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
  @Column({ name: 'account_id', type: 'uuid' }) accountId!: string;
}

export type ApplicationSource = 'payment' | 'credit_note' | 'write_off';

/**
 * One use of a customer credit: a payment or credit note on an invoice, a refund of spare
 * credit, or a write-off. `journalId` is empty when the use was booked inside the payment's
 * or credit note's own journal; `undoJournalId` is the journal that took it back.
 */
@Entity({ schema: 'books', name: 'receivable_applications' })
export class ReceivableApplication {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'customer_id', type: 'uuid' }) customerId!: string;
  @Column({ name: 'source_kind', type: 'varchar', length: 12 }) sourceKind!: ApplicationSource;
  @Column({ name: 'payment_id', type: 'uuid', nullable: true }) paymentId!: string | null;
  @Column({ name: 'credit_note_id', type: 'uuid', nullable: true }) creditNoteId!: string | null;
  @Column({ name: 'target_kind', type: 'varchar', length: 8 }) targetKind!: 'invoice' | 'refund';
  @Column({ name: 'invoice_id', type: 'uuid', nullable: true }) invoiceId!: string | null;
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
