import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  VersionColumn,
} from 'typeorm';
import { PeriodStatus } from './ledger.enums';

@Entity({ schema: 'books', name: 'fiscal_years' })
export class FiscalYear {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  /** "FY 2026-27" */
  @Column({ type: 'varchar', length: 32 }) name!: string;
  @Column({ name: 'start_date', type: 'date' }) startDate!: string;
  @Column({ name: 'end_date', type: 'date' }) endDate!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
}

@Entity({ schema: 'books', name: 'periods' })
export class Period {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'fiscal_year_id', type: 'uuid' }) fiscalYearId!: string;
  /** "2026-04" */
  @Column({ type: 'varchar', length: 16 }) name!: string;
  @Column({ name: 'period_start', type: 'date' }) periodStart!: string;
  @Column({ name: 'period_end', type: 'date' }) periodEnd!: string;
  @Column({ type: 'enum', enum: PeriodStatus, enumName: 'period_status' })
  status!: PeriodStatus;
  @Column({ name: 'status_changed_by', type: 'varchar', length: 128, nullable: true })
  statusChangedBy!: string | null;
  @Column({ name: 'status_changed_at', type: 'timestamptz', nullable: true })
  statusChangedAt!: Date | null;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

/** Append-only (trigger-enforced) history of period status changes. */
@Entity({ schema: 'books', name: 'period_events' })
export class PeriodEvent {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'period_id', type: 'uuid' }) periodId!: string;
  @Column({ name: 'from_status', type: 'enum', enum: PeriodStatus, enumName: 'period_status' })
  fromStatus!: PeriodStatus;
  @Column({ name: 'to_status', type: 'enum', enum: PeriodStatus, enumName: 'period_status' })
  toStatus!: PeriodStatus;
  @Column({ type: 'text', nullable: true }) reason!: string | null;
  @Column({ type: 'varchar', length: 128 }) actor!: string;
  @CreateDateColumn({ name: 'at', type: 'timestamptz' }) at!: Date;
}
