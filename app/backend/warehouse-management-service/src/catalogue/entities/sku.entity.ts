import { Column, Entity } from 'typeorm';
import { StandardEntity } from '../../common/entity-columns';

export const ITEM_CLASSES = [
  'general',
  'fragile',
  'liquid',
  'cosmetic',
  'food',
  'supplement',
  'electronics',
  'apparel',
] as const;
export type ItemClass = (typeof ITEM_CLASSES)[number];

/** SKU read-model (D-04). Owned by catalogue masters later; seeded locally in Phase 1. */
@Entity({ schema: 'wms', name: 'skus' })
export class Sku extends StandardEntity {
  @Column({ type: 'text' }) code!: string;
  @Column({ type: 'text' }) name!: string;
  @Column({ type: 'text' }) category!: string;
  @Column({ name: 'sub_category', type: 'text', nullable: true }) subCategory!: string | null;
  @Column({ type: 'text', nullable: true }) brand!: string | null;
  @Column({ name: 'item_class', type: 'text', default: 'general' }) itemClass!: ItemClass;
  @Column({ type: 'text', default: 'each' }) uom!: string;
  @Column({ name: 'weight_g', type: 'int', nullable: true }) weightG!: number | null;
  @Column({ name: 'weight_needs_review', type: 'boolean', default: false })
  weightNeedsReview!: boolean;
  @Column({ name: 'length_mm', type: 'int', nullable: true }) lengthMm!: number | null;
  @Column({ name: 'width_mm', type: 'int', nullable: true }) widthMm!: number | null;
  @Column({ name: 'height_mm', type: 'int', nullable: true }) heightMm!: number | null;
  @Column({ name: 'mrp_paise', type: 'bigint', nullable: true }) mrpPaise!: string | null;
  @Column({ name: 'standard_cost_paise', type: 'bigint', nullable: true }) standardCostPaise!:
    string | null;
  @Column({ name: 'hsn_code', type: 'text', nullable: true }) hsnCode!: string | null;
  @Column({ name: 'image_url', type: 'text', nullable: true }) imageUrl!: string | null;
  @Column({ name: 'is_batch_tracked', type: 'boolean', default: false }) isBatchTracked!: boolean;
  @Column({ name: 'is_expiry_tracked', type: 'boolean', default: false }) isExpiryTracked!: boolean;
  @Column({ name: 'is_serial_captured', type: 'boolean', default: false })
  isSerialCaptured!: boolean;
  @Column({ name: 'min_shelf_life_days', type: 'int', nullable: true }) minShelfLifeDays!:
    number | null;
  @Column({ name: 'is_bundle', type: 'boolean', default: false }) isBundle!: boolean;
  @Column({ name: 'abc_class', type: 'text', nullable: true }) abcClass!: 'A' | 'B' | 'C' | null;
  @Column({ type: 'text', default: 'active' }) status!: 'active' | 'inactive';
  @Column({ name: 'source_version', type: 'int', default: 1 }) sourceVersion!: number;
}
