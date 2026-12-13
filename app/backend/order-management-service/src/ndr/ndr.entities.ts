import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

export const NDR_STATUSES = [
  'open',
  'awaiting_customer',
  'customer_responded',
  'action_sent',
  'reattempt_scheduled',
  'converted_to_rto',
  'delivered_after_ndr',
  'closed',
] as const;
export type NdrStatus = (typeof NDR_STATUSES)[number];
export const FINAL_NDR_STATUSES: readonly NdrStatus[] = [
  'converted_to_rto',
  'delivered_after_ndr',
  'closed',
];

export type NdrContactStatus =
  'none' | 'message_sent' | 'delivered' | 'read' | 'replied' | 'no_reply' | 'call_logged';
export type NdrCustomerResponse = 'deliver_on_date' | 'new_address' | 'cancel';
export type NdrAction = 'reattempt' | 'update_address' | 'rto';
export type NdrActionChannel = 'api' | 'email' | 'log';
export type NdrCourierAck = 'pending' | 'accepted' | 'rejected';

const bigintToNumber = {
  to: (value: number | null) => value,
  from: (value: string | null) => (value === null ? null : Number(value)),
};

/** One NDR case per shipment while unresolved (Build Spec 1 §7.1, §9 `ndr_cases`). */
@Entity({ name: 'ndr_cases' })
export class NdrCase {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'shipment_id', type: 'uuid' }) shipmentId!: string;
  @Column({ name: 'order_id', type: 'uuid' }) orderId!: string;
  @Column({ type: 'varchar', length: 64, nullable: true }) awb!: string | null;
  @Column({ name: 'courier_account_id', type: 'uuid' }) courierAccountId!: string;
  @Column({ name: 'location_id', type: 'uuid', nullable: true }) locationId!: string | null;
  @Column({ name: 'destination_pincode', type: 'char', length: 6, nullable: true })
  destinationPincode!: string | null;
  @Column({ name: 'attempt_no', type: 'integer', default: 1 }) attemptNo!: number;
  @Column({ name: 'courier_reason_raw', type: 'text', nullable: true })
  courierReasonRaw!: string | null;
  @Column({ name: 'reason_code', type: 'varchar', length: 40, default: 'other' })
  reasonCode!: string;
  @Column({ name: 'raised_at', type: 'timestamptz' }) raisedAt!: Date;
  @Column({ name: 'last_attempt_at', type: 'timestamptz' }) lastAttemptAt!: Date;
  @Column({ name: 'deadline_at', type: 'timestamptz', nullable: true }) deadlineAt!: Date | null;
  @Column({ type: 'varchar', length: 24, default: 'open' }) status!: NdrStatus;
  @Column({ name: 'contact_status', type: 'varchar', length: 16, default: 'none' })
  contactStatus!: NdrContactStatus;
  @Column({ name: 'customer_response', type: 'varchar', length: 16, nullable: true })
  customerResponse!: NdrCustomerResponse | null;
  @Column({ name: 'customer_response_at', type: 'timestamptz', nullable: true })
  customerResponseAt!: Date | null;
  @Column({ name: 'response_payload', type: 'jsonb', nullable: true })
  responsePayload!: Record<string, unknown> | null;
  @Column({ type: 'varchar', length: 16, nullable: true }) action!: NdrAction | null;
  @Column({ name: 'action_payload', type: 'jsonb', nullable: true })
  actionPayload!: Record<string, unknown> | null;
  @Column({ name: 'action_sent_at', type: 'timestamptz', nullable: true })
  actionSentAt!: Date | null;
  @Column({ name: 'action_channel', type: 'varchar', length: 8, nullable: true })
  actionChannel!: NdrActionChannel | null;
  @Column({ name: 'courier_ack', type: 'varchar', length: 10, nullable: true })
  courierAck!: NdrCourierAck | null;
  @Column({ name: 'courier_ack_at', type: 'timestamptz', nullable: true })
  courierAckAt!: Date | null;
  @Column({ name: 'courier_reference', type: 'varchar', length: 128, nullable: true })
  courierReference!: string | null;
  @Column({ name: 'assigned_to', type: 'varchar', length: 128, nullable: true })
  assignedTo!: string | null;
  @Column({ type: 'varchar', length: 16, nullable: true }) outcome!: string | null;
  @Column({ name: 'closed_at', type: 'timestamptz', nullable: true }) closedAt!: Date | null;
  @Column({ name: 'fake_attempt', type: 'boolean', default: false }) fakeAttempt!: boolean;
  @Column({ name: 'fake_attempt_note', type: 'text', nullable: true })
  fakeAttemptNote!: string | null;
  @Column({ type: 'boolean', default: false }) priority!: boolean;
  @Column({ name: 'cod_amount_paise', type: 'bigint', default: 0, transformer: bigintToNumber })
  codAmountPaise!: number;
  @Column({ name: 'order_value_paise', type: 'bigint', default: 0, transformer: bigintToNumber })
  orderValuePaise!: number;
  @Column({ type: 'integer', default: 1 }) version!: number;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
}

/** Customer contact log: prompts, replies, calls (§9 `ndr_contacts`). */
@Entity({ name: 'ndr_contacts' })
export class NdrContact {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'case_id', type: 'uuid' }) caseId!: string;
  @Column({ type: 'varchar', length: 10 }) channel!: 'whatsapp' | 'sms' | 'email' | 'call';
  @Column({ type: 'varchar', length: 3, default: 'out' }) direction!: 'out' | 'in';
  @Column({ type: 'varchar', length: 64, nullable: true }) template!: string | null;
  @Column({ name: 'context_id', type: 'uuid', nullable: true }) contextId!: string | null;
  @Column({ type: 'varchar', length: 10, default: 'queued' }) status!: string;
  @Column({ type: 'varchar', length: 32, nullable: true }) outcome!: string | null;
  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" }) body!: Record<string, unknown>;
  @Column({ name: 'provider_message_id', type: 'varchar', length: 128, nullable: true })
  providerMessageId!: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @Column({ name: 'created_by', type: 'varchar', length: 128, nullable: true })
  createdBy!: string | null;
}

export type NdrEventKind =
  | 'raised'
  | 'attempt'
  | 'contact'
  | 'response'
  | 'action'
  | 'courier_ack'
  | 'assign'
  | 'note'
  | 'status'
  | 'automation'
  | 'fake_attempt'
  | 'closed';

/** NDR record timeline (attempt history, actions with acks, notes). */
@Entity({ name: 'ndr_case_events' })
export class NdrCaseEvent {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'case_id', type: 'uuid' }) caseId!: string;
  @Column({ type: 'varchar', length: 16 }) kind!: NdrEventKind;
  @Column({ type: 'text' }) summary!: string;
  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" }) data!: Record<string, unknown>;
  @CreateDateColumn({ type: 'timestamptz' }) at!: Date;
  @Column({ type: 'varchar', length: 128, nullable: true }) by!: string | null;
}

export const NDR_ENTITIES = [NdrCase, NdrContact, NdrCaseEvent];
