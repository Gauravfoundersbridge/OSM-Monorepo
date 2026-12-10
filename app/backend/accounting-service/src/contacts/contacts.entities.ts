import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  VersionColumn,
} from 'typeorm';
import { paiseTransformer } from '../common/money';
import { DeducteeKind } from '../tax/rules/tds-rules';

/** How GST applies to a contact (Zoho "GST treatment"). */
export type GstTreatment =
  'registered' | 'composition' | 'unregistered' | 'consumer' | 'overseas' | 'sez' | 'deemed_export';

export const GST_TREATMENTS: readonly GstTreatment[] = [
  'registered',
  'composition',
  'unregistered',
  'consumer',
  'overseas',
  'sez',
  'deemed_export',
];

/** Treatments that need the contact's GSTIN. */
export const NEEDS_GSTIN: readonly GstTreatment[] = [
  'registered',
  'composition',
  'sez',
  'deemed_export',
];

export type RecordSource = 'manual' | 'import' | 'oms' | 'wms';

export interface Address {
  attention?: string;
  line1?: string;
  line2?: string;
  city?: string;
  /** GST state code (27 = Maharashtra); empty outside India. */
  stateCode?: string;
  pincode?: string;
  country?: string;
  phone?: string;
}

export interface ContactPerson {
  name: string;
  email?: string;
  phone?: string;
  designation?: string;
  isPrimary?: boolean;
}

/** A customer and/or vendor of an entity (Spec 3 `contacts_ext`; Books-local, ADR-B001). */
@Entity({ schema: 'books', name: 'contacts' })
export class Contact {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'is_customer', type: 'boolean' }) isCustomer!: boolean;
  @Column({ name: 'is_vendor', type: 'boolean' }) isVendor!: boolean;
  /** Name shown on documents and lists; unique within the entity. */
  @Column({ name: 'display_name', type: 'varchar', length: 200 }) displayName!: string;
  @Column({ name: 'company_name', type: 'varchar', length: 200, nullable: true })
  companyName!: string | null;
  @Column({ type: 'varchar', length: 200, nullable: true }) email!: string | null;
  @Column({ type: 'varchar', length: 32, nullable: true }) phone!: string | null;
  @Column({ name: 'gst_treatment', type: 'varchar', length: 24 }) gstTreatment!: GstTreatment;
  @Column({ type: 'char', length: 15, nullable: true }) gstin!: string | null;
  @Column({ type: 'char', length: 10, nullable: true }) pan!: string | null;
  /** Default place of supply (state code; 96 outside India). */
  @Column({ name: 'place_of_supply', type: 'char', length: 2, nullable: true })
  placeOfSupply!: string | null;
  @Column({ name: 'billing_address', type: 'jsonb', nullable: true })
  billingAddress!: Address | null;
  @Column({ name: 'shipping_address', type: 'jsonb', nullable: true })
  shippingAddress!: Address | null;
  @Column({ name: 'contact_persons', type: 'jsonb' }) contactPersons!: ContactPerson[];
  /** Days to pay; null = due on receipt. */
  @Column({ name: 'payment_terms_days', type: 'integer', nullable: true })
  paymentTermsDays!: number | null;
  @Column({
    name: 'credit_limit_paise',
    type: 'bigint',
    nullable: true,
    transformer: paiseTransformer,
  })
  creditLimitPaise!: number | null;
  /** New invoices are refused while on hold. */
  @Column({ name: 'credit_hold', type: 'boolean' }) creditHold!: boolean;
  @Column({ type: 'char', length: 3 }) currency!: string;
  /** Overrides the default receivable (Sundry debtors) for this customer. */
  @Column({ name: 'receivable_account_id', type: 'uuid', nullable: true })
  receivableAccountId!: string | null;
  /** Overrides the default payable (Sundry creditors) for this vendor. */
  @Column({ name: 'payable_account_id', type: 'uuid', nullable: true })
  payableAccountId!: string | null;
  /** Vendors: TDS deductee type (from the PAN when given). */
  @Column({ name: 'deductee_kind', type: 'varchar', length: 16, nullable: true })
  deducteeKind!: DeducteeKind | null;
  /** Vendors: default TDS section on bills. */
  @Column({ name: 'tds_section', type: 'varchar', length: 12, nullable: true })
  tdsSection!: string | null;
  @Column({ name: 'msme_type', type: 'varchar', length: 8, nullable: true })
  msmeType!: 'micro' | 'small' | 'medium' | null;
  @Column({ name: 'udyam_number', type: 'varchar', length: 19, nullable: true })
  udyamNumber!: string | null;
  /** Vendor bank account for payment runs (B4). */
  @Column({ name: 'bank_account_name', type: 'varchar', length: 120, nullable: true })
  bankAccountName!: string | null;
  @Column({ name: 'bank_account_number', type: 'varchar', length: 18, nullable: true })
  bankAccountNumber!: string | null;
  @Column({ name: 'bank_ifsc', type: 'char', length: 11, nullable: true })
  bankIfsc!: string | null;
  @Column({ name: 'bank_name', type: 'varchar', length: 120, nullable: true })
  bankName!: string | null;
  @Column({ type: 'text', nullable: true }) notes!: string | null;
  @Column({ type: 'text', array: true }) tags!: string[];
  /** Ids in other modules, e.g. { "oms.customerId": "…" }; filled when modules are linked. */
  @Column({ name: 'external_refs', type: 'jsonb' }) externalRefs!: Record<string, string>;
  @Column({ type: 'varchar', length: 12 }) source!: RecordSource;
  @Column({ name: 'is_active', type: 'boolean' }) isActive!: boolean;
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

/** A good or service the entity sells and/or buys (Spec 3 `items_ext`). */
@Entity({ schema: 'books', name: 'items' })
export class Item {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'item_type', type: 'varchar', length: 8 }) itemType!: 'goods' | 'service';
  @Column({ type: 'varchar', length: 200 }) name!: string;
  @Column({ type: 'varchar', length: 64, nullable: true }) sku!: string | null;
  /** Unit of measure printed on invoices (pcs, kg, box…). */
  @Column({ type: 'varchar', length: 16, nullable: true }) unit!: string | null;
  @Column({ name: 'hsn_sac', type: 'varchar', length: 8, nullable: true }) hsnSac!: string | null;
  /** Default tax rate code (GST18…); the version in force on each document's date applies. */
  @Column({ name: 'tax_code', type: 'varchar', length: 32, nullable: true })
  taxCode!: string | null;
  @Column({ name: 'is_sellable', type: 'boolean' }) isSellable!: boolean;
  @Column({
    name: 'sales_price_paise',
    type: 'bigint',
    nullable: true,
    transformer: paiseTransformer,
  })
  salesPricePaise!: number | null;
  @Column({ name: 'sales_account_id', type: 'uuid', nullable: true })
  salesAccountId!: string | null;
  @Column({ name: 'sales_description', type: 'text', nullable: true })
  salesDescription!: string | null;
  @Column({ name: 'is_purchasable', type: 'boolean' }) isPurchasable!: boolean;
  @Column({
    name: 'purchase_price_paise',
    type: 'bigint',
    nullable: true,
    transformer: paiseTransformer,
  })
  purchasePricePaise!: number | null;
  @Column({ name: 'purchase_account_id', type: 'uuid', nullable: true })
  purchaseAccountId!: string | null;
  @Column({ name: 'purchase_description', type: 'text', nullable: true })
  purchaseDescription!: string | null;
  /** Ids in other modules, e.g. { "wms.skuId": "…" }. */
  @Column({ name: 'external_refs', type: 'jsonb' }) externalRefs!: Record<string, string>;
  @Column({ type: 'varchar', length: 12 }) source!: RecordSource;
  @Column({ name: 'is_active', type: 'boolean' }) isActive!: boolean;
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}
