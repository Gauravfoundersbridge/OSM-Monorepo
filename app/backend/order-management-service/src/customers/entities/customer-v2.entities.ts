import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';
import { bigintToNumber } from '../../orders/entities/order.enums';

/** Store-credit ledger (design note 08). The balance is kept on `customers.credit_balance_paise`. */
@Entity({ name: 'customer_credit_entries' })
export class CustomerCreditEntry {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'customer_id', type: 'uuid' }) customerId!: string;
  /** + credit, − debit. */
  @Column({ name: 'amount_paise', type: 'bigint', transformer: bigintToNumber })
  amountPaise!: number;
  @Column({ type: 'varchar', length: 12 }) kind!: 'refund' | 'adjustment' | 'used';
  @Column({ name: 'refund_id', type: 'uuid', nullable: true }) refundId!: string | null;
  @Column({ name: 'order_id', type: 'uuid', nullable: true }) orderId!: string | null;
  @Column({ type: 'text', nullable: true }) note!: string | null;
  @Column({ type: 'timestamptz', default: () => 'now()' }) at!: Date;
  @Column({ type: 'varchar', length: 128, nullable: true }) by!: string | null;
}

/** Maker-checker merge of duplicate customers (§7.5). */
@Entity({ name: 'customer_merge_requests' })
export class CustomerMergeRequest {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'survivor_id', type: 'uuid' }) survivorId!: string;
  @Column({ name: 'merged_id', type: 'uuid' }) mergedId!: string;
  @Column({ type: 'text', nullable: true }) reason!: string | null;
  @Column({ type: 'varchar', length: 10, default: 'pending' })
  status!: 'pending' | 'approved' | 'rejected';
  @Column({ name: 'requested_by', type: 'varchar', length: 128 }) requestedBy!: string;
  @Column({ name: 'decided_by', type: 'varchar', length: 128, nullable: true })
  decidedBy!: string | null;
  @Column({ name: 'decided_at', type: 'timestamptz', nullable: true }) decidedAt!: Date | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
}

export type CustomerEventKind =
  'reveal' | 'block' | 'unblock' | 'note' | 'tags' | 'consent' | 'profile' | 'merge' | 'credit';

/** Customer audit trail; `reveal` rows are the PII-access audit (§14). */
@Entity({ name: 'customer_events' })
export class CustomerEvent {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'customer_id', type: 'uuid' }) customerId!: string;
  @Column({ type: 'varchar', length: 16 }) kind!: CustomerEventKind;
  @Column({ type: 'text' }) summary!: string;
  @Column({ type: 'jsonb', default: () => "'{}'" }) data!: Record<string, unknown>;
  @Column({ type: 'timestamptz', default: () => 'now()' }) at!: Date;
  @Column({ type: 'varchar', length: 128, nullable: true }) by!: string | null;
}

export const CUSTOMER_V2_ENTITIES = [CustomerCreditEntry, CustomerMergeRequest, CustomerEvent];
