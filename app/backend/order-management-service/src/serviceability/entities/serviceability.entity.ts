import { Column, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export const SHIPPING_MODES = ['surface', 'air', 'express'] as const;
export type ShippingMode = (typeof SHIPPING_MODES)[number];

export const SERVICEABILITY_SOURCES = ['api', 'file', 'manual', 'seed'] as const;
export type ServiceabilitySource = (typeof SERVICEABILITY_SOURCES)[number];

/**
 * Pincode coverage of one courier account for one mode (Build Spec 1 §8.6, §9 `serviceability`).
 * No row for (account, pincode) means the account does not serve that pincode.
 */
@Entity({ name: 'serviceability' })
@Index(
  'uq_serviceability_org_account_pincode_mode',
  ['organisationId', 'courierAccountId', 'pincode', 'mode'],
  {
    unique: true,
  },
)
export class Serviceability {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'courier_account_id', type: 'uuid' }) courierAccountId!: string;
  @Column({ type: 'char', length: 6 }) pincode!: string;
  @Column({ type: 'varchar', length: 16 }) mode!: ShippingMode;
  @Column({ type: 'boolean', default: false }) cod!: boolean;
  @Column({ type: 'boolean', default: true }) prepaid!: boolean;
  @Column({ type: 'boolean', default: false }) reverse!: boolean;
  @Column({ name: 'tat_days', type: 'integer', nullable: true }) tatDays!: number | null;
  @Column({ type: 'varchar', length: 16, default: 'manual' }) source!: ServiceabilitySource;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
}
