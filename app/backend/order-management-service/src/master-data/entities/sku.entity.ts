import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  VersionColumn,
} from 'typeorm';
import { bigintToNumber } from '../../orders/entities/order.enums';

/**
 * SKU master stub (P1-09, Build Spec 1 §9). Order lines keep the seller SKU code as received and
 * link here through `order_lines.sku_id` once mapped. Dimensions in millimetres, weight in grams.
 */
@Entity({ name: 'skus' })
@Index('uq_skus_org_code', ['organisationId', 'code'], { unique: true })
export class Sku {
  @PrimaryGeneratedColumn('uuid') id!: string;

  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;

  @Column({ type: 'varchar', length: 64 }) code!: string;
  @Column({ type: 'varchar', length: 255 }) title!: string;
  @Column({ name: 'hsn_code', type: 'varchar', length: 16, nullable: true }) hsnCode!:
    string | null;
  @Column({ name: 'weight_g', type: 'integer', nullable: true }) weightG!: number | null;
  @Column({ name: 'length_mm', type: 'integer', nullable: true }) lengthMm!: number | null;
  @Column({ name: 'breadth_mm', type: 'integer', nullable: true }) breadthMm!: number | null;
  @Column({ name: 'height_mm', type: 'integer', nullable: true }) heightMm!: number | null;
  @Column({ name: 'mrp_paise', type: 'bigint', nullable: true, transformer: bigintToNumber })
  mrpPaise!: number | null;
  @Column({ name: 'tax_rate', type: 'numeric', precision: 5, scale: 2, default: 0 })
  taxRate!: string;
  /** Default unit cost for expected COGS until WMS gives FIFO cost (P9). */
  @Column({ name: 'cost_paise', type: 'bigint', nullable: true, transformer: bigintToNumber })
  costPaise!: number | null;
  /** Category for marketplace fee rules (P9). */
  @Column({ type: 'varchar', length: 64, nullable: true }) category!: string | null;
  @Column({ name: 'is_active', type: 'boolean', default: true }) isActive!: boolean;

  @VersionColumn({ default: 1 }) version!: number;
  @Column({ name: 'created_by', type: 'varchar', length: 128, nullable: true })
  createdBy!: string | null;
  @Column({ name: 'updated_by', type: 'varchar', length: 128, nullable: true })
  updatedBy!: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
}
