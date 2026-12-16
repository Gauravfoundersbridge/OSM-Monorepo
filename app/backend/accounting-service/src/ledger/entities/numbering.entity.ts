import { Column, CreateDateColumn, Entity, PrimaryColumn, PrimaryGeneratedColumn } from 'typeorm';

@Entity({ schema: 'books', name: 'numbering_series' })
export class NumberingSeries {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'doc_type', type: 'varchar', length: 32 }) docType!: string;
  @Column({ type: 'varchar', length: 16 }) prefix!: string;
  @Column({ type: 'smallint' }) padding!: number;
  @Column({ type: 'varchar', length: 8 }) reset!: 'never' | 'fy';
  @Column({ type: 'boolean' }) gapless!: boolean;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
}

@Entity({ schema: 'books', name: 'numbering_counters' })
export class NumberingCounter {
  @PrimaryColumn({ name: 'series_id', type: 'uuid' }) seriesId!: string;
  @PrimaryColumn({ name: 'period_key', type: 'varchar', length: 16 }) periodKey!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'next_no', type: 'bigint' }) nextNo!: string;
}
