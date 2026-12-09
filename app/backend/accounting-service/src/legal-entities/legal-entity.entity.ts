import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  VersionColumn,
} from 'typeorm';

/**
 * A legal entity keeps its own books (chart, periods, numbering). Spec 0 puts entities
 * in a shared masters module; until that exists Books owns this table (ADR-B001).
 */
@Entity({ schema: 'books', name: 'legal_entities' })
export class LegalEntity {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ type: 'varchar', length: 200 }) name!: string;
  @Column({ name: 'legal_name', type: 'varchar', length: 200 }) legalName!: string;
  @Column({ name: 'entity_type', type: 'varchar', length: 32 }) entityType!: string;
  @Column({ type: 'char', length: 10, nullable: true }) pan!: string | null;
  @Column({ type: 'varchar', length: 21, nullable: true }) cin!: string | null;
  /** GST state code of the registered office, e.g. "27" for Maharashtra. */
  @Column({ name: 'state_code', type: 'char', length: 2 }) stateCode!: string;
  @Column({ name: 'base_currency', type: 'char', length: 3 }) baseCurrency!: string;
  @Column({ name: 'fy_start_month', type: 'smallint' }) fyStartMonth!: number;
  @Column({ name: 'books_begin_date', type: 'date' }) booksBeginDate!: string;
  @Column({ name: 'is_active', type: 'boolean' }) isActive!: boolean;
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}
