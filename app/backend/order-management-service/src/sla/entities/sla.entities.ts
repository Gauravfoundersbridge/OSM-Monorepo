import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';
import type { SlaKind } from '@oms/oms-domain';

/**
 * SLA hours per kind (Build Spec 1 §9 `sla_definitions`). Most specific wins:
 * channel + location > channel > location > any (then the §8.8 settings default).
 */
@Entity({ name: 'sla_definitions' })
export class SlaDefinition {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ type: 'varchar', length: 32, nullable: true }) channel!: string | null;
  @Column({ name: 'location_id', type: 'uuid', nullable: true }) locationId!: string | null;
  @Column({ type: 'varchar', length: 16 }) kind!: SlaKind;
  @Column({ type: 'integer' }) hours!: number;
  @Column({ name: 'business_hours_only', type: 'boolean', default: true })
  businessHoursOnly!: boolean;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @Column({ name: 'updated_by', type: 'varchar', length: 128, nullable: true })
  updatedBy!: string | null;
}

/** Pickup cut-off per location, per courier account (null = any courier). Days 1 = Mon … 7 = Sun. */
@Entity({ name: 'location_cutoffs' })
export class LocationCutoff {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'location_id', type: 'uuid' }) locationId!: string;
  @Column({ name: 'courier_account_id', type: 'uuid', nullable: true })
  courierAccountId!: string | null;
  @Column({ name: 'cutoff_time', type: 'varchar', length: 5 }) cutoffTime!: string;
  @Column({ type: 'smallint', array: true }) days!: number[];
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
}

/** One SLA breach (Build Spec 1 §10): opened by the job, resolved by the desk with a reason. */
@Entity({ name: 'sla_breaches' })
export class SlaBreach {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'order_id', type: 'uuid' }) orderId!: string;
  @Column({ name: 'shipment_id', type: 'uuid', nullable: true }) shipmentId!: string | null;
  @Column({ type: 'varchar', length: 16 }) kind!: SlaKind;
  @Column({ name: 'due_at', type: 'timestamptz' }) dueAt!: Date;
  @Column({ name: 'breached_at', type: 'timestamptz' }) breachedAt!: Date;
  @Column({ name: 'resolved_at', type: 'timestamptz', nullable: true }) resolvedAt!: Date | null;
  @Column({ name: 'reason_code', type: 'varchar', length: 64, nullable: true })
  reasonCode!: string | null;
  @Column({ type: 'text', nullable: true }) note!: string | null;
  @Column({ name: 'resolved_by', type: 'varchar', length: 128, nullable: true })
  resolvedBy!: string | null;
}
