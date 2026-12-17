import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  VersionColumn,
} from 'typeorm';
import { paiseTransformer } from '../common/money';
import { RegistrationType, TaxKind } from './gst-calculator';
import { DeducteeKind } from './rules/tds-rules';

export interface GstAddress {
  line1?: string;
  line2?: string;
  city?: string;
  pincode?: string;
}

/** One GSTIN of a legal entity (each GSTIN is a branch; Spec 3 §3). */
@Entity({ schema: 'books', name: 'gst_registrations' })
export class GstRegistration {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ type: 'char', length: 15 }) gstin!: string;
  @Column({ name: 'legal_name', type: 'varchar', length: 200 }) legalName!: string;
  @Column({ name: 'trade_name', type: 'varchar', length: 200, nullable: true })
  tradeName!: string | null;
  @Column({ name: 'state_code', type: 'char', length: 2 }) stateCode!: string;
  @Column({ name: 'registration_type', type: 'varchar', length: 24 })
  registrationType!: RegistrationType;
  /** Monthly returns, or quarterly under QRMP. */
  @Column({ name: 'filing_frequency', type: 'varchar', length: 16 })
  filingFrequency!: 'monthly' | 'quarterly';
  @Column({ name: 'effective_from', type: 'date' }) effectiveFrom!: string;
  @Column({ name: 'cancelled_on', type: 'date', nullable: true }) cancelledOn!: string | null;
  /** Default registration for new documents of the entity. */
  @Column({ name: 'is_primary', type: 'boolean' }) isPrimary!: boolean;
  /** Aggregate turnover of the previous year above ₹5 crore (6-digit HSN). */
  @Column({ name: 'aato_above_5cr', type: 'boolean' }) aatoAbove5Cr!: boolean;
  /** E-invoicing applies to documents on or after this date. */
  @Column({ name: 'einvoice_from', type: 'date', nullable: true }) einvoiceFrom!: string | null;
  @Column({ name: 'eway_bill_enabled', type: 'boolean' }) ewayBillEnabled!: boolean;
  /** Letter of undertaking for zero-rated supplies without tax. */
  @Column({ name: 'lut_number', type: 'varchar', length: 40, nullable: true })
  lutNumber!: string | null;
  @Column({ name: 'lut_valid_from', type: 'date', nullable: true }) lutValidFrom!: string | null;
  @Column({ name: 'lut_valid_to', type: 'date', nullable: true }) lutValidTo!: string | null;
  /** Round invoice totals to the rupee (difference to round-off). */
  @Column({ name: 'round_off', type: 'boolean' }) roundOff!: boolean;
  @Column({ type: 'jsonb', nullable: true }) address!: GstAddress | null;
  /** GSTR-3B: claim ITC only for bills matched in GSTR-2B (B6). */
  @Column({ name: 'itc_strict', type: 'boolean', default: true }) itcStrict!: boolean;
  /** Connection to a GST Suvidha Provider (none chosen yet: files are used). */
  @Column({ name: 'gsp_status', type: 'varchar', length: 16, default: 'not_connected' })
  gspStatus!: 'not_connected' | 'connected' | 'expired';
  /** GST portal user name; the password and OTP are never stored. */
  @Column({ name: 'portal_username', type: 'varchar', length: 60, nullable: true })
  portalUsername!: string | null;
  @Column({ name: 'is_active', type: 'boolean' }) isActive!: boolean;
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

/**
 * A GST rate of the entity (Zoho "Taxes"), versioned: a rate change closes the current
 * row (`effectiveTo`) and opens a new one, so old documents keep their rate.
 */
@Entity({ schema: 'books', name: 'tax_rates' })
export class TaxRate {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  /** Stable code documents refer to, e.g. GST18. */
  @Column({ type: 'varchar', length: 32 }) code!: string;
  @Column({ type: 'varchar', length: 80 }) name!: string;
  @Column({ type: 'varchar', length: 16 }) kind!: TaxKind;
  /** Basis points: 1800 = 18 %. */
  @Column({ name: 'rate_bp', type: 'integer' }) rateBp!: number;
  @Column({ name: 'cess_bp', type: 'integer' }) cessBp!: number;
  @Column({ name: 'cess_per_unit_paise', type: 'bigint', transformer: paiseTransformer })
  cessPerUnitPaise!: number;
  @Column({ name: 'effective_from', type: 'date' }) effectiveFrom!: string;
  @Column({ name: 'effective_to', type: 'date', nullable: true }) effectiveTo!: string | null;
  @Column({ name: 'is_active', type: 'boolean' }) isActive!: boolean;
  @Column({ name: 'is_system', type: 'boolean' }) isSystem!: boolean;
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

/** TDS deductor details and TDS/TCS switches of an entity (Zoho "TDS deductor"). */
@Entity({ schema: 'books', name: 'tax_settings' })
export class TaxSettings {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ type: 'char', length: 10, nullable: true }) tan!: string | null;
  @Column({ name: 'deductor_category', type: 'varchar', length: 24 }) deductorCategory!: string;
  @Column({ name: 'responsible_person', type: 'varchar', length: 120, nullable: true })
  responsiblePerson!: string | null;
  @Column({ name: 'responsible_designation', type: 'varchar', length: 80, nullable: true })
  responsibleDesignation!: string | null;
  @Column({ name: 'tds_enabled', type: 'boolean' }) tdsEnabled!: boolean;
  /** Own turnover above ₹10 crore: deduct 194Q on purchases of goods. */
  @Column({ name: 'deducts_194q', type: 'boolean' }) deducts194Q!: boolean;
  /** Collect TCS under 206C(1H) (only for dates when that section was in force). */
  @Column({ name: 'tcs_206c1h_enabled', type: 'boolean' }) tcs206C1HEnabled!: boolean;
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

/** Lower or nil deduction certificate (s.197) a deductee gave us. */
@Entity({ schema: 'books', name: 'tds_certificates' })
export class TdsCertificate {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'party_id', type: 'uuid', nullable: true }) partyId!: string | null;
  @Column({ name: 'deductee_name', type: 'varchar', length: 200 }) deducteeName!: string;
  @Column({ type: 'char', length: 10 }) pan!: string;
  @Column({ type: 'varchar', length: 12 }) section!: string;
  @Column({ name: 'certificate_no', type: 'varchar', length: 40 }) certificateNo!: string;
  @Column({ name: 'rate_bp', type: 'integer' }) rateBp!: number;
  /** Amount the certificate covers; above it the normal rate applies. */
  @Column({ name: 'limit_paise', type: 'bigint', transformer: paiseTransformer })
  limitPaise!: number;
  @Column({ name: 'valid_from', type: 'date' }) validFrom!: string;
  @Column({ name: 'valid_to', type: 'date' }) validTo!: string;
  @Column({ type: 'text', nullable: true }) notes!: string | null;
  @Column({ name: 'is_active', type: 'boolean' }) isActive!: boolean;
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

/**
 * TDS the entity deducted (or would have, below the limit) on a bill, payment or
 * advance. Rows below the limit carry tds 0 but count towards the year's limit.
 */
@Entity({ schema: 'books', name: 'tds_deductions' })
export class TdsDeduction {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'party_id', type: 'uuid', nullable: true }) partyId!: string | null;
  /** Who the limits are tracked for: party id, else PAN, else name. */
  @Column({ name: 'deductee_key', type: 'varchar', length: 64 }) deducteeKey!: string;
  @Column({ name: 'deductee_name', type: 'varchar', length: 200 }) deducteeName!: string;
  @Column({ type: 'char', length: 10, nullable: true }) pan!: string | null;
  @Column({ name: 'deductee_kind', type: 'varchar', length: 16 }) deducteeKind!: DeducteeKind;
  @Column({ type: 'varchar', length: 12 }) section!: string;
  @Column({ name: 'txn_date', type: 'date' }) txnDate!: string;
  /** Financial year, e.g. 2026-27. */
  @Column({ type: 'char', length: 7 }) fy!: string;
  @Column({ type: 'smallint' }) quarter!: number;
  @Column({ name: 'base_paise', type: 'bigint', transformer: paiseTransformer })
  basePaise!: number;
  @Column({ name: 'taxable_base_paise', type: 'bigint', transformer: paiseTransformer })
  taxableBasePaise!: number;
  @Column({ name: 'rate_bp', type: 'integer' }) rateBp!: number;
  @Column({ name: 'tds_paise', type: 'bigint', transformer: paiseTransformer })
  tdsPaise!: number;
  @Column({ type: 'varchar', length: 24 }) reason!: string;
  @Column({ name: 'certificate_id', type: 'uuid', nullable: true }) certificateId!: string | null;
  @Column({ name: 'certificate_base_paise', type: 'bigint', transformer: paiseTransformer })
  certificateBasePaise!: number;
  @Column({ name: 'source_kind', type: 'varchar', length: 16 })
  sourceKind!: 'bill' | 'payment' | 'advance' | 'manual';
  @Column({ name: 'source_id', type: 'uuid', nullable: true }) sourceId!: string | null;
  @Column({ type: 'varchar', length: 64, nullable: true }) reference!: string | null;
  @Column({ name: 'journal_id', type: 'uuid', nullable: true }) journalId!: string | null;
  @Column({ name: 'challan_id', type: 'uuid', nullable: true }) challanId!: string | null;
  @Column({ type: 'varchar', length: 12 }) status!: 'active' | 'reversed';
  @Column({ name: 'reversal_reason', type: 'text', nullable: true }) reversalReason!: string | null;
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}
