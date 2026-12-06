import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { OrderLine } from './order-line.entity';
import { OrderStatus, PaymentMode, PostalAddress } from './order.enums';

const money = { type: 'numeric', precision: 12, scale: 2, default: 0 } as const;

@Entity({ name: 'orders' })
@Index('uq_orders_org_channel_number', ['organisationId', 'channel', 'orderNumber'], {
  unique: true,
})
@Index('ix_orders_org_status', ['organisationId', 'status'])
export class Order {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'organisation_id', type: 'uuid' })
  organisationId!: string;

  @Column({ name: 'order_number', type: 'varchar', length: 64 })
  orderNumber!: string;

  @Column({ type: 'varchar', length: 32 })
  channel!: string;

  @Column({ name: 'channel_order_id', type: 'varchar', length: 128, nullable: true })
  channelOrderId!: string | null;

  @Column({
    type: 'enum',
    enum: OrderStatus,
    enumName: 'order_status',
    default: OrderStatus.New,
  })
  status!: OrderStatus;

  @Column({ name: 'payment_mode', type: 'enum', enum: PaymentMode, enumName: 'payment_mode' })
  paymentMode!: PaymentMode;

  @Column({ type: 'char', length: 3, default: 'INR' })
  currency!: string;

  @Column({ name: 'subtotal_amount', ...money })
  subtotalAmount!: string;

  @Column({ name: 'shipping_amount', ...money })
  shippingAmount!: string;

  @Column({ name: 'discount_amount', ...money })
  discountAmount!: string;

  @Column({ name: 'tax_amount', ...money })
  taxAmount!: string;

  @Column({ name: 'total_amount', ...money })
  totalAmount!: string;

  @Column({ name: 'cod_amount', ...money })
  codAmount!: string;

  @Column({ name: 'customer_name', type: 'varchar', length: 255 })
  customerName!: string;

  @Column({ name: 'customer_phone', type: 'varchar', length: 20 })
  customerPhone!: string;

  @Column({ name: 'customer_email', type: 'varchar', length: 255, nullable: true })
  customerEmail!: string | null;

  @Column({ name: 'shipping_address', type: 'jsonb' })
  shippingAddress!: PostalAddress;

  @Column({ name: 'billing_address', type: 'jsonb', nullable: true })
  billingAddress!: PostalAddress | null;

  @Column({ name: 'pickup_location_id', type: 'uuid', nullable: true })
  pickupLocationId!: string | null;

  @Column({ name: 'ordered_at', type: 'timestamptz' })
  orderedAt!: Date;

  @Column({ name: 'cancelled_at', type: 'timestamptz', nullable: true })
  cancelledAt!: Date | null;

  @Column({ name: 'cancellation_reason', type: 'text', nullable: true })
  cancellationReason!: string | null;

  @Column({ name: 'channel_payload', type: 'jsonb', nullable: true })
  channelPayload!: Record<string, unknown> | null;

  @Column({ type: 'text', nullable: true })
  notes!: string | null;

  @OneToMany(() => OrderLine, (line) => line.order, { cascade: true })
  lines!: OrderLine[];

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
