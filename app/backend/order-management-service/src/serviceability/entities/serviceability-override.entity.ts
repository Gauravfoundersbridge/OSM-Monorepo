import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

export const OVERRIDE_ACTIONS = ['block', 'prefer'] as const;
export type OverrideAction = (typeof OVERRIDE_ACTIONS)[number];

/**
 * Manual serviceability override (Build Spec 1 §8.6, §9 `serviceability_overrides`): block a
 * pincode for a courier after repeated RTO, or prefer a courier for a pincode. One override per
 * (pincode, account); an expired override is ignored.
 */
@Entity({ name: 'serviceability_overrides' })
@Index(
  'uq_serviceability_overrides_org_pincode_account',
  ['organisationId', 'pincode', 'courierAccountId'],
  {
    unique: true,
  },
)
export class ServiceabilityOverride {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ type: 'char', length: 6 }) pincode!: string;
  @Column({ name: 'courier_account_id', type: 'uuid' }) courierAccountId!: string;
  @Column({ type: 'varchar', length: 8 }) action!: OverrideAction;
  @Column({ type: 'varchar', length: 255 }) reason!: string;
  @Column({ name: 'created_by', type: 'varchar', length: 128, nullable: true })
  createdBy!: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @Column({ name: 'expires_at', type: 'timestamptz', nullable: true }) expiresAt!: Date | null;
}
