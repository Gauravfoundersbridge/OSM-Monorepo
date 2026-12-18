import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

export type RtoDisposition = 'restock' | 'scrap' | 'missing';
export type RtoClaimStatus = 'draft' | 'raised' | 'settled' | 'rejected';

/** One RTO case per shipment (Build Spec 1 §7.3; design note 08). */
@Entity({ name: 'rto_cases' })
export class RtoCase {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'shipment_id', type: 'uuid' }) shipmentId!: string;
  @Column({ name: 'order_id', type: 'uuid' }) orderId!: string;
  @Column({ type: 'varchar', length: 64, nullable: true }) awb!: string | null;
  @Column({ name: 'courier_account_id', type: 'uuid' }) courierAccountId!: string;
  @Column({ type: 'varchar', length: 40, default: 'other' }) reason!: string;
  @Column({ name: 'initiated_at', type: 'timestamptz' }) initiatedAt!: Date;
  @Column({ name: 'expected_arrival_date', type: 'date' }) expectedArrivalDate!: string;
  @Column({ name: 'delivered_at', type: 'timestamptz', nullable: true }) deliveredAt!: Date | null;
  @Column({ name: 'received_at', type: 'timestamptz', nullable: true }) receivedAt!: Date | null;
  @Column({ name: 'received_location_id', type: 'uuid', nullable: true })
  receivedLocationId!: string | null;
  @Column({ type: 'varchar', length: 10, nullable: true }) disposition!: RtoDisposition | null;
  @Column({ name: 'disposition_notes', type: 'text', nullable: true })
  dispositionNotes!: string | null;
  @Column({ name: 'claim_status', type: 'varchar', length: 10, nullable: true })
  claimStatus!: RtoClaimStatus | null;
  @Column({ name: 'claim_raised_at', type: 'timestamptz', nullable: true })
  claimRaisedAt!: Date | null;
  @Column({
    name: 'expected_rto_paise',
    type: 'bigint',
    default: 0,
    transformer: {
      to: (value: number | null) => value,
      from: (value: string | null) => (value === null ? null : Number(value)),
    },
  })
  expectedRtoPaise!: number;
  @Column({ type: 'integer', default: 1 }) version!: number;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
}
