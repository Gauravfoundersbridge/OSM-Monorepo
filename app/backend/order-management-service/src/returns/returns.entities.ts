import type { ReturnReason, ReturnStatus } from '@oms/oms-domain';
import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import type { PolicyResult } from '@oms/oms-domain';

const paise = {
  type: 'bigint' as const,
  default: 0,
  transformer: {
    to: (value: number | null) => value,
    from: (value: string | null) => (value === null ? null : Number(value)),
  },
};

export type ReturnSource = 'customer' | 'marketplace' | 'desk';
export type QcGrade = 'restock' | 'refurbish' | 'scrap';
export type ReturnClaimStatus = 'draft' | 'raised' | 'settled' | 'rejected';

/** Pickup address for a reverse shipment; defaults to the order's shipping address. */
export interface ReturnPickupAddress {
  name: string;
  phone: string;
  line1: string;
  line2?: string | null;
  city: string;
  state: string;
  pincode: string;
}

/** A return request and its lifecycle (Build Spec 1 §7.2, §9 `returns`; design note 08). */
@Entity({ name: 'returns' })
export class ReturnRecord {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'return_no', type: 'varchar', length: 32 }) returnNo!: string;
  @Column({ name: 'order_id', type: 'uuid' }) orderId!: string;
  @Column({ type: 'varchar', length: 32 }) channel!: string;
  @Column({ name: 'channel_return_id', type: 'varchar', length: 128, nullable: true })
  channelReturnId!: string | null;
  @Column({ type: 'varchar', length: 12 }) source!: ReturnSource;
  @Column({ type: 'varchar', length: 20, default: 'requested' }) status!: ReturnStatus;
  @Column({ name: 'reason_code', type: 'varchar', length: 24 }) reasonCode!: ReturnReason;
  @Column({ name: 'customer_comment', type: 'text', nullable: true })
  customerComment!: string | null;
  @Column({ type: 'uuid', array: true, default: () => "'{}'" }) photos!: string[];
  @Column({ name: 'policy_result', type: 'jsonb', default: () => "'{}'" })
  policyResult!: PolicyResult | Record<string, never>;
  @Column({ name: 'policy_overridden', type: 'boolean', default: false })
  policyOverridden!: boolean;
  @Column({ name: 'refund_proposal_paise', ...paise }) refundProposalPaise!: number;
  @Column({ name: 'refund_method', type: 'varchar', length: 16, nullable: true })
  refundMethod!: string | null;
  @Column({ name: 'approved_by', type: 'varchar', length: 128, nullable: true })
  approvedBy!: string | null;
  @Column({ name: 'approved_at', type: 'timestamptz', nullable: true }) approvedAt!: Date | null;
  @Column({ name: 'rejected_reason', type: 'text', nullable: true })
  rejectedReason!: string | null;
  @Column({ name: 'reverse_shipment_id', type: 'uuid', nullable: true })
  reverseShipmentId!: string | null;
  @Column({ name: 'reverse_awb', type: 'varchar', length: 64, nullable: true })
  reverseAwb!: string | null;
  @Column({ name: 'reverse_courier', type: 'varchar', length: 64, nullable: true })
  reverseCourier!: string | null;
  @Column({ name: 'pickup_address', type: 'jsonb', nullable: true })
  pickupAddress!: ReturnPickupAddress | null;
  @Column({ name: 'return_location_id', type: 'uuid', nullable: true })
  returnLocationId!: string | null;
  @Column({ name: 'received_location_id', type: 'uuid', nullable: true })
  receivedLocationId!: string | null;
  @Column({ name: 'received_at', type: 'timestamptz', nullable: true }) receivedAt!: Date | null;
  @Column({ name: 'qc_result', type: 'varchar', length: 10, nullable: true })
  qcResult!: 'passed' | 'failed' | null;
  @Column({ name: 'qc_notes', type: 'text', nullable: true }) qcNotes!: string | null;
  @Column({ name: 'refund_id', type: 'uuid', nullable: true }) refundId!: string | null;
  @Column({ name: 'claim_status', type: 'varchar', length: 10, nullable: true })
  claimStatus!: ReturnClaimStatus | null;
  @Column({ name: 'claim_note', type: 'text', nullable: true }) claimNote!: string | null;
  @Column({ name: 'books_credit_note_id', type: 'varchar', length: 64, nullable: true })
  booksCreditNoteId!: string | null;
  @Column({ name: 'closed_at', type: 'timestamptz', nullable: true }) closedAt!: Date | null;
  @Column({ type: 'integer', default: 1 }) version!: number;
  @Column({ name: 'created_by', type: 'varchar', length: 128, nullable: true })
  createdBy!: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
}

@Entity({ name: 'return_items' })
export class ReturnItem {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'return_id', type: 'uuid' }) returnId!: string;
  @Column({ name: 'order_line_id', type: 'uuid' }) orderLineId!: string;
  @Column({ type: 'varchar', length: 64 }) sku!: string;
  @Column({ type: 'integer' }) qty!: number;
  @Column({ name: 'reason_code', type: 'varchar', length: 24 }) reasonCode!: ReturnReason;
  @Column({ name: 'unit_refund_paise', ...paise }) unitRefundPaise!: number;
  @Column({ name: 'qc_grade', type: 'varchar', length: 10, nullable: true })
  qcGrade!: QcGrade | null;
  @Column({ type: 'varchar', length: 10, nullable: true }) disposition!: string | null;
  @Column({ name: 'qc_notes', type: 'text', nullable: true }) qcNotes!: string | null;
  @Column({ name: 'qc_photos', type: 'uuid', array: true, default: () => "'{}'" })
  qcPhotos!: string[];
}

export type ReturnEventKind =
  | 'requested'
  | 'policy'
  | 'approved'
  | 'rejected'
  | 'pickup'
  | 'tracking'
  | 'received'
  | 'graded'
  | 'refund'
  | 'claim'
  | 'note'
  | 'status'
  | 'closed';

@Entity({ name: 'return_events' })
export class ReturnEvent {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'return_id', type: 'uuid' }) returnId!: string;
  @Column({ type: 'varchar', length: 16 }) kind!: ReturnEventKind;
  @Column({ type: 'text' }) summary!: string;
  @Column({ type: 'jsonb', default: () => "'{}'" }) data!: Record<string, unknown>;
  @Column({ type: 'timestamptz', default: () => 'now()' }) at!: Date;
  @Column({ type: 'varchar', length: 128, nullable: true }) by!: string | null;
}

export const RETURN_ENTITIES = [ReturnRecord, ReturnItem, ReturnEvent];
