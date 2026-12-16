import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  VersionColumn,
} from 'typeorm';
import { JournalType } from '../ledger/entities/ledger.enums';
import { Frequency } from './recurrence';

/** A journal line as stored in templates and recurring profiles. */
export interface TemplateLine {
  accountId: string;
  debitPaise: number;
  creditPaise: number;
  partyId?: string;
  taxCode?: string;
  locationId?: string;
  costCentreId?: string;
  description?: string;
  dimensions?: Record<string, string>;
}

export interface JournalPayload {
  narration?: string | null;
  referenceNo?: string | null;
  notes?: string | null;
  type?: JournalType;
  lines: TemplateLine[];
}

/** Zoho "Journal Templates": saved entries (rent, salaries, depreciation) to reuse. */
@Entity({ schema: 'books', name: 'journal_templates' })
export class JournalTemplate {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ type: 'varchar', length: 120 }) name!: string;
  @Column({ type: 'text', nullable: true }) narration!: string | null;
  @Column({ name: 'reference_no', type: 'varchar', length: 64, nullable: true })
  referenceNo!: string | null;
  @Column({ type: 'text', nullable: true }) notes!: string | null;
  @Column({ type: 'enum', enum: JournalType, enumName: 'journal_type' }) type!: JournalType;
  /** Amounts may be 0 ("fill in when used"). */
  @Column({ type: 'jsonb' }) lines!: TemplateLine[];
  @Column({ name: 'is_active', type: 'boolean' }) isActive!: boolean;
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

export enum RecurringStatus {
  Active = 'active',
  Paused = 'paused',
  Stopped = 'stopped',
  Completed = 'completed',
}

/** Zoho "Recurring Journals" (Spec 3 recurring_profiles; journals only for now). */
@Entity({ schema: 'books', name: 'recurring_profiles' })
export class RecurringProfile {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ type: 'varchar', length: 16 }) kind!: 'journal';
  @Column({ type: 'varchar', length: 120 }) name!: string;
  @Column({ type: 'jsonb' }) template!: JournalPayload;
  @Column({ type: 'enum', enum: Frequency, enumName: 'recurring_frequency' }) frequency!: Frequency;
  @Column({ type: 'smallint' }) every!: number;
  @Column({ name: 'start_date', type: 'date' }) startDate!: string;
  @Column({ name: 'end_date', type: 'date', nullable: true }) endDate!: string | null;
  @Column({ name: 'next_run_date', type: 'date', nullable: true }) nextRunDate!: string | null;
  @Column({ name: 'last_run_date', type: 'date', nullable: true }) lastRunDate!: string | null;
  @Column({ name: 'runs_count', type: 'integer' }) runsCount!: number;
  /** false: each run saves a draft for review (Zoho "Save as Draft"). */
  @Column({ name: 'auto_post', type: 'boolean' }) autoPost!: boolean;
  @Column({ type: 'enum', enum: RecurringStatus, enumName: 'recurring_status' })
  status!: RecurringStatus;
  @Column({ name: 'last_error', type: 'text', nullable: true }) lastError!: string | null;
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

@Entity({ schema: 'books', name: 'recurring_runs' })
export class RecurringRun {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'profile_id', type: 'uuid' }) profileId!: string;
  @Column({ name: 'run_date', type: 'date' }) runDate!: string;
  @Column({ type: 'varchar', length: 16 }) outcome!: 'posted' | 'draft' | 'failed';
  @Column({ name: 'journal_id', type: 'uuid', nullable: true }) journalId!: string | null;
  @Column({ type: 'text', nullable: true }) message!: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
}
