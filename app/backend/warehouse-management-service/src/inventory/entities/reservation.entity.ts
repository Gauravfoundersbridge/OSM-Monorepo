import { Column, Entity } from 'typeorm';
import { qtyTransformer, StandardEntity } from '../../common/entity-columns';

export type ReservationOwnerKind = 'order_line' | 'transfer_line' | 'kitting';
export type ReservationStatus = 'active' | 'picked' | 'released' | 'expired' | 'consumed';

@Entity({ schema: 'wms', name: 'reservations' })
export class Reservation extends StandardEntity {
  @Column({ name: 'location_id', type: 'uuid' }) locationId!: string;
  @Column({ name: 'sku_id', type: 'uuid' }) skuId!: string;
  @Column({ name: 'batch_id', type: 'uuid', nullable: true }) batchId!: string | null;
  @Column({ name: 'bin_id', type: 'uuid', nullable: true }) binId!: string | null;
  @Column({ type: 'numeric', transformer: qtyTransformer }) qty!: number;
  @Column({ name: 'picked_qty', type: 'numeric', transformer: qtyTransformer, default: 0 })
  pickedQty!: number;
  @Column({ name: 'owner_kind', type: 'text' }) ownerKind!: ReservationOwnerKind;
  @Column({ name: 'owner_id', type: 'text' }) ownerId!: string;
  @Column({ type: 'text', default: 'active' }) status!: ReservationStatus;
  @Column({ name: 'expires_at', type: 'timestamptz', nullable: true }) expiresAt!: Date | null;
  @Column({ name: 'released_at', type: 'timestamptz', nullable: true }) releasedAt!: Date | null;
  @Column({ name: 'release_reason', type: 'text', nullable: true }) releaseReason!: string | null;
}
