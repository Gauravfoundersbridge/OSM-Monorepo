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
import { GstTreatment } from '../tax/gst-calculator';

/** numeric(18,4) quantity ↔ number. */
const quantityTransformer = {
  to: (value: number) => value,
  from: (value: string | null) => (value === null ? null : Number(value)),
};

export type InvoiceStatus = 'draft' | 'posted' | 'void';
/** What users see: from status, balance and due date. */
export type InvoiceDisplayStatus =
  'draft' | 'unpaid' | 'overdue' | 'partially_paid' | 'paid' | 'void';
export type InvoiceSource =
  'manual' | 'recurring' | 'oms' | 'sales_order' | 'estimate' | 'challan' | 'opening';

const money = (name: string) =>
  Column({ name, type: 'bigint', transformer: paiseTransformer }) as PropertyDecorator;

/** A sales invoice (Spec 3 §5, `invoices`). Numbered at posting; immutable once posted. */
@Entity({ schema: 'books', name: 'invoices' })
export class Invoice {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'gst_registration_id', type: 'uuid' }) gstRegistrationId!: string;
  @Column({ name: 'customer_id', type: 'uuid' }) customerId!: string;
  @Column({ name: 'invoice_no', type: 'varchar', length: 40, nullable: true })
  invoiceNo!: string | null;
  @Column({ name: 'invoice_date', type: 'date' }) invoiceDate!: string;
  @Column({ name: 'due_date', type: 'date' }) dueDate!: string;
  @Column({ name: 'payment_terms_days', type: 'integer', nullable: true })
  paymentTermsDays!: number | null;
  /** Customer's PO number or other reference. */
  @Column({ name: 'reference_no', type: 'varchar', length: 64, nullable: true })
  referenceNo!: string | null;
  @Column({ type: 'varchar', length: 12 }) status!: InvoiceStatus;
  @Column({ name: 'gst_treatment', type: 'varchar', length: 24 }) gstTreatment!: GstTreatment;
  @Column({ name: 'place_of_supply', type: 'char', length: 2 }) placeOfSupply!: string;
  @Column({ name: 'customer_gstin', type: 'char', length: 15, nullable: true })
  customerGstin!: string | null;
  @Column({ name: 'reverse_charge', type: 'boolean' }) reverseCharge!: boolean;
  @Column({ name: 'supply_type', type: 'varchar', length: 8, nullable: true })
  supplyType!: 'intra' | 'inter' | null;
  @Column({ name: 'gstr1_table', type: 'varchar', length: 4, nullable: true })
  gstr1Table!: string | null;
  @Column({ name: 'billing_address', type: 'jsonb', nullable: true })
  billingAddress!: Address | null;
  @Column({ name: 'shipping_address', type: 'jsonb', nullable: true })
  shippingAddress!: Address | null;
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
  /** Sum of quantity × price, before any discount. */
  @money('subtotal_paise') subtotalPaise!: number;
  /** Line discounts. */
  @money('discount_paise') discountPaise!: number;
  /** Discount on the whole invoice, spread over the lines before tax. */
  @money('overall_discount_paise') overallDiscountPaise!: number;
  @money('taxable_paise') taxablePaise!: number;
  @money('cgst_paise') cgstPaise!: number;
  @money('sgst_paise') sgstPaise!: number;
  @money('igst_paise') igstPaise!: number;
  @money('cess_paise') cessPaise!: number;
  @money('round_off_paise') roundOffPaise!: number;
  @money('total_paise') totalPaise!: number;
  /** Still to be received (total until payments and credit notes arrive in B3c). */
  @money('balance_paise') balancePaise!: number;
  @Column({ name: 'einvoice_required', type: 'boolean' }) einvoiceRequired!: boolean;
  @Column({ name: 'eway_bill_required', type: 'boolean' }) ewayBillRequired!: boolean;
  @Column({ name: 'customer_notes', type: 'text', nullable: true }) customerNotes!: string | null;
  @Column({ type: 'text', nullable: true }) terms!: string | null;
  @Column({ type: 'varchar', length: 12 }) source!: InvoiceSource;
  /** Estimate, sales order or challan it was made from (B3d). */
  @Column({ name: 'source_document_id', type: 'uuid', nullable: true })
  sourceDocumentId!: string | null;
  /** Recurring invoice schedule that created it (B3d). */
  @Column({ name: 'recurring_profile_id', type: 'uuid', nullable: true })
  recurringProfileId!: string | null;
  /** No payment reminders for this invoice (B3e), e.g. while disputed. */
  @Column({ name: 'reminders_stopped', type: 'boolean', default: false })
  remindersStopped!: boolean;
  @Column({ name: 'reminders_stop_reason', type: 'text', nullable: true })
  remindersStopReason!: string | null;
  @Column({ name: 'cloned_from_id', type: 'uuid', nullable: true }) clonedFromId!: string | null;
  /**
   * OMS orders (B7): collected by the gateway, the COD courier or the marketplace, so the
   * money is tracked in that control account, not on the invoice (balance 0).
   */
  @Column({ name: 'collected_via', type: 'varchar', length: 16, nullable: true })
  collectedVia!: 'prepaid' | 'cod' | 'marketplace' | null;
  /** Sender's id: the OMS invoice id, or the original document id of an opening balance. */
  @Column({ name: 'external_id', type: 'varchar', length: 128, nullable: true })
  externalId!: string | null;
  @Column({ name: 'order_ref', type: 'varchar', length: 64, nullable: true })
  orderRef!: string | null;
  @Column({ name: 'journal_id', type: 'uuid', nullable: true }) journalId!: string | null;
  @Column({ name: 'posted_at', type: 'timestamptz', nullable: true }) postedAt!: Date | null;
  @Column({ name: 'posted_by', type: 'varchar', length: 128, nullable: true })
  postedBy!: string | null;
  @Column({ name: 'sent_at', type: 'timestamptz', nullable: true }) sentAt!: Date | null;
  @Column({ name: 'voided_at', type: 'timestamptz', nullable: true }) voidedAt!: Date | null;
  @Column({ name: 'voided_by', type: 'varchar', length: 128, nullable: true })
  voidedBy!: string | null;
  @Column({ name: 'void_reason', type: 'text', nullable: true }) voidReason!: string | null;
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

@Entity({ schema: 'books', name: 'invoice_lines' })
export class InvoiceLine {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'invoice_id', type: 'uuid' }) invoiceId!: string;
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
  /** Taxable value plus tax charged on the line. */
  @money('amount_paise') amountPaise!: number;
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
  /** Income account credited for the taxable value. */
  @Column({ name: 'account_id', type: 'uuid' }) accountId!: string;
  /** The sales order or challan line it invoices (B3d). */
  @Column({ name: 'source_line_id', type: 'uuid', nullable: true }) sourceLineId!: string | null;
}
