import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';
import type { ImportMapping } from './import-mapping';

/**
 * `preview` = file uploaded and validated, waiting for the user to start the job; then
 * queued → running → done | failed (spec §5.4 "run as a job").
 */
export const IMPORT_JOB_STATUSES = ['preview', 'queued', 'running', 'done', 'failed'] as const;
export type ImportJobStatus = (typeof IMPORT_JOB_STATUSES)[number];

export interface ImportRowError {
  /** Line in the uploaded file (header is line 1); 0 for file-level errors. */
  row: number;
  field: string;
  message: string;
}

/** One bulk import run (spec §5.4). The uploaded file is kept so the errors file can echo its rows. */
@Entity({ name: 'import_jobs' })
export class ImportJob {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ type: 'varchar', length: 32 }) kind!: 'orders';
  @Column({ name: 'file_name', type: 'varchar', length: 255 }) fileName!: string;
  @Column({ name: 'file_content', type: 'text' }) fileContent!: string;
  @Column({ type: 'jsonb' }) mapping!: ImportMapping;
  @Column({ type: 'varchar', length: 16 }) status!: ImportJobStatus;
  /** Orders (row groups) in the file, including rows without an order number. */
  @Column({ type: 'integer', default: 0 }) total!: number;
  @Column({ name: 'total_rows', type: 'integer', default: 0 }) totalRows!: number;
  @Column({ type: 'integer', default: 0 }) processed!: number;
  @Column({ type: 'integer', default: 0 }) created!: number;
  @Column({ type: 'integer', default: 0 }) duplicates!: number;
  @Column({ type: 'integer', default: 0 }) failed!: number;
  @Column({ type: 'jsonb', default: () => "'[]'" }) errors!: ImportRowError[];
  @Column({ name: 'started_at', type: 'timestamptz', nullable: true }) startedAt!: Date | null;
  @Column({ name: 'finished_at', type: 'timestamptz', nullable: true }) finishedAt!: Date | null;
  @Column({ name: 'created_by', type: 'varchar', length: 128, nullable: true })
  createdBy!: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
}
