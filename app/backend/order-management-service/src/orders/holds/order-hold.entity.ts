import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * One hold placed on an order (Build Spec 1 §9 `order_holds`). Open while `released_at` is NULL;
 * at most one open hold per order (partial unique index). Closed on release or cancel.
 */
@Entity({ name: 'order_holds' })
@Index('ix_order_holds_order', ['orderId', 'placedAt'])
export class OrderHold {
  @PrimaryGeneratedColumn('uuid') id!: string;

  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'order_id', type: 'uuid' }) orderId!: string;

  /** Code from HOLD_REASONS (§8.8 Holds). */
  @Column({ name: 'reason_code', type: 'varchar', length: 64 }) reasonCode!: string;
  @Column({ type: 'text', nullable: true }) note!: string | null;

  /** User id once real login exists (B-14); NULL until then. */
  @Column({ name: 'placed_by', type: 'varchar', length: 128, nullable: true })
  placedBy!: string | null;
  @Column({ name: 'placed_at', type: 'timestamptz', default: () => 'now()' }) placedAt!: Date;

  @Column({ name: 'released_by', type: 'varchar', length: 128, nullable: true })
  releasedBy!: string | null;
  @Column({ name: 'released_at', type: 'timestamptz', nullable: true }) releasedAt!: Date | null;
}
