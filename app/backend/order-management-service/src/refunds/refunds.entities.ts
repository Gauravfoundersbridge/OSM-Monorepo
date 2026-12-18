import type { RefundReason, RefundSource, RefundStatus } from '@oms/oms-domain';
import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

const paise = {
  type: 'bigint' as const,
  transformer: {
    to: (value: number | null) => value,
    from: (value: string | null) => (value === null ? null : Number(value)),
  },
};

/** Bank account for a COD refund by bank transfer. Shown masked in the API. */
export interface RefundBankDetails {
  accountName: string;
  accountNumber: string;
  ifsc: string;
  upiId?: string | null;
}

/** A refund (Build Spec 1 §7.4, §9 `refunds`; design note 08). */
@Entity({ name: 'refunds' })
export class Refund {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'refund_no', type: 'varchar', length: 32 }) refundNo!: string;
  @Column({ name: 'order_id', type: 'uuid' }) orderId!: string;
  @Column({ name: 'return_id', type: 'uuid', nullable: true }) returnId!: string | null;
  @Column({ name: 'customer_id', type: 'uuid', nullable: true }) customerId!: string | null;
  @Column({ type: 'varchar', length: 16 }) source!: RefundSource;
  @Column({ name: 'amount_paise', ...paise }) amountPaise!: number;
  @Column({ type: 'varchar', length: 16 }) reason!: RefundReason;
  @Column({ type: 'text', nullable: true }) note!: string | null;
  @Column({ name: 'requested_by', type: 'varchar', length: 128, nullable: true })
  requestedBy!: string | null;
  @Column({ name: 'approvals_required', type: 'integer', default: 1 }) approvalsRequired!: number;
  @Column({ type: 'varchar', length: 20, default: 'pending_approval' }) status!: RefundStatus;
  @Column({ type: 'varchar', length: 32, nullable: true }) gateway!: string | null;
  @Column({ name: 'gateway_refund_id', type: 'varchar', length: 128, nullable: true })
  gatewayRefundId!: string | null;
  @Column({ name: 'bank_details', type: 'jsonb', nullable: true })
  bankDetails!: RefundBankDetails | null;
  @Column({ type: 'varchar', length: 64, nullable: true }) utr!: string | null;
  @Column({ name: 'executed_at', type: 'timestamptz', nullable: true }) executedAt!: Date | null;
  @Column({ name: 'completed_at', type: 'timestamptz', nullable: true }) completedAt!: Date | null;
  @Column({ name: 'failure_reason', type: 'text', nullable: true }) failureReason!: string | null;
  @Column({ type: 'integer', default: 0 }) attempts!: number;
  @Column({ name: 'books_credit_note_id', type: 'varchar', length: 64, nullable: true })
  booksCreditNoteId!: string | null;
  @Column({ name: 'recon_settlement_ref', type: 'varchar', length: 128, nullable: true })
  reconSettlementRef!: string | null;
  @Column({ type: 'integer', default: 1 }) version!: number;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
}

@Entity({ name: 'refund_approvals' })
export class RefundApproval {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'refund_id', type: 'uuid' }) refundId!: string;
  @Column({ type: 'varchar', length: 10 }) decision!: 'approved' | 'rejected';
  @Column({ type: 'varchar', length: 128 }) by!: string;
  @Column({ type: 'text', nullable: true }) note!: string | null;
  @Column({ type: 'timestamptz', default: () => 'now()' }) at!: Date;
}

export type RefundEventKind =
  'requested' | 'approval' | 'rejected' | 'executed' | 'completed' | 'failed' | 'retry' | 'note';

@Entity({ name: 'refund_events' })
export class RefundEvent {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'refund_id', type: 'uuid' }) refundId!: string;
  @Column({ type: 'varchar', length: 16 }) kind!: RefundEventKind;
  @Column({ type: 'text' }) summary!: string;
  @Column({ type: 'jsonb', default: () => "'{}'" }) data!: Record<string, unknown>;
  @Column({ type: 'timestamptz', default: () => 'now()' }) at!: Date;
  @Column({ type: 'varchar', length: 128, nullable: true }) by!: string | null;
}

export const REFUND_ENTITIES = [Refund, RefundApproval, RefundEvent];
