import { Column, Entity, OneToMany, ManyToOne, JoinColumn, PrimaryGeneratedColumn } from 'typeorm';
import { bigintToNumber } from '../orders/entities/order.enums';

const paise = { type: 'bigint' as const, transformer: bigintToNumber };

/** Gapless invoice numbering per GSTIN and financial year (Build Spec 1 §6.6, §9; design note 10). */
@Entity({ name: 'invoice_series' })
export class InvoiceSeries {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'location_id', type: 'uuid', nullable: true }) locationId!: string | null;
  @Column({ type: 'varchar', length: 15 }) gstin!: string;
  @Column({ name: 'state_code', type: 'char', length: 2 }) stateCode!: string;
  @Column({ type: 'varchar', length: 6 }) prefix!: string;
  @Column({ name: 'financial_year', type: 'varchar', length: 7 }) financialYear!: string;
  @Column({ name: 'next_no', type: 'integer', default: 1 }) nextNo!: number;
  @Column({ name: 'is_active', type: 'boolean', default: true }) isActive!: boolean;
  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'now()' }) createdAt!: Date;
  @Column({ name: 'updated_at', type: 'timestamptz', default: () => 'now()' }) updatedAt!: Date;
}

export type InvoiceStatus = 'draft' | 'issued' | 'cancelled';
export type EinvoiceStatus = 'not_applicable' | 'pending' | 'generated' | 'failed';

export interface InvoiceParty {
  name: string;
  gstin?: string | null;
  phone?: string | null;
  line1?: string | null;
  line2?: string | null;
  city?: string | null;
  state?: string | null;
  pincode?: string | null;
}

@Entity({ name: 'invoices' })
export class Invoice {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'order_id', type: 'uuid' }) orderId!: string;
  @Column({ name: 'shipment_id', type: 'uuid', nullable: true }) shipmentId!: string | null;
  @Column({ name: 'series_id', type: 'uuid' }) seriesId!: string;
  @Column({ name: 'location_id', type: 'uuid', nullable: true }) locationId!: string | null;
  @Column({ type: 'varchar', length: 15 }) gstin!: string;
  @Column({ name: 'invoice_no', type: 'varchar', length: 32 }) invoiceNo!: string;
  @Column({ name: 'invoice_date', type: 'date' }) invoiceDate!: string;
  @Column({ name: 'place_of_supply_state', type: 'varchar', length: 64 })
  placeOfSupplyState!: string;
  @Column({ name: 'place_of_supply_code', type: 'char', length: 2, nullable: true })
  placeOfSupplyCode!: string | null;
  @Column({ name: 'supply_type', type: 'varchar', length: 5 }) supplyType!: 'intra' | 'inter';
  @Column({ name: 'is_b2b', type: 'boolean', default: false }) isB2b!: boolean;
  @Column({ name: 'buyer_gstin', type: 'varchar', length: 15, nullable: true })
  buyerGstin!: string | null;
  @Column({ type: 'jsonb' }) buyer!: InvoiceParty;
  @Column({ type: 'jsonb' }) seller!: InvoiceParty;
  @Column({ name: 'subtotal_paise', ...paise }) subtotalPaise!: number;
  @Column({ name: 'discount_paise', ...paise }) discountPaise!: number;
  @Column({ name: 'taxable_paise', ...paise }) taxablePaise!: number;
  @Column({ name: 'cgst_paise', ...paise }) cgstPaise!: number;
  @Column({ name: 'sgst_paise', ...paise }) sgstPaise!: number;
  @Column({ name: 'igst_paise', ...paise }) igstPaise!: number;
  @Column({ name: 'cess_paise', ...paise, default: 0 }) cessPaise!: number;
  @Column({ name: 'total_paise', ...paise }) totalPaise!: number;
  @Column({ name: 'round_off_paise', ...paise }) roundOffPaise!: number;
  @Column({ name: 'tax_mismatch', type: 'boolean', default: false }) taxMismatch!: boolean;
  @Column({ type: 'varchar', length: 64, nullable: true }) irn!: string | null;
  @Column({ name: 'irn_ack_no', type: 'varchar', length: 32, nullable: true })
  irnAckNo!: string | null;
  @Column({ name: 'irn_ack_date', type: 'timestamptz', nullable: true }) irnAckDate!: Date | null;
  @Column({ name: 'signed_qr', type: 'text', nullable: true }) signedQr!: string | null;
  @Column({ name: 'einvoice_status', type: 'varchar', length: 16, default: 'not_applicable' })
  einvoiceStatus!: EinvoiceStatus;
  @Column({ name: 'eway_bill_no', type: 'varchar', length: 16, nullable: true })
  ewayBillNo!: string | null;
  @Column({ name: 'eway_valid_until', type: 'timestamptz', nullable: true })
  ewayValidUntil!: Date | null;
  @Column({ name: 'eway_required', type: 'boolean', default: false }) ewayRequired!: boolean;
  /** Rendered once at issue; immutable (§10). Never selected in lists. */
  @Column({ type: 'bytea', nullable: true, select: false }) pdf!: Buffer | null;
  @Column({ type: 'varchar', length: 10, default: 'issued' }) status!: InvoiceStatus;
  @Column({ name: 'books_journal_id', type: 'uuid', nullable: true })
  booksJournalId!: string | null;
  @Column({ name: 'books_credit_note_id', type: 'uuid', nullable: true })
  booksCreditNoteId!: string | null;
  @Column({ name: 'issued_at', type: 'timestamptz', default: () => 'now()' }) issuedAt!: Date;
  @Column({ name: 'issued_by', type: 'varchar', length: 128, nullable: true })
  issuedBy!: string | null;
  @Column({ name: 'cancelled_at', type: 'timestamptz', nullable: true }) cancelledAt!: Date | null;

  @OneToMany(() => InvoiceLine, (l) => l.invoice, { cascade: true }) lines?: InvoiceLine[];
}

@Entity({ name: 'invoice_lines' })
export class InvoiceLine {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'invoice_id', type: 'uuid' }) invoiceId!: string;
  @ManyToOne(() => Invoice, (i) => i.lines, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'invoice_id' })
  invoice?: Invoice;
  @Column({ name: 'order_line_id', type: 'uuid', nullable: true }) orderLineId!: string | null;
  @Column({ name: 'line_no', type: 'integer' }) lineNo!: number;
  @Column({ type: 'varchar', length: 64 }) sku!: string;
  @Column({ type: 'varchar', length: 255 }) title!: string;
  @Column({ name: 'hsn_code', type: 'varchar', length: 16, nullable: true }) hsnCode!:
    string | null;
  @Column({ type: 'integer' }) qty!: number;
  @Column({ name: 'unit_price_paise', ...paise }) unitPricePaise!: number;
  @Column({ name: 'discount_paise', ...paise }) discountPaise!: number;
  @Column({ name: 'taxable_paise', ...paise }) taxablePaise!: number;
  @Column({
    name: 'tax_rate',
    type: 'numeric',
    precision: 5,
    scale: 2,
    transformer: { to: (v: number) => v, from: (v: string) => Number(v) },
  })
  taxRate!: number;
  @Column({ name: 'cgst_paise', ...paise }) cgstPaise!: number;
  @Column({ name: 'sgst_paise', ...paise }) sgstPaise!: number;
  @Column({ name: 'igst_paise', ...paise }) igstPaise!: number;
  @Column({ name: 'total_paise', ...paise }) totalPaise!: number;
}

export const INVOICING_ENTITIES = [InvoiceSeries, Invoice, InvoiceLine];
