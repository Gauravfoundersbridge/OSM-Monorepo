import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  VersionColumn,
} from 'typeorm';

/** Saved choices for a report (Spec 3 §16 "saved views"). */
@Entity({ schema: 'books', name: 'report_views' })
export class ReportView {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'report_code', type: 'varchar', length: 48 }) reportCode!: string;
  @Column({ type: 'varchar', length: 80 }) name!: string;
  @Column({ type: 'jsonb' }) params!: Record<string, string>;
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

/** A report emailed on a schedule (Spec 3 §16 "schedule by email"). */
@Entity({ schema: 'books', name: 'report_schedules' })
export class ReportSchedule {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'report_code', type: 'varchar', length: 48 }) reportCode!: string;
  @Column({ type: 'varchar', length: 80 }) name!: string;
  @Column({ type: 'jsonb' }) params!: Record<string, string>;
  @Column({ name: 'file_format', type: 'varchar', length: 4 }) fileFormat!: 'csv' | 'xlsx' | 'pdf';
  @Column({ type: 'varchar', length: 8 }) frequency!: 'weekly' | 'monthly';
  @Column({ name: 'day_of_week', type: 'smallint', nullable: true }) dayOfWeek!: number | null;
  @Column({ name: 'day_of_month', type: 'smallint', nullable: true }) dayOfMonth!: number | null;
  @Column({ type: 'text', array: true }) recipients!: string[];
  @Column({ name: 'is_active', type: 'boolean' }) isActive!: boolean;
  @Column({ name: 'next_run_on', type: 'date' }) nextRunOn!: string;
  @Column({ name: 'last_run_at', type: 'timestamptz', nullable: true }) lastRunAt!: Date | null;
  @Column({ name: 'last_status', type: 'varchar', length: 8, nullable: true }) lastStatus!:
    'sent' | 'queued' | 'failed' | null;
  @Column({ name: 'last_error', type: 'text', nullable: true }) lastError!: string | null;
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

/** One file a schedule produced (or a "send now"). */
@Entity({ schema: 'books', name: 'report_runs' })
export class ReportRun {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'schedule_id', type: 'uuid', nullable: true }) scheduleId!: string | null;
  @Column({ name: 'report_code', type: 'varchar', length: 48 }) reportCode!: string;
  @Column({ type: 'varchar', length: 200 }) subtitle!: string;
  @Column({ name: 'file_format', type: 'varchar', length: 4 }) fileFormat!: 'csv' | 'xlsx' | 'pdf';
  @Column({ name: 'file_name', type: 'varchar', length: 200 }) fileName!: string;
  @Column({ type: 'bytea', select: false }) content!: Buffer;
  @Column({ type: 'integer' }) bytes!: number;
  @Column({ name: 'message_id', type: 'uuid', nullable: true }) messageId!: string | null;
  @Column({ type: 'varchar', length: 8 }) status!: 'sent' | 'queued' | 'failed';
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
}

export const REPORT_ENTITIES = [ReportView, ReportSchedule, ReportRun];
