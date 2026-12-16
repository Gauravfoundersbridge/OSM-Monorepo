import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  VersionColumn,
} from 'typeorm';
import { paiseTransformer } from '../../common/money';
import { JournalSource, JournalStatus, JournalType } from './ledger.enums';

const paise = { type: 'bigint', transformer: paiseTransformer } as const;

/**
 * The journal is the truth; documents are views of it (Spec 3 §4). Posted journals are
 * immutable (database trigger); a correction is a reversing journal plus a new one.
 */
@Entity({ schema: 'books', name: 'journals' })
export class Journal {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  /** Allocated at posting from the gapless series; null while draft. */
  @Column({ name: 'journal_no', type: 'varchar', length: 40, nullable: true })
  journalNo!: string | null;
  @Column({ name: 'journal_date', type: 'date' }) journalDate!: string;
  @Column({ name: 'period_id', type: 'uuid' }) periodId!: string;
  @Column({ type: 'enum', enum: JournalType, enumName: 'journal_type' }) type!: JournalType;
  @Column({ name: 'source_kind', type: 'enum', enum: JournalSource, enumName: 'journal_source' })
  sourceKind!: JournalSource;
  @Column({ name: 'source_id', type: 'varchar', length: 128, nullable: true })
  sourceId!: string | null;
  @Column({ name: 'event_id', type: 'uuid', nullable: true }) eventId!: string | null;
  @Column({ name: 'event_type', type: 'varchar', length: 96, nullable: true })
  eventType!: string | null;
  @Column({ name: 'posting_rule_id', type: 'uuid', nullable: true })
  postingRuleId!: string | null;
  @Column({ name: 'rule_version', type: 'integer', nullable: true }) ruleVersion!: number | null;
  @Column({ type: 'text', nullable: true }) narration!: string | null;
  /** Zoho "Reference#": the user's own reference (voucher no., agreement, bill no.). */
  @Column({ name: 'reference_no', type: 'varchar', length: 64, nullable: true })
  referenceNo!: string | null;
  @Column({ type: 'text', nullable: true }) notes!: string | null;
  @Column({ type: 'char', length: 3 }) currency!: string;
  @Column({ name: 'exchange_rate', type: 'numeric', precision: 18, scale: 8 })
  exchangeRate!: string;
  @Column({ name: 'total_debit_paise', ...paise }) totalDebitPaise!: number;
  @Column({ name: 'total_credit_paise', ...paise }) totalCreditPaise!: number;
  @Column({ type: 'enum', enum: JournalStatus, enumName: 'journal_status' })
  status!: JournalStatus;
  @Column({ name: 'reversal_of_id', type: 'uuid', nullable: true }) reversalOfId!: string | null;
  @Column({ name: 'reversed_by_id', type: 'uuid', nullable: true }) reversedById!: string | null;
  @Column({ name: 'reversal_reason', type: 'text', nullable: true })
  reversalReason!: string | null;
  @Column({ name: 'is_late_posting', type: 'boolean' }) isLatePosting!: boolean;
  @Column({ name: 'posted_at', type: 'timestamptz', nullable: true }) postedAt!: Date | null;
  @Column({ name: 'posted_by', type: 'varchar', length: 128, nullable: true })
  postedBy!: string | null;
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;

  @OneToMany(() => JournalLine, (line) => line.journal) lines?: JournalLine[];
}

@Entity({ schema: 'books', name: 'journal_lines' })
export class JournalLine {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'journal_id', type: 'uuid' }) journalId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'journal_date', type: 'date' }) journalDate!: string;
  @Column({ name: 'line_no', type: 'integer' }) lineNo!: number;
  @Column({ name: 'account_id', type: 'uuid' }) accountId!: string;
  @Column({ name: 'debit_paise', ...paise }) debitPaise!: number;
  @Column({ name: 'credit_paise', ...paise }) creditPaise!: number;
  @Column({ name: 'debit_base_paise', ...paise }) debitBasePaise!: number;
  @Column({ name: 'credit_base_paise', ...paise }) creditBasePaise!: number;
  @Column({ name: 'party_id', type: 'uuid', nullable: true }) partyId!: string | null;
  @Column({ name: 'tax_code', type: 'varchar', length: 32, nullable: true }) taxCode!:
    string | null;
  @Column({ name: 'gst_registration_id', type: 'uuid', nullable: true })
  gstRegistrationId!: string | null;
  @Column({ name: 'location_id', type: 'uuid', nullable: true }) locationId!: string | null;
  @Column({ name: 'cost_centre_id', type: 'uuid', nullable: true }) costCentreId!: string | null;
  @Column({ name: 'sub_ledger_kind', type: 'varchar', length: 32, nullable: true })
  subLedgerKind!: string | null;
  @Column({ name: 'sub_ledger_id', type: 'varchar', length: 128, nullable: true })
  subLedgerId!: string | null;
  @Column({ type: 'jsonb', nullable: true }) dimensions!: Record<string, string> | null;
  @Column({ type: 'text', nullable: true }) description!: string | null;

  @ManyToOne(() => Journal, (journal) => journal.lines, { createForeignKeyConstraints: false })
  @JoinColumn({ name: 'journal_id' })
  journal?: Journal;
}
