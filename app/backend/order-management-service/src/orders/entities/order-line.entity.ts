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

const money = { type: 'numeric', precision: 12, scale: 2, default: 0 } as const;

@Entity({ name: 'order_lines' })
@Index('uq_order_lines_order_line_number', ['orderId', 'lineNumber'], { unique: true })
@Index('ix_order_lines_sku', ['sku'])
export class OrderLine {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'order_id', type: 'uuid' })
  orderId!: string;

  @ManyToOne(() => Order, (order) => order.lines, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'order_id', foreignKeyConstraintName: 'fk_order_lines_order' })
  order!: Order;

  @Column({ name: 'line_number', type: 'integer' })
  lineNumber!: number;

  @Column({ type: 'varchar', length: 64 })
  sku!: string;

  @Column({ type: 'varchar', length: 255 })
  name!: string;

  @Column({ name: 'hsn_code', type: 'varchar', length: 16, nullable: true })
  hsnCode!: string | null;

  @Column({ type: 'integer' })
  quantity!: number;

  @Column({ name: 'unit_price', ...money })
  unitPrice!: string;

  @Column({ name: 'discount_amount', ...money })
  discountAmount!: string;

  @Column({ name: 'tax_rate', type: 'numeric', precision: 5, scale: 2, default: 0 })
  taxRate!: string;

  @Column({ name: 'tax_amount', ...money })
  taxAmount!: string;

  @Column({ name: 'line_total', ...money })
  lineTotal!: string;

  @Column({ name: 'weight_grams', type: 'integer', nullable: true })
  weightGrams!: number | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
