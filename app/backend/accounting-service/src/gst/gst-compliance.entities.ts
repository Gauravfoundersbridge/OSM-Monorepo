import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  VersionColumn,
} from 'typeorm';
import { paiseTransformer } from '../common/money';

const money = (name: string) =>
  Column({ name, type: 'bigint', transformer: paiseTransformer }) as PropertyDecorator;

/** Tax by head, in paise. */
export interface TaxHeads {
  igstPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  cessPaise: number;
}

abstract class Audited {
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

abstract class Heads extends Audited {
  @money('igst_paise') igstPaise!: number;
  @money('cgst_paise') cgstPaise!: number;
  @money('sgst_paise') sgstPaise!: number;
  @money('cess_paise') cessPaise!: number;
}

export type ReturnType = 'gstr1' | 'gstr3b';
export type ReturnStatus = 'prepared' | 'filed';

/** A prepared GSTR-1 or GSTR-3B of one GSTIN and period (Spec 3 §10 `gst_returns`). */
@Entity({ schema: 'books', name: 'gst_returns' })
export class GstReturn extends Audited {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'gst_registration_id', type: 'uuid' }) gstRegistrationId!: string;
  @Column({ name: 'return_type', type: 'varchar', length: 8 }) returnType!: ReturnType;
  /** "2026-11"; a quarterly return is keyed by the quarter's last month. */
  @Column({ type: 'char', length: 7 }) period!: string;
  @Column({ name: 'period_from', type: 'date' }) periodFrom!: string;
  @Column({ name: 'period_to', type: 'date' }) periodTo!: string;
  @Column({ type: 'varchar', length: 10 }) status!: ReturnStatus;
  @Column({ type: 'jsonb' }) summary!: Record<string, unknown>;
  /** GSTR-1: the JSON in the portal's offline-tool schema. */
  @Column({ type: 'jsonb', nullable: true }) payload!: Record<string, unknown> | null;
  @Column({ name: 'document_ids', type: 'uuid', array: true }) documentIds!: string[];
  @Column({ type: 'jsonb' }) issues!: Array<{ level: string; code: string; message: string }>;
  @Column({ name: 'prepared_at', type: 'timestamptz' }) preparedAt!: Date;
  @Column({ name: 'prepared_by', type: 'varchar', length: 128 }) preparedBy!: string;
  @Column({ name: 'filed_on', type: 'date', nullable: true }) filedOn!: string | null;
  @Column({ type: 'varchar', length: 20, nullable: true }) arn!: string | null;
  @Column({ name: 'filed_by', type: 'varchar', length: 128, nullable: true })
  filedBy!: string | null;
  /** GSTR-3B: the set-off journal posted on filing. */
  @Column({ name: 'journal_id', type: 'uuid', nullable: true }) journalId!: string | null;
}

@Entity({ schema: 'books', name: 'gstr1_sections' })
export class Gstr1Section {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'return_id', type: 'uuid' }) returnId!: string;
  @Column({ type: 'varchar', length: 8 }) section!: string;
  @Column({ type: 'jsonb' }) rows!: unknown[];
  @Column({ name: 'document_ids', type: 'uuid', array: true }) documentIds!: string[];
  @money('taxable_paise') taxablePaise!: number;
  @money('tax_paise') taxPaise!: number;
}

@Entity({ schema: 'books', name: 'gstr2b_imports' })
export class Gstr2bImport {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'gst_registration_id', type: 'uuid' }) gstRegistrationId!: string;
  @Column({ type: 'char', length: 7 }) period!: string;
  @Column({ name: 'file_name', type: 'varchar', length: 200, nullable: true })
  fileName!: string | null;
  @Column({ name: 'generated_on', type: 'date', nullable: true }) generatedOn!: string | null;
  @Column({ name: 'rows_read', type: 'integer' }) rowsRead!: number;
  @Column({ name: 'imported_by', type: 'varchar', length: 128 }) importedBy!: string;
  @Column({ name: 'imported_at', type: 'timestamptz' }) importedAt!: Date;
}

export type Gstr2bDocType = 'inv' | 'cn' | 'dn';
export type Gstr2bMatch = 'matched' | 'mismatch' | 'not_in_books';
export type Gstr2bAction = 'pending' | 'accepted' | 'disputed';

/** One vendor document in GSTR-2B (Spec 3 §10 `gstr2b_entries`). */
@Entity({ schema: 'books', name: 'gstr2b_entries' })
export class Gstr2bEntry extends Heads {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'gst_registration_id', type: 'uuid' }) gstRegistrationId!: string;
  @Column({ type: 'char', length: 7 }) period!: string;
  @Column({ name: 'import_id', type: 'uuid' }) importId!: string;
  @Column({ name: 'doc_type', type: 'varchar', length: 4 }) docType!: Gstr2bDocType;
  @Column({ name: 'supplier_gstin', type: 'char', length: 15 }) supplierGstin!: string;
  @Column({ name: 'supplier_name', type: 'varchar', length: 200, nullable: true })
  supplierName!: string | null;
  @Column({ name: 'invoice_no', type: 'varchar', length: 40 }) invoiceNo!: string;
  @Column({ name: 'invoice_date', type: 'date' }) invoiceDate!: string;
  @money('invoice_value_paise') invoiceValuePaise!: number;
  @Column({ name: 'place_of_supply', type: 'char', length: 2, nullable: true })
  placeOfSupply!: string | null;
  @Column({ name: 'reverse_charge', type: 'boolean' }) reverseCharge!: boolean;
  @money('taxable_paise') taxablePaise!: number;
  @Column({ name: 'itc_available', type: 'boolean' }) itcAvailable!: boolean;
  @Column({ name: 'itc_reason', type: 'varchar', length: 80, nullable: true })
  itcReason!: string | null;
  @Column({ name: 'supplier_filed_on', type: 'date', nullable: true })
  supplierFiledOn!: string | null;
  @Column({ name: 'match_status', type: 'varchar', length: 16 }) matchStatus!: Gstr2bMatch;
  @Column({ name: 'bill_id', type: 'uuid', nullable: true }) billId!: string | null;
  @Column({ name: 'vendor_credit_id', type: 'uuid', nullable: true })
  vendorCreditId!: string | null;
  @Column({ type: 'jsonb' }) differences!: string[];
  @Column({ type: 'varchar', length: 12 }) action!: Gstr2bAction;
  @Column({ name: 'action_note', type: 'text', nullable: true }) actionNote!: string | null;
  @Column({ name: 'action_by', type: 'varchar', length: 128, nullable: true })
  actionBy!: string | null;
  @Column({ name: 'action_at', type: 'timestamptz', nullable: true }) actionAt!: Date | null;
  @Column({ type: 'jsonb' }) raw!: Record<string, unknown>;
}

export type ItcKind = 'reversal' | 'reclaim';
export type ItcReason =
  'rule_37' | 'section_17_5' | 'rule_42_43' | 'gifts_samples' | 'not_received' | 'other';

/** An ITC reversal or reclaim; the rest of the register is computed from the documents. */
@Entity({ schema: 'books', name: 'itc_register' })
export class ItcRegisterEntry extends Heads {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'gst_registration_id', type: 'uuid' }) gstRegistrationId!: string;
  @Column({ type: 'char', length: 7 }) period!: string;
  @Column({ type: 'varchar', length: 10 }) kind!: ItcKind;
  @Column({ name: 'reason_code', type: 'varchar', length: 16 }) reasonCode!: ItcReason;
  @Column({ name: 'bill_id', type: 'uuid', nullable: true }) billId!: string | null;
  @Column({ type: 'text' }) reason!: string;
  @Column({ name: 'journal_id', type: 'uuid', nullable: true }) journalId!: string | null;
  @Column({ type: 'varchar', length: 8 }) status!: 'posted' | 'void';
}

/** Self-invoice for a reverse-charge purchase (Spec 3 §10 `rcm_entries`). */
@Entity({ schema: 'books', name: 'rcm_entries' })
export class RcmEntry extends Heads {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'gst_registration_id', type: 'uuid' }) gstRegistrationId!: string;
  @Column({ name: 'source_kind', type: 'varchar', length: 8 }) sourceKind!: 'bill' | 'expense';
  @Column({ name: 'source_id', type: 'uuid' }) sourceId!: string;
  @Column({ name: 'self_invoice_no', type: 'varchar', length: 40 }) selfInvoiceNo!: string;
  @Column({ name: 'self_invoice_date', type: 'date' }) selfInvoiceDate!: string;
  @Column({ type: 'char', length: 7 }) period!: string;
  @Column({ name: 'supplier_name', type: 'varchar', length: 200 }) supplierName!: string;
  @Column({ name: 'supplier_gstin', type: 'char', length: 15, nullable: true })
  supplierGstin!: string | null;
  @money('taxable_paise') taxablePaise!: number;
  @Column({ name: 'itc_claimed', type: 'boolean' }) itcClaimed!: boolean;
}

export type GspSource = 'gsp' | 'manual' | 'test';

@Entity({ schema: 'books', name: 'einvoices' })
export class EInvoice extends Audited {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'document_kind', type: 'varchar', length: 12 })
  documentKind!: 'invoice' | 'credit_note';
  @Column({ name: 'document_id', type: 'uuid' }) documentId!: string;
  @Column({ name: 'document_no', type: 'varchar', length: 40 }) documentNo!: string;
  @Column({ type: 'varchar', length: 10 }) status!: 'generated' | 'cancelled' | 'failed';
  @Column({ type: 'varchar', length: 8 }) source!: GspSource;
  @Column({ type: 'char', length: 64, nullable: true }) irn!: string | null;
  @Column({ name: 'ack_no', type: 'varchar', length: 20, nullable: true }) ackNo!: string | null;
  @Column({ name: 'ack_date', type: 'timestamptz', nullable: true }) ackDate!: Date | null;
  @Column({ name: 'signed_qr', type: 'text', nullable: true }) signedQr!: string | null;
  @Column({ name: 'signed_invoice', type: 'text', nullable: true })
  signedInvoice!: string | null;
  @Column({ name: 'error_code', type: 'varchar', length: 32, nullable: true })
  errorCode!: string | null;
  @Column({ name: 'error_message', type: 'text', nullable: true }) errorMessage!: string | null;
  @Column({ type: 'text', nullable: true }) guidance!: string | null;
  @Column({ name: 'cancelled_at', type: 'timestamptz', nullable: true })
  cancelledAt!: Date | null;
  @Column({ name: 'cancel_reason_code', type: 'smallint', nullable: true })
  cancelReasonCode!: number | null;
  @Column({ name: 'cancel_remarks', type: 'varchar', length: 100, nullable: true })
  cancelRemarks!: string | null;
  @Column({ name: 'gsp_request_id', type: 'varchar', length: 64, nullable: true })
  gspRequestId!: string | null;
  @Column({ type: 'jsonb', nullable: true }) payload!: Record<string, unknown> | null;
}

export interface PartBChange {
  at: string;
  vehicleNo: string | null;
  transporterId: string | null;
  fromPlace: string | null;
  reason: string;
  by: string;
}

@Entity({ schema: 'books', name: 'eway_bills' })
export class EwayBill extends Audited {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'document_kind', type: 'varchar', length: 12 })
  documentKind!: 'invoice' | 'challan';
  @Column({ name: 'document_id', type: 'uuid' }) documentId!: string;
  @Column({ name: 'document_no', type: 'varchar', length: 40 }) documentNo!: string;
  @Column({ type: 'varchar', length: 10 }) status!: 'active' | 'cancelled' | 'failed';
  @Column({ type: 'varchar', length: 8 }) source!: GspSource;
  @Column({ name: 'ewb_no', type: 'varchar', length: 12, nullable: true }) ewbNo!: string | null;
  @Column({ name: 'ewb_date', type: 'timestamptz', nullable: true }) ewbDate!: Date | null;
  @Column({ name: 'valid_until', type: 'timestamptz', nullable: true }) validUntil!: Date | null;
  @Column({ name: 'from_pincode', type: 'char', length: 6, nullable: true })
  fromPincode!: string | null;
  @Column({ name: 'to_pincode', type: 'char', length: 6, nullable: true })
  toPincode!: string | null;
  @Column({ name: 'distance_km', type: 'integer' }) distanceKm!: number;
  @Column({ name: 'transport_mode', type: 'varchar', length: 6 })
  transportMode!: 'road' | 'rail' | 'air' | 'ship';
  @Column({ name: 'vehicle_type', type: 'varchar', length: 8 }) vehicleType!: 'regular' | 'odc';
  @Column({ name: 'vehicle_no', type: 'varchar', length: 15, nullable: true })
  vehicleNo!: string | null;
  @Column({ name: 'transporter_id', type: 'varchar', length: 15, nullable: true })
  transporterId!: string | null;
  @Column({ name: 'transporter_name', type: 'varchar', length: 100, nullable: true })
  transporterName!: string | null;
  @Column({ name: 'transport_doc_no', type: 'varchar', length: 20, nullable: true })
  transportDocNo!: string | null;
  @Column({ name: 'transport_doc_date', type: 'date', nullable: true })
  transportDocDate!: string | null;
  @Column({ name: 'part_b_history', type: 'jsonb' }) partBHistory!: PartBChange[];
  @Column({ type: 'jsonb' }) extensions!: Array<{ at: string; reason: string; validUntil: string }>;
  @Column({ name: 'error_message', type: 'text', nullable: true }) errorMessage!: string | null;
  @Column({ type: 'text', nullable: true }) guidance!: string | null;
  @Column({ name: 'cancelled_at', type: 'timestamptz', nullable: true })
  cancelledAt!: Date | null;
  @Column({ name: 'cancel_reason_code', type: 'smallint', nullable: true })
  cancelReasonCode!: number | null;
  @Column({ name: 'cancel_remarks', type: 'varchar', length: 100, nullable: true })
  cancelRemarks!: string | null;
  @Column({ type: 'jsonb', nullable: true }) payload!: Record<string, unknown> | null;
}

/** TDS paid to the government (Spec 3 §8.2 "challans"). */
@Entity({ schema: 'books', name: 'tds_challans' })
export class TdsChallan extends Audited {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ type: 'varchar', length: 12 }) section!: string;
  @Column({ type: 'char', length: 7 }) fy!: string;
  @Column({ type: 'smallint' }) quarter!: number;
  @money('tax_paise') taxPaise!: number;
  @money('surcharge_paise') surchargePaise!: number;
  @money('cess_paise') cessPaise!: number;
  @money('interest_paise') interestPaise!: number;
  @money('fee_paise') feePaise!: number;
  @money('other_paise') otherPaise!: number;
  @money('total_paise') totalPaise!: number;
  @Column({ name: 'challan_date', type: 'date' }) challanDate!: string;
  @Column({ name: 'bsr_code', type: 'char', length: 7 }) bsrCode!: string;
  @Column({ name: 'challan_serial', type: 'varchar', length: 5 }) challanSerial!: string;
  @Column({ name: 'minor_head', type: 'char', length: 3 }) minorHead!: string;
  @Column({ name: 'paid_from_account_id', type: 'uuid', nullable: true })
  paidFromAccountId!: string | null;
  @Column({ name: 'journal_id', type: 'uuid', nullable: true }) journalId!: string | null;
  @Column({ type: 'varchar', length: 8 }) status!: 'active' | 'void';
  @Column({ type: 'text', nullable: true }) notes!: string | null;
}

@Entity({ schema: 'books', name: 'form26as_imports' })
export class Form26asImport {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ type: 'char', length: 7 }) fy!: string;
  @Column({ name: 'file_name', type: 'varchar', length: 200, nullable: true })
  fileName!: string | null;
  @Column({ name: 'rows_read', type: 'integer' }) rowsRead!: number;
  @Column({ name: 'imported_by', type: 'varchar', length: 128 }) importedBy!: string;
  @Column({ name: 'imported_at', type: 'timestamptz' }) importedAt!: Date;
}

@Entity({ schema: 'books', name: 'form26as_entries' })
export class Form26asEntry extends Audited {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'import_id', type: 'uuid' }) importId!: string;
  @Column({ type: 'char', length: 7 }) fy!: string;
  @Column({ type: 'varchar', length: 4 }) kind!: 'tds' | 'tcs';
  @Column({ name: 'deductor_name', type: 'varchar', length: 200 }) deductorName!: string;
  @Column({ name: 'deductor_tan', type: 'char', length: 10 }) deductorTan!: string;
  @Column({ type: 'varchar', length: 12 }) section!: string;
  @Column({ name: 'txn_date', type: 'date' }) txnDate!: string;
  @money('amount_paid_paise') amountPaidPaise!: number;
  @money('tax_paise') taxPaise!: number;
  @Column({ name: 'booking_status', type: 'varchar', length: 2, nullable: true })
  bookingStatus!: string | null;
  @Column({ name: 'match_status', type: 'varchar', length: 16 }) matchStatus!: Gstr2bMatch;
  @Column({ name: 'contact_id', type: 'uuid', nullable: true }) contactId!: string | null;
  @money('matched_paise') matchedPaise!: number;
  @Column({ type: 'text', nullable: true }) note!: string | null;
  @Column({ type: 'jsonb' }) raw!: Record<string, unknown>;
}

export const GST_COMPLIANCE_ENTITIES = [
  GstReturn,
  Gstr1Section,
  Gstr2bImport,
  Gstr2bEntry,
  ItcRegisterEntry,
  RcmEntry,
  EInvoice,
  EwayBill,
  TdsChallan,
  Form26asImport,
  Form26asEntry,
];
