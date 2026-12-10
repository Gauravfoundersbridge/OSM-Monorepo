import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  VersionColumn,
} from 'typeorm';
import { TemplateKey } from './templates';

/** A company's own wording for one kind of message (defaults live in templates.ts). */
@Entity({ schema: 'books', name: 'message_templates' })
export class MessageTemplateRow {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'template_key', type: 'varchar', length: 24 }) templateKey!: TemplateKey;
  @Column({ type: 'varchar', length: 300 }) subject!: string;
  @Column({ type: 'text' }) body!: string;
  @Column({ name: 'updated_by', type: 'varchar', length: 128 }) updatedBy!: string;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
}

export type MessageChannel = 'email' | 'whatsapp';
export type MessageStatus = 'queued' | 'sent' | 'failed';

/** One email or WhatsApp message Books asked to send (the sending log). */
@Entity({ schema: 'books', name: 'outbound_messages' })
export class OutboundMessage {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ type: 'varchar', length: 10 }) channel!: MessageChannel;
  @Column({ name: 'to_addresses', type: 'jsonb' }) to!: string[];
  @Column({ name: 'cc_addresses', type: 'jsonb' }) cc!: string[];
  @Column({ type: 'varchar', length: 300 }) subject!: string;
  @Column({ type: 'text' }) body!: string;
  @Column({ name: 'document_kind', type: 'varchar', length: 24 }) documentKind!: TemplateKey;
  @Column({ name: 'document_id', type: 'uuid' }) documentId!: string;
  @Column({ name: 'document_no', type: 'varchar', length: 40, nullable: true })
  documentNo!: string | null;
  @Column({ name: 'customer_id', type: 'uuid', nullable: true }) customerId!: string | null;
  @Column({ name: 'attach_pdf', type: 'boolean' }) attachPdf!: boolean;
  @Column({ name: 'period_from', type: 'date', nullable: true }) periodFrom!: string | null;
  @Column({ name: 'period_to', type: 'date', nullable: true }) periodTo!: string | null;
  @Column({ name: 'reminder_rule_id', type: 'uuid', nullable: true }) reminderRuleId!:
    string | null;
  @Column({ type: 'varchar', length: 10 }) status!: MessageStatus;
  /** Who delivers it: `none` until the platform's email/WhatsApp delivery is connected. */
  @Column({ type: 'varchar', length: 32 }) provider!: string;
  @Column({ name: 'provider_ref', type: 'varchar', length: 200, nullable: true })
  providerRef!: string | null;
  @Column({ type: 'text', nullable: true }) error!: string | null;
  @Column({ name: 'sent_at', type: 'timestamptz', nullable: true }) sentAt!: Date | null;
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
}

/** Remind `daysOffset` days after the due date (negative: before it). */
@Entity({ schema: 'books', name: 'reminder_rules' })
export class ReminderRule {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ type: 'varchar', length: 80 }) name!: string;
  @Column({ name: 'days_offset', type: 'integer' }) daysOffset!: number;
  @Column({ name: 'is_active', type: 'boolean' }) isActive!: boolean;
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

export type ReminderOutcome = 'queued' | 'sent' | 'failed' | 'no_contact';

@Entity({ schema: 'books', name: 'reminder_log' })
export class ReminderLog {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'invoice_id', type: 'uuid' }) invoiceId!: string;
  @Column({ name: 'rule_id', type: 'uuid' }) ruleId!: string;
  @Column({ name: 'reminded_on', type: 'date' }) remindedOn!: string;
  @Column({ type: 'varchar', length: 12 }) outcome!: ReminderOutcome;
  @Column({ name: 'message_id', type: 'uuid', nullable: true }) messageId!: string | null;
  @Column({ type: 'text', nullable: true }) note!: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
}
