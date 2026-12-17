import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  VersionColumn,
} from 'typeorm';

export interface PackFile {
  name: string;
  report: string;
  rows: number;
  /** Checks the report carries ("Ties to the trial balance"…). */
  checks: Array<{ label: string; ok: boolean }>;
  /** The report could not be made (the reason), the file is missing. */
  error?: string;
}

/** An auditor's read-only access to one company's fiscal year (Spec 3 §2). */
@Entity({ schema: 'books', name: 'audit_engagements' })
export class AuditEngagement {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'auditor_name', type: 'varchar', length: 120 }) auditorName!: string;
  @Column({ type: 'varchar', length: 160, nullable: true }) firm!: string | null;
  @Column({ type: 'varchar', length: 200 }) email!: string;
  @Column({ name: 'year_from', type: 'date' }) yearFrom!: string;
  @Column({ name: 'year_to', type: 'date' }) yearTo!: string;
  @Column({ type: 'varchar', length: 8 }) status!: 'active' | 'closed';
  @Column({ type: 'text', nullable: true }) notes!: string | null;
  @Column({ name: 'closed_at', type: 'timestamptz', nullable: true }) closedAt!: Date | null;
  @Column({ name: 'closed_by', type: 'varchar', length: 128, nullable: true }) closedBy!:
    string | null;
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

/** The year's reports in one ZIP, kept as made (Spec 3 §16 "Auditor pack"). */
@Entity({ schema: 'books', name: 'auditor_packs' })
export class AuditorPack {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'year_from', type: 'date' }) yearFrom!: string;
  @Column({ name: 'year_to', type: 'date' }) yearTo!: string;
  @Column({ name: 'file_name', type: 'varchar', length: 200 }) fileName!: string;
  @Column({ type: 'jsonb' }) contents!: PackFile[];
  @Column({ type: 'jsonb' }) warnings!: string[];
  @Column({ type: 'bytea', select: false }) content!: Buffer;
  @Column({ type: 'integer' }) bytes!: number;
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
}

export const AUDIT_ENTITIES = [AuditEngagement, AuditorPack];
