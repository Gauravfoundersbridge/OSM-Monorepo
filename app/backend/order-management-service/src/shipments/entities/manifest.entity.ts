import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryColumn,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

export const MANIFEST_STATUSES = ['open', 'closed', 'picked_up', 'partial'] as const;
export type ManifestStatus = (typeof MANIFEST_STATUSES)[number];

/** One open manifest per location, courier account and pickup date (Build Spec 1 §6.4). */
@Entity({ name: 'manifests' })
export class Manifest {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'manifest_no', type: 'varchar', length: 32 }) manifestNo!: string;
  @Column({ name: 'location_id', type: 'uuid' }) locationId!: string;
  @Column({ name: 'courier_account_id', type: 'uuid' }) courierAccountId!: string;
  @Column({ name: 'pickup_date', type: 'date' }) pickupDate!: string;
  @Column({ type: 'varchar', length: 16 }) status!: ManifestStatus;
  @Column({ name: 'shipment_count', type: 'integer', default: 0 }) shipmentCount!: number;
  @Column({ name: 'document_file_id', type: 'uuid', nullable: true })
  documentFileId!: string | null;
  @Column({ name: 'courier_manifest_id', type: 'varchar', length: 64, nullable: true })
  courierManifestId!: string | null;
  @Column({ name: 'pickup_id', type: 'uuid', nullable: true }) pickupId!: string | null;
  @Column({ name: 'closed_by', type: 'varchar', length: 128, nullable: true })
  closedBy!: string | null;
  @Column({ name: 'closed_at', type: 'timestamptz', nullable: true }) closedAt!: Date | null;
  @Column({ name: 'picked_up_at', type: 'timestamptz', nullable: true })
  pickedUpAt!: Date | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
}

@Entity({ name: 'manifest_items' })
export class ManifestItem {
  @PrimaryColumn({ name: 'manifest_id', type: 'uuid' }) manifestId!: string;
  @PrimaryColumn({ name: 'shipment_id', type: 'uuid' }) shipmentId!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'scanned_at', type: 'timestamptz', nullable: true }) scannedAt!: Date | null;
  @CreateDateColumn({ name: 'added_at', type: 'timestamptz' }) addedAt!: Date;
}

export const PICKUP_STATUSES = [
  'requested',
  'scheduled',
  'completed',
  'partial',
  'missed',
  'failed',
  'cancelled',
] as const;
export type PickupStatus = (typeof PICKUP_STATUSES)[number];

/** Pickup per location per courier per day (§6.4 `/oms/shipments/pickups`). */
@Entity({ name: 'pickups' })
export class Pickup {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'location_id', type: 'uuid' }) locationId!: string;
  @Column({ name: 'courier_account_id', type: 'uuid' }) courierAccountId!: string;
  @Column({ name: 'pickup_date', type: 'date' }) pickupDate!: string;
  @Column({ type: 'varchar', length: 32, nullable: true }) slot!: string | null;
  @Column({ name: 'expected_count', type: 'integer', default: 0 }) expectedCount!: number;
  @Column({ name: 'picked_count', type: 'integer', default: 0 }) pickedCount!: number;
  @Column({ name: 'courier_pickup_id', type: 'varchar', length: 64, nullable: true })
  courierPickupId!: string | null;
  @Column({ type: 'varchar', length: 16 }) status!: PickupStatus;
  @Column({ name: 'failure_reason', type: 'varchar', length: 255, nullable: true })
  failureReason!: string | null;
  @Column({ name: 'requested_at', type: 'timestamptz' }) requestedAt!: Date;
  @Column({ name: 'requested_by', type: 'varchar', length: 128, nullable: true })
  requestedBy!: string | null;
  @Column({ name: 'completed_at', type: 'timestamptz', nullable: true })
  completedAt!: Date | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
}
