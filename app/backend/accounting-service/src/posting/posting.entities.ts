import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryColumn,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Conditions, PostingTemplate } from './template';

/** Versioned event-to-ledger mapping (Spec 3 §4). A change is a new version, never an edit. */
@Entity({ schema: 'books', name: 'posting_rules' })
export class PostingRule {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'event_type', type: 'varchar', length: 96 }) eventType!: string;
  @Column({ type: 'varchar', length: 120 }) name!: string;
  @Column({ type: 'integer' }) priority!: number;
  @Column({ type: 'jsonb' }) conditions!: Conditions;
  @Column({ type: 'jsonb' }) template!: PostingTemplate;
  @Column({ type: 'integer' }) version!: number;
  @Column({ name: 'effective_from', type: 'date' }) effectiveFrom!: string;
  @Column({ name: 'effective_to', type: 'date', nullable: true }) effectiveTo!: string | null;
  @Column({ name: 'is_active', type: 'boolean' }) isActive!: boolean;
  /** Spec 3 §9 default it was installed from (B7); kept on later versions. */
  @Column({ name: 'default_key', type: 'varchar', length: 64, nullable: true })
  defaultKey!: string | null;
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
}

export enum InboxStatus {
  Received = 'received',
  Posted = 'posted',
  Exception = 'exception',
  Ignored = 'ignored',
  /** A rule matched that posts nothing (memo recovery, delivery under dispatch recognition). */
  Skipped = 'skipped',
}

/** Every event Books receives, kept for idempotency, audit and replay. */
@Entity({ schema: 'books', name: 'event_inbox' })
export class InboxEvent {
  @PrimaryColumn({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @PrimaryColumn({ name: 'event_id', type: 'uuid' }) eventId!: string;
  @Column({ name: 'event_type', type: 'varchar', length: 96 }) eventType!: string;
  @Column({ name: 'entity_id', type: 'uuid', nullable: true }) entityId!: string | null;
  @Column({ name: 'occurred_at', type: 'timestamptz' }) occurredAt!: Date;
  @Column({ type: 'jsonb' }) payload!: Record<string, unknown>;
  @Column({ type: 'enum', enum: InboxStatus, enumName: 'inbox_status' }) status!: InboxStatus;
  @Column({ name: 'journal_id', type: 'uuid', nullable: true }) journalId!: string | null;
  @CreateDateColumn({ name: 'received_at', type: 'timestamptz' }) receivedAt!: Date;
  @Column({ name: 'processed_at', type: 'timestamptz', nullable: true }) processedAt!: Date | null;
}

export enum ExceptionReason {
  NoRule = 'no_rule',
  Unbalanced = 'unbalanced',
  LockedPeriod = 'locked_period',
  NoPeriod = 'no_period',
  MissingAccount = 'missing_account',
  UnknownFeeCode = 'unknown_fee_code',
  InvalidPayload = 'invalid_payload',
  NegativeAmount = 'negative_amount',
}

export enum ExceptionStatus {
  Open = 'open',
  Resolved = 'resolved',
  Ignored = 'ignored',
}

/** An event the engine could not post. Nothing goes to a suspense account (Spec 3 §4). */
@Entity({ schema: 'books', name: 'posting_exceptions' })
export class PostingException {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid', nullable: true }) entityId!: string | null;
  @Column({ name: 'event_id', type: 'uuid' }) eventId!: string;
  @Column({ name: 'event_type', type: 'varchar', length: 96 }) eventType!: string;
  @Column({ type: 'enum', enum: ExceptionReason, enumName: 'exception_reason' })
  reason!: ExceptionReason;
  @Column({ type: 'text' }) detail!: string;
  @Column({ name: 'attempted_rule_id', type: 'uuid', nullable: true })
  attemptedRuleId!: string | null;
  @Column({ name: 'attempted_rule_version', type: 'integer', nullable: true })
  attemptedRuleVersion!: number | null;
  @Column({ type: 'enum', enum: ExceptionStatus, enumName: 'exception_status' })
  status!: ExceptionStatus;
  @Column({ type: 'integer' }) attempts!: number;
  @Column({ name: 'journal_id', type: 'uuid', nullable: true }) journalId!: string | null;
  @Column({ name: 'resolved_by', type: 'varchar', length: 128, nullable: true })
  resolvedBy!: string | null;
  @Column({ name: 'resolved_at', type: 'timestamptz', nullable: true }) resolvedAt!: Date | null;
  @Column({ type: 'text', nullable: true }) resolution!: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
}
