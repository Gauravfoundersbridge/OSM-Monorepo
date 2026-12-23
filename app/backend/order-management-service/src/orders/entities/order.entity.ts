import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  VersionColumn,
} from 'typeorm';
import { OrderLine } from './order-line.entity';
import {
  FulfilmentType,
  ORDER_STATUSES,
  OrderSource,
  OrderStatus,
  PAYMENT_MODES,
  PAYMENT_STATUSES,
  PaymentMode,
  PaymentStatus,
  PostalAddress,
  bigintToNumber,
  paise,
} from './order.enums';

/** One customer order (Build Spec 1 §9 `orders`). Money in paise. */
@Entity({ name: 'orders' })
@Index('uq_orders_org_channel_number', ['organisationId', 'channel', 'orderNo'], { unique: true })
@Index('ix_orders_org_status_date', ['organisationId', 'status', 'orderDate'])
export class Order {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  /** Tenant (the spec's tenant_id). */
  @Column({ name: 'organisation_id', type: 'uuid' })
  organisationId!: string;

  @Column({ name: 'order_no', type: 'varchar', length: 64 })
  orderNo!: string;

  /** Channel code until channel connections exist (P10): manual, csv, api, shopify, … */
  @Column({ type: 'varchar', length: 32 })
  channel!: string;

  @Column({ name: 'channel_order_id', type: 'varchar', length: 128, nullable: true })
  channelOrderId!: string | null;

  @Column({ name: 'channel_order_no', type: 'varchar', length: 128, nullable: true })
  channelOrderNo!: string | null;

  @Column({ type: 'varchar', length: 16, default: 'manual' })
  source!: OrderSource;

  @Column({
    type: 'enum',
    enum: ORDER_STATUSES as unknown as string[],
    enumName: 'order_status',
    default: 'received',
  })
  status!: OrderStatus;

  @Column({ name: 'order_date', type: 'timestamptz' })
  orderDate!: Date;

  @Column({
    name: 'payment_mode',
    type: 'enum',
    enum: PAYMENT_MODES as unknown as string[],
    enumName: 'payment_mode',
  })
  paymentMode!: PaymentMode;

  @Column({
    name: 'payment_status',
    type: 'enum',
    enum: PAYMENT_STATUSES as unknown as string[],
    enumName: 'payment_status',
    default: 'pending',
  })
  paymentStatus!: PaymentStatus;

  @Column({ name: 'gateway_payment_id', type: 'varchar', length: 128, nullable: true })
  gatewayPaymentId!: string | null;

  @Column({ type: 'char', length: 3, default: 'INR' })
  currency!: string;

  @Column({ name: 'subtotal_paise', ...paise }) subtotalPaise!: number;
  @Column({ name: 'discount_paise', ...paise }) discountPaise!: number;
  @Column({ name: 'shipping_charged_paise', ...paise }) shippingChargedPaise!: number;
  @Column({ name: 'cod_charge_paise', ...paise }) codChargePaise!: number;
  @Column({ name: 'giftwrap_paise', ...paise }) giftwrapPaise!: number;
  @Column({ name: 'tax_paise', ...paise }) taxPaise!: number;
  @Column({ name: 'total_paise', ...paise }) totalPaise!: number;
  @Column({ name: 'paid_paise', ...paise }) paidPaise!: number;
  @Column({ name: 'cod_to_collect_paise', ...paise }) codToCollectPaise!: number;

  @Column({ name: 'customer_name', type: 'varchar', length: 255 })
  customerName!: string;

  @Column({ name: 'customer_phone', type: 'varchar', length: 20 })
  customerPhone!: string;

  @Column({ name: 'customer_email', type: 'varchar', length: 255, nullable: true })
  customerEmail!: string | null;

  /** Filled by the customers area (P1-10). */
  @Column({ name: 'customer_party_id', type: 'uuid', nullable: true })
  customerPartyId!: string | null;

  /** Snapshot at order time. */
  @Column({ name: 'shipping_address', type: 'jsonb' })
  shippingAddress!: PostalAddress;

  @Column({ name: 'billing_address', type: 'jsonb', nullable: true })
  billingAddress!: PostalAddress | null;

  /** Location id owned by warehouse-management-service; no cross-service FK. */
  @Column({ name: 'ship_from_location_id', type: 'uuid', nullable: true })
  shipFromLocationId!: string | null;

  @Column({ name: 'fulfilment_type', type: 'varchar', length: 16, default: 'self' })
  fulfilmentType!: FulfilmentType;

  @Column({ type: 'boolean', default: false }) priority!: boolean;
  @Column({ name: 'is_b2b', type: 'boolean', default: false }) isB2b!: boolean;
  @Column({ name: 'is_gift', type: 'boolean', default: false }) isGift!: boolean;

  @Column({ name: 'po_number', type: 'varchar', length: 64, nullable: true })
  poNumber!: string | null;
  @Column({ name: 'po_date', type: 'date', nullable: true }) poDate!: string | null;
  @Column({ name: 'payment_terms_days', type: 'integer', nullable: true })
  paymentTermsDays!: number | null;

  @Column({ name: 'promise_date', type: 'date', nullable: true }) promiseDate!: string | null;
  @Column({ name: 'process_by', type: 'timestamptz', nullable: true }) processBy!: Date | null;
  @Column({ name: 'ship_by', type: 'timestamptz', nullable: true }) shipBy!: Date | null;
  /** An SLA breach is open on this order (set and cleared by the SLA job, Phase 5). */
  @Column({ name: 'sla_breached', type: 'boolean', default: false }) slaBreached!: boolean;

  @Column({ name: 'risk_score', type: 'smallint', nullable: true }) riskScore!: number | null;
  @Column({ name: 'risk_band', type: 'varchar', length: 8, nullable: true })
  riskBand!: string | null;
  @Column({ name: 'risk_reasons', type: 'jsonb', nullable: true })
  riskReasons!: string[] | null;
  @Column({ name: 'confirmation_status', type: 'varchar', length: 24, nullable: true })
  confirmationStatus!: string | null;
  /** When the WhatsApp confirm prompt went out / the call desk got the order (P9 timeouts). */
  @Column({ name: 'confirmation_requested_at', type: 'timestamptz', nullable: true })
  confirmationRequestedAt!: Date | null;
  /** Live invoice (§9 `invoice_id`); `invoice_no` denormalised for the list (P9). */
  @Column({ name: 'invoice_id', type: 'uuid', nullable: true }) invoiceId!: string | null;
  @Column({ name: 'invoice_no', type: 'varchar', length: 32, nullable: true })
  invoiceNo!: string | null;

  @Column({ name: 'hold_reason_code', type: 'varchar', length: 64, nullable: true })
  holdReasonCode!: string | null;

  @Column({ name: 'cancelled_at', type: 'timestamptz', nullable: true })
  cancelledAt!: Date | null;
  @Column({ name: 'cancel_reason_code', type: 'varchar', length: 64, nullable: true })
  cancelReasonCode!: string | null;
  @Column({ name: 'cancel_note', type: 'text', nullable: true }) cancelNote!: string | null;
  @Column({ name: 'cancelled_by', type: 'varchar', length: 128, nullable: true })
  cancelledBy!: string | null;

  /** Set on child orders created by a split (§6.1). */
  @Column({ name: 'parent_order_id', type: 'uuid', nullable: true })
  parentOrderId!: string | null;

  /** The order was split into child orders (§6.1); kept for the record, no longer actionable. */
  @Column({ name: 'is_split_parent', type: 'boolean', default: false })
  isSplitParent!: boolean;

  @Column({ type: 'text', array: true, default: () => "'{}'" }) tags!: string[];
  /** Open exception flags: unmapped_sku, invalid_address, failed_label, sync_error (§5.1). */
  @Column({ type: 'text', array: true, default: () => "'{}'" }) exceptions!: string[];

  @Column({ name: 'customer_note', type: 'text', nullable: true }) customerNote!: string | null;
  /** Internal note from Sprint 1; moves to order_notes in P1-08. */
  @Column({ type: 'text', nullable: true }) notes!: string | null;

  @Column({ name: 'weight_estimate_g', type: 'integer', nullable: true })
  weightEstimateG!: number | null;

  @Column({
    name: 'expected_margin_paise',
    type: 'bigint',
    nullable: true,
    transformer: bigintToNumber,
  })
  expectedMarginPaise!: number | null;
  @Column({ name: 'expected_rule_version', type: 'varchar', length: 32, nullable: true })
  expectedRuleVersion!: string | null;
  /** Last expected-values result (totals + basis) for the record (P9). */
  @Column({ name: 'expected_values', type: 'jsonb', nullable: true })
  expectedValues!: Record<string, unknown> | null;

  @Column({ name: 'channel_raw', type: 'jsonb', nullable: true })
  channelRaw!: Record<string, unknown> | null;

  @OneToMany(() => OrderLine, (line) => line.order, { cascade: true })
  lines!: OrderLine[];

  /** Optimistic lock for edits (If-Match, §11). */
  @VersionColumn({ default: 1 }) version!: number;

  @Column({ name: 'created_by', type: 'varchar', length: 128, nullable: true })
  createdBy!: string | null;
  @Column({ name: 'updated_by', type: 'varchar', length: 128, nullable: true })
  updatedBy!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
}
