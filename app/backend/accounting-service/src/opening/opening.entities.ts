import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  VersionColumn,
} from 'typeorm';
import { paiseTransformer } from '../common/money';

const money = (name: string) =>
  Column({ name, type: 'bigint', transformer: paiseTransformer }) as PropertyDecorator;

/** One opening-balance batch: the first opening, or a later correction (Spec 3 §11). */
@Entity({ schema: 'books', name: 'opening_balances' })
export class OpeningBalance {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ type: 'varchar', length: 12 }) kind!: 'opening' | 'correction';
  @Column({ type: 'varchar', length: 12 }) status!: 'draft' | 'posted';
  /** The books-begin date: the opening journal's date. */
  @Column({ name: 'as_of', type: 'date' }) asOf!: string;
  @Column({ type: 'varchar', length: 12 }) source!: 'manual' | 'csv' | 'tally';
  @Column({ name: 'file_name', type: 'varchar', length: 200, nullable: true })
  fileName!: string | null;
  @Column({ type: 'text', nullable: true }) notes!: string | null;
  @Column({ name: 'journal_id', type: 'uuid', nullable: true }) journalId!: string | null;
  @Column({ name: 'posted_at', type: 'timestamptz', nullable: true }) postedAt!: Date | null;
  @Column({ name: 'posted_by', type: 'varchar', length: 128, nullable: true })
  postedBy!: string | null;
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

@Entity({ schema: 'books', name: 'opening_balance_lines' })
export class OpeningBalanceLine {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'opening_id', type: 'uuid' }) openingId!: string;
  @Column({ name: 'line_no', type: 'integer' }) lineNo!: number;
  @Column({ name: 'account_id', type: 'uuid' }) accountId!: string;
  @money('debit_paise') debitPaise!: number;
  @money('credit_paise') creditPaise!: number;
  @Column({ name: 'party_id', type: 'uuid', nullable: true }) partyId!: string | null;
  /** Customer balances become invoices, vendor balances bills, payable later. */
  @Column({ name: 'doc_kind', type: 'varchar', length: 8, nullable: true })
  docKind!: 'invoice' | 'bill' | null;
  @Column({ name: 'doc_no', type: 'varchar', length: 64, nullable: true }) docNo!: string | null;
  @Column({ name: 'doc_date', type: 'date', nullable: true }) docDate!: string | null;
  @Column({ name: 'due_date', type: 'date', nullable: true }) dueDate!: string | null;
  /** The invoice or bill created when the batch was posted. */
  @Column({ name: 'doc_id', type: 'uuid', nullable: true }) docId!: string | null;
  @Column({ type: 'text', nullable: true }) description!: string | null;
}

export const OPENING_ENTITIES = [OpeningBalance, OpeningBalanceLine];
