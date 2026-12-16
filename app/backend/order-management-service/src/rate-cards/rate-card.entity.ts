import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

export const RATE_CARD_STATUSES = ['draft', 'active', 'archived'] as const;
export type RateCardStatus = (typeof RATE_CARD_STATUSES)[number];
export const ZONE_SCHEMES = ['standard', 'custom'] as const;
export type ZoneScheme = (typeof ZONE_SCHEMES)[number];
export const COD_FEE_RULES = ['higher', 'fixed', 'pct'] as const;
export type CodFeeRule = (typeof COD_FEE_RULES)[number];
export const RTO_RULES = ['same', 'half', 'fixed'] as const;
export type RtoRule = (typeof RTO_RULES)[number];
export const ZONE_RULE_KINDS = [
  'same_city',
  'same_state',
  'metro_metro',
  'special_region',
  'roi',
  'pincode_list',
] as const;
export type ZoneRuleKindValue = (typeof ZONE_RULE_KINDS)[number];

/** pg returns BIGINT and NUMERIC as strings; the app works in numbers (paise, percent). */
export const numberColumn = {
  to: (value: number | null | undefined) => value,
  from: (value: string | number | null) => (value === null ? null : Number(value)),
};

/**
 * A versioned courier rate card (Build Spec 1 §8.5, §9 `rate_cards`). `version` is the card's
 * number within its courier account (1, 2, 3 …); `row_version` is the optimistic lock for edits.
 * Percentages are stored as percent values (18 = 18 %). Dates are calendar days (IST).
 */
@Entity({ name: 'rate_cards' })
@Index('uq_rate_cards_account_version', ['organisationId', 'courierAccountId', 'version'], {
  unique: true,
})
export class RateCard {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'courier_account_id', type: 'uuid' }) courierAccountId!: string;
  @Column({ type: 'varchar', length: 100 }) name!: string;
  @Column({ type: 'integer' }) version!: number;
  @Column({ name: 'effective_from', type: 'date' }) effectiveFrom!: string;
  @Column({ name: 'effective_to', type: 'date', nullable: true }) effectiveTo!: string | null;
  @Column({ name: 'zone_scheme', type: 'varchar', length: 16 }) zoneScheme!: ZoneScheme;
  @Column({ name: 'volumetric_divisor', type: 'integer' }) volumetricDivisor!: number;
  @Column({
    name: 'fuel_surcharge_pct',
    type: 'numeric',
    precision: 6,
    scale: 3,
    transformer: numberColumn,
  })
  fuelSurchargePct!: number;
  @Column({ name: 'cod_fee_fixed_paise', type: 'bigint', transformer: numberColumn })
  codFeeFixedPaise!: number;
  @Column({
    name: 'cod_fee_pct',
    type: 'numeric',
    precision: 6,
    scale: 3,
    transformer: numberColumn,
  })
  codFeePct!: number;
  @Column({ name: 'cod_fee_rule', type: 'varchar', length: 8 }) codFeeRule!: CodFeeRule;
  @Column({ name: 'rto_rule', type: 'varchar', length: 8 }) rtoRule!: RtoRule;
  @Column({ name: 'rto_fixed_paise', type: 'bigint', transformer: numberColumn })
  rtoFixedPaise!: number;
  @Column({ name: 'reverse_pickup_paise', type: 'bigint', transformer: numberColumn })
  reversePickupPaise!: number;
  @Column({ name: 'min_chargeable_g', type: 'integer' }) minChargeableG!: number;
  @Column({ name: 'gst_pct', type: 'numeric', precision: 6, scale: 3, transformer: numberColumn })
  gstPct!: number;
  @Column({ type: 'varchar', length: 16 }) status!: RateCardStatus;
  @Column({ name: 'activated_at', type: 'timestamptz', nullable: true }) activatedAt!: Date | null;
  @Column({ name: 'row_version', type: 'integer', default: 1 }) rowVersion!: number;
  @Column({ name: 'created_by', type: 'varchar', length: 128, nullable: true })
  createdBy!: string | null;
  @Column({ name: 'updated_by', type: 'varchar', length: 128, nullable: true })
  updatedBy!: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
}

/** One weight slab of a rate card for a (mode, zone) (§9 `rate_card_slabs`). */
@Entity({ name: 'rate_card_slabs' })
@Index('ix_rate_card_slabs_card', ['rateCardId'])
export class RateCardSlab {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'rate_card_id', type: 'uuid' }) rateCardId!: string;
  @Column({ type: 'varchar', length: 16 }) mode!: string;
  @Column({ type: 'varchar', length: 32 }) zone!: string;
  @Column({ name: 'slab_from_g', type: 'integer' }) slabFromG!: number;
  @Column({ name: 'slab_to_g', type: 'integer' }) slabToG!: number;
  @Column({ name: 'charge_paise', type: 'bigint', transformer: numberColumn }) chargePaise!: number;
  @Column({ name: 'additional_per_g', type: 'integer', nullable: true })
  additionalPerG!: number | null;
  @Column({
    name: 'additional_charge_paise',
    type: 'bigint',
    nullable: true,
    transformer: numberColumn,
  })
  additionalChargePaise!: number | null;
  @Column({ name: 'tat_days', type: 'integer', nullable: true }) tatDays!: number | null;
}

/** Custom-scheme zone rule (§9 `zone_rules`), evaluated by priority (lowest first). */
@Entity({ name: 'zone_rules' })
@Index('ix_zone_rules_card', ['rateCardId'])
export class ZoneRuleRow {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'rate_card_id', type: 'uuid' }) rateCardId!: string;
  @Column({ type: 'varchar', length: 32 }) zone!: string;
  @Column({ name: 'rule_kind', type: 'varchar', length: 16 }) ruleKind!: ZoneRuleKindValue;
  @Column({ type: 'integer', default: 0 }) priority!: number;
  @Column({ type: 'jsonb', nullable: true }) params!: Record<string, unknown> | null;
}
