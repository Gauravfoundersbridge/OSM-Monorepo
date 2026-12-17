import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  VersionColumn,
} from 'typeorm';

/** A TallyPrime masters file read into Books, waiting for (or past) the user's mapping. */
@Entity({ schema: 'books', name: 'tally_imports' })
export class TallyImport {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'file_name', type: 'varchar', length: 200, nullable: true }) fileName!:
    string | null;
  @Column({ name: 'company_name', type: 'varchar', length: 200, nullable: true })
  companyName!: string | null;
  @Column({ type: 'varchar', length: 12 }) status!: 'parsed' | 'committed';
  @Column({ type: 'jsonb' }) groups!: Array<{ name: string; parent: string }>;
  /** Ledgers as read, each with the suggested (then chosen) place in Books. */
  @Column({ type: 'jsonb' }) ledgers!: ImportedLedger[];
  @Column({ type: 'jsonb' }) summary!: Record<string, unknown>;
  @Column({ name: 'opening_id', type: 'uuid', nullable: true }) openingId!: string | null;
  @Column({ name: 'committed_at', type: 'timestamptz', nullable: true }) committedAt!: Date | null;
  @Column({ name: 'committed_by', type: 'varchar', length: 128, nullable: true })
  committedBy!: string | null;
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

export interface ImportedLedger {
  name: string;
  parent: string;
  group: string;
  openingPaise: number;
  billwise: boolean;
  bills: Array<{
    name: string;
    date: string | null;
    openingPaise: number;
    creditDays: number | null;
  }>;
  gstin: string | null;
  pan: string | null;
  state: string | null;
  address: string[];
  pincode: string | null;
  email: string | null;
  phone: string | null;
  /** customer | vendor | map | create | skip */
  action: 'customer' | 'vendor' | 'map' | 'create' | 'skip';
  accountId: string | null;
  contactId: string | null;
  accountType: string | null;
  parentKey: string | null;
  /** What happened at commit. */
  result?: string;
}

/** The name of a Books account or contact in Tally, for imports and the voucher export. */
@Entity({ schema: 'books', name: 'tally_ledger_map' })
export class TallyLedgerMap {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'tally_name', type: 'varchar', length: 200 }) tallyName!: string;
  @Column({ name: 'tally_parent', type: 'varchar', length: 200, nullable: true })
  tallyParent!: string | null;
  @Column({ name: 'account_id', type: 'uuid', nullable: true }) accountId!: string | null;
  @Column({ name: 'contact_id', type: 'uuid', nullable: true }) contactId!: string | null;
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

export const TALLY_ENTITIES = [TallyImport, TallyLedgerMap];
