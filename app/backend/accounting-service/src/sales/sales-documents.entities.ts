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
import { ChallanType, SalesDocumentKind, SalesDocumentStatus } from './sales-document-rules';

const quantityTransformer = {
  to: (value: number) => value,
  from: (value: string | null) => (value === null ? null : Number(value)),
};
const money = (name: string) =>
  Column({ name, type: 'bigint', transformer: paiseTransformer }) as PropertyDecorator;

/** An estimate, sales order or delivery challan (Spec 3 §5). Numbered when issued. */
@Entity({ schema: 'books', name: 'sales_documents' })
export class SalesDocument {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'gst_registration_id', type: 'uuid' }) gstRegistrationId!: string;
  @Column({ name: 'customer_id', type: 'uuid' }) customerId!: string;
  @Column({ type: 'varchar', length: 12 }) kind!: SalesDocumentKind;
  @Column({ name: 'document_no', type: 'varchar', length: 40, nullable: true })
  documentNo!: string | null;
  @Column({ name: 'document_date', type: 'date' }) documentDate!: string;
  @Column({ type: 'varchar', length: 12 }) status!: SalesDocumentStatus;
  /** Estimates: valid until. */
  @Column({ name: 'expiry_date', type: 'date', nullable: true }) expiryDate!: string | null;
  /** Sales orders: expected shipment; challans: expected return (approval, job work). */
  @Column({ name: 'expected_date', type: 'date', nullable: true }) expectedDate!: string | null;
  @Column({ name: 'challan_type', type: 'varchar', length: 24, nullable: true })
  challanType!: ChallanType | null;
  /** Customer PO number or other reference. */
  @Column({ name: 'reference_no', type: 'varchar', length: 64, nullable: true })
  referenceNo!: string | null;
  /** The estimate a sales order was made from. */
  @Column({ name: 'source_document_id', type: 'uuid', nullable: true })
  sourceDocumentId!: string | null;
  /** Estimates: the invoice or sales order they became. */
  @Column({ name: 'converted_invoice_id', type: 'uuid', nullable: true })
  convertedInvoiceId!: string | null;
  @Column({ name: 'converted_document_id', type: 'uuid', nullable: true })
  convertedDocumentId!: string | null;
  @Column({ name: 'gst_treatment', type: 'varchar', length: 24 }) gstTreatment!: GstTreatment;
  @Column({ name: 'place_of_supply', type: 'char', length: 2 }) placeOfSupply!: string;
  @Column({ name: 'customer_gstin', type: 'char', length: 15, nullable: true })
  customerGstin!: string | null;
  @Column({ name: 'supply_type', type: 'varchar', length: 8, nullable: true })
  supplyType!: 'intra' | 'inter' | null;
  @Column({ name: 'billing_address', type: 'jsonb', nullable: true })
  billingAddress!: Address | null;
  @Column({ name: 'shipping_address', type: 'jsonb', nullable: true })
  shippingAddress!: Address | null;
  @Column({ name: 'payment_terms_days', type: 'integer', nullable: true })
  paymentTermsDays!: number | null;
  @Column({ type: 'char', length: 3 }) currency!: string;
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
  @Column({ name: 'customer_notes', type: 'text', nullable: true }) customerNotes!: string | null;
  @Column({ type: 'text', nullable: true }) terms!: string | null;
  /** Why it was declined, closed, cancelled or returned. */
  @Column({ name: 'status_note', type: 'text', nullable: true }) statusNote!: string | null;
  @Column({ name: 'issued_at', type: 'timestamptz', nullable: true }) issuedAt!: Date | null;
  @Column({ name: 'issued_by', type: 'varchar', length: 128, nullable: true })
  issuedBy!: string | null;
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

@Entity({ schema: 'books', name: 'sales_document_lines' })
export class SalesDocumentLine {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'document_id', type: 'uuid' }) documentId!: string;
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
  @Column({ name: 'account_id', type: 'uuid' }) accountId!: string;
}
