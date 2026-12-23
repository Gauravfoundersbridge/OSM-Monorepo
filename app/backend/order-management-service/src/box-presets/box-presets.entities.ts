import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';
import { bigintToNumber } from '../orders/entities/order.enums';

const numeric = {
  to: (v: number | null | undefined) => v,
  from: (v: string | null) => (v === null ? null : Number(v)),
};

/** §8.8 Packaging box presets, used for volumetric estimates and expected packaging cost. */
@Entity({ name: 'box_presets' })
export class BoxPreset {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid', select: false }) organisationId!: string;
  @Column({ type: 'varchar', length: 80 }) name!: string;
  @Column({ name: 'length_mm', type: 'integer' }) lengthMm!: number;
  @Column({ name: 'width_mm', type: 'integer' }) widthMm!: number;
  @Column({ name: 'height_mm', type: 'integer' }) heightMm!: number;
  @Column({ name: 'tare_g', type: 'integer', default: 0 }) tareG!: number;
  @Column({ name: 'cost_paise', type: 'bigint', default: 0, transformer: bigintToNumber })
  costPaise!: number;
  @Column({ name: 'is_default', type: 'boolean', default: false }) isDefault!: boolean;
}

/** Marketplace fee rules: a local stand-in for Recon's `FeeRulesQuery` (§10 expected platform fee). */
@Entity({ name: 'channel_fee_rules' })
export class ChannelFeeRule {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid', select: false }) organisationId!: string;
  @Column({ type: 'varchar', length: 32 }) channel!: string;
  @Column({ type: 'varchar', length: 64, nullable: true }) category!: string | null;
  @Column({ name: 'min_price_paise', type: 'bigint', default: 0, transformer: bigintToNumber })
  minPricePaise!: number;
  @Column({ name: 'max_price_paise', type: 'bigint', nullable: true, transformer: bigintToNumber })
  maxPricePaise!: number | null;
  @Column({
    name: 'commission_percent',
    type: 'numeric',
    precision: 5,
    scale: 2,
    default: 0,
    transformer: numeric,
  })
  commissionPercent!: number;
  @Column({ name: 'fixed_fee_paise', type: 'bigint', default: 0, transformer: bigintToNumber })
  fixedFeePaise!: number;
  @Column({ type: 'integer', default: 100 }) priority!: number;
}
