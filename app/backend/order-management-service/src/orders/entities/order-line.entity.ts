import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Order } from './order.entity';
import { bigintToNumber, LINE_STATUSES, LineStatus, paise } from './order.enums';

/** One SKU on an order (Build Spec 1 §9 `order_lines`). Status is derived from the quantities. */
@Entity({ name: 'order_lines' })
@Index('uq_order_lines_order_line_no', ['orderId', 'lineNo'], { unique: true })
@Index('ix_order_lines_sku', ['sku'])
export class OrderLine {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'order_id', type: 'uuid' })
  orderId!: string;

  @ManyToOne(() => Order, (order) => order.lines, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'order_id', foreignKeyConstraintName: 'fk_order_lines_order' })
  order!: Order;

  @Column({ name: 'line_no', type: 'integer' })
  lineNo!: number;

  /** Seller SKU code as received; `skuId` links to the SKU master once mapped (P1-09). */
  @Column({ type: 'varchar', length: 64 })
  sku!: string;

  @Column({ name: 'sku_id', type: 'uuid', nullable: true }) skuId!: string | null;
  @Column({ name: 'channel_sku', type: 'varchar', length: 128, nullable: true })
  channelSku!: string | null;
  @Column({ name: 'listing_id', type: 'uuid', nullable: true }) listingId!: string | null;

  @Column({ name: 'title_snapshot', type: 'varchar', length: 255 })
  titleSnapshot!: string;

  @Column({ name: 'hsn_code', type: 'varchar', length: 16, nullable: true })
  hsnCode!: string | null;

  @Column({
    type: 'enum',
    enum: LINE_STATUSES as unknown as string[],
    enumName: 'line_status',
    default: 'open',
  })
  status!: LineStatus;

  @Column({ name: 'qty_ordered', type: 'integer' }) qtyOrdered!: number;
  @Column({ name: 'qty_cancelled', type: 'integer', default: 0 }) qtyCancelled!: number;
  @Column({ name: 'qty_allocated', type: 'integer', default: 0 }) qtyAllocated!: number;
  @Column({ name: 'qty_packed', type: 'integer', default: 0 }) qtyPacked!: number;
  @Column({ name: 'qty_shipped', type: 'integer', default: 0 }) qtyShipped!: number;
  @Column({ name: 'qty_delivered', type: 'integer', default: 0 }) qtyDelivered!: number;
  @Column({ name: 'qty_returned', type: 'integer', default: 0 }) qtyReturned!: number;

  @Column({ name: 'unit_price_paise', ...paise }) unitPricePaise!: number;
  @Column({ name: 'discount_paise', ...paise }) discountPaise!: number;
  @Column({ name: 'tax_rate', type: 'numeric', precision: 5, scale: 2, default: 0 })
  taxRate!: string;
  /** Total tax on the line; the CGST/SGST/IGST split is filled at invoicing (P9-04). */
  @Column({ name: 'tax_paise', ...paise }) taxPaise!: number;
  @Column({ name: 'cgst_paise', ...paise }) cgstPaise!: number;
  @Column({ name: 'sgst_paise', ...paise }) sgstPaise!: number;
  @Column({ name: 'igst_paise', ...paise }) igstPaise!: number;
  @Column({ name: 'cess_paise', ...paise }) cessPaise!: number;
  @Column({ name: 'line_total_paise', ...paise }) lineTotalPaise!: number;

  @Column({ name: 'weight_g', type: 'integer', nullable: true }) weightG!: number | null;

  /** Expected values at order time (§10, §9; P9 `pricing`). */
  @Column({
    name: 'expected_platform_fee_paise',
    type: 'bigint',
    nullable: true,
    transformer: bigintToNumber,
  })
  expectedPlatformFeePaise!: number | null;
  @Column({
    name: 'expected_gateway_fee_paise',
    type: 'bigint',
    nullable: true,
    transformer: bigintToNumber,
  })
  expectedGatewayFeePaise!: number | null;
  @Column({
    name: 'expected_shipping_paise',
    type: 'bigint',
    nullable: true,
    transformer: bigintToNumber,
  })
  expectedShippingPaise!: number | null;
  @Column({
    name: 'expected_packaging_paise',
    type: 'bigint',
    nullable: true,
    transformer: bigintToNumber,
  })
  expectedPackagingPaise!: number | null;
  @Column({
    name: 'expected_return_cost_paise',
    type: 'bigint',
    nullable: true,
    transformer: bigintToNumber,
  })
  expectedReturnCostPaise!: number | null;
  @Column({
    name: 'expected_tax_paise',
    type: 'bigint',
    nullable: true,
    transformer: bigintToNumber,
  })
  expectedTaxPaise!: number | null;
  @Column({
    name: 'expected_cogs_paise',
    type: 'bigint',
    nullable: true,
    transformer: bigintToNumber,
  })
  expectedCogsPaise!: number | null;
  @Column({
    name: 'expected_margin_paise',
    type: 'bigint',
    nullable: true,
    transformer: bigintToNumber,
  })
  expectedMarginPaise!: number | null;
  @Column({ name: 'expected_rule_version', type: 'varchar', length: 32, nullable: true })
  expectedRuleVersion!: string | null;

  @Column({ name: 'bundle_parent_line_id', type: 'uuid', nullable: true })
  bundleParentLineId!: string | null;
  @Column({ name: 'reservation_id', type: 'uuid', nullable: true })
  reservationId!: string | null;
  @Column({ name: 'shipment_id', type: 'uuid', nullable: true }) shipmentId!: string | null;
  @Column({ name: 'batch_no', type: 'varchar', length: 64, nullable: true })
  batchNo!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
}
