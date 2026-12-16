import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { LINE_STATUSES, LineStatus, ORDER_STATUSES, OrderStatus } from './order.enums';

/** Who or what caused a status change (§9 `source`). `migration` marks backfilled rows. */
export const CHANGE_SOURCES = ['user', 'api', 'import', 'channel', 'system', 'migration'] as const;
export type ChangeSource = (typeof CHANGE_SOURCES)[number];

/** One order status change (Build Spec 1 §9 `order_status_history`). Append-only. */
@Entity({ name: 'order_status_history' })
@Index('ix_order_status_history_order', ['orderId', 'changedAt'])
export class OrderStatusHistory {
  @PrimaryGeneratedColumn('uuid') id!: string;

  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'order_id', type: 'uuid' }) orderId!: string;

  /** NULL on the row that records the order's creation. */
  @Column({
    name: 'from_status',
    type: 'enum',
    enum: ORDER_STATUSES as unknown as string[],
    enumName: 'order_status',
    nullable: true,
  })
  fromStatus!: OrderStatus | null;

  @Column({
    name: 'to_status',
    type: 'enum',
    enum: ORDER_STATUSES as unknown as string[],
    enumName: 'order_status',
  })
  toStatus!: OrderStatus;

  /** Status-machine action (`cancel`, `confirm`, …) or `create`. */
  @Column({ type: 'varchar', length: 32 }) action!: string;
  @Column({ name: 'reason_code', type: 'varchar', length: 64, nullable: true })
  reasonCode!: string | null;
  @Column({ type: 'text', nullable: true }) note!: string | null;
  @Column({ type: 'varchar', length: 16 }) source!: ChangeSource;
  /** User id once real login exists (B-14); NULL for system changes and until then. */
  @Column({ name: 'changed_by', type: 'varchar', length: 128, nullable: true })
  changedBy!: string | null;
  @Column({ name: 'request_id', type: 'varchar', length: 128, nullable: true })
  requestId!: string | null;
  @Column({ name: 'changed_at', type: 'timestamptz', default: () => 'now()' }) changedAt!: Date;
}

/** One order line status change (Build Spec 1 §9 `order_line_status_history`). Append-only. */
@Entity({ name: 'order_line_status_history' })
@Index('ix_order_line_status_history_order', ['orderId', 'changedAt'])
export class OrderLineStatusHistory {
  @PrimaryGeneratedColumn('uuid') id!: string;

  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'order_id', type: 'uuid' }) orderId!: string;
  @Column({ name: 'order_line_id', type: 'uuid' }) orderLineId!: string;

  @Column({
    name: 'from_status',
    type: 'enum',
    enum: LINE_STATUSES as unknown as string[],
    enumName: 'line_status',
    nullable: true,
  })
  fromStatus!: LineStatus | null;

  @Column({
    name: 'to_status',
    type: 'enum',
    enum: LINE_STATUSES as unknown as string[],
    enumName: 'line_status',
  })
  toStatus!: LineStatus;

  @Column({ type: 'varchar', length: 32 }) action!: string;
  @Column({ name: 'reason_code', type: 'varchar', length: 64, nullable: true })
  reasonCode!: string | null;
  @Column({ type: 'varchar', length: 16 }) source!: ChangeSource;
  @Column({ name: 'changed_by', type: 'varchar', length: 128, nullable: true })
  changedBy!: string | null;
  @Column({ name: 'request_id', type: 'varchar', length: 128, nullable: true })
  requestId!: string | null;
  @Column({ name: 'changed_at', type: 'timestamptz', default: () => 'now()' }) changedAt!: Date;
}
