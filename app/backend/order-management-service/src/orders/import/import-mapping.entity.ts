import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';
import type { ImportMapping } from './import-mapping';

/** A saved, named column mapping template (spec §5.4 "choose or create a mapping template"). */
@Entity({ name: 'import_mappings' })
export class ImportMappingTemplate {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ type: 'varchar', length: 128 }) name!: string;
  @Column({ type: 'varchar', length: 32 }) kind!: 'orders';
  @Column({ type: 'jsonb' }) mapping!: ImportMapping;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
}
