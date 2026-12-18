import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

/** Pre-fetched AWB (design note 09): Ecom Express AWB pools per mode, Delhivery waybill pre-fetch. */
@Entity({ name: 'courier_awb_pool' })
export class CourierAwbPool {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'courier_account_id', type: 'uuid' }) courierAccountId!: string;
  @Column({ type: 'varchar', length: 16, default: 'default' }) pool!: string;
  @Column({ type: 'varchar', length: 64 }) awb!: string;
  @Column({ type: 'varchar', length: 8, default: 'free' }) status!: 'free' | 'used' | 'void';
  @Column({ name: 'fetched_at', type: 'timestamptz', default: () => 'now()' }) fetchedAt!: Date;
  @Column({ name: 'used_at', type: 'timestamptz', nullable: true }) usedAt!: Date | null;
  @Column({ name: 'shipment_id', type: 'uuid', nullable: true }) shipmentId!: string | null;
}
