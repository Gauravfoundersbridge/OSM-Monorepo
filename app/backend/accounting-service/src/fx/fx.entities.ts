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

/** INR per unit of a currency on a day (Spec 3 §10 `exchange_rates`); entered by hand for now. */
@Entity({ schema: 'books', name: 'exchange_rates' })
export class ExchangeRate {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ type: 'char', length: 3 }) currency!: string;
  @Column({ name: 'rate_date', type: 'date' }) rateDate!: string;
  @Column({ type: 'numeric', precision: 18, scale: 8 }) rate!: string;
  @Column({ type: 'varchar', length: 16 }) source!: 'manual' | 'rbi';
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

/** A month-end revaluation of open foreign invoices and bills, reversed the next day. */
@Entity({ schema: 'books', name: 'fx_revaluations' })
export class FxRevaluation {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'as_of', type: 'date' }) asOf!: string;
  @Column({ type: 'varchar', length: 12 }) status!: 'posted' | 'undone';
  @Column({ type: 'jsonb' }) rates!: Record<string, string>;
  /** Net effect on profit: positive is an unrealised gain. */
  @money('difference_paise') differencePaise!: number;
  @Column({ name: 'journal_id', type: 'uuid', nullable: true }) journalId!: string | null;
  @Column({ name: 'reversal_journal_id', type: 'uuid', nullable: true })
  reversalJournalId!: string | null;
  @Column({ name: 'undone_reason', type: 'text', nullable: true }) undoneReason!: string | null;
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

@Entity({ schema: 'books', name: 'fx_revaluation_lines' })
export class FxRevaluationLine {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'revaluation_id', type: 'uuid' }) revaluationId!: string;
  @Column({ name: 'doc_kind', type: 'varchar', length: 8 }) docKind!: 'invoice' | 'bill';
  @Column({ name: 'doc_id', type: 'uuid' }) docId!: string;
  @Column({ name: 'doc_no', type: 'varchar', length: 64, nullable: true }) docNo!: string | null;
  @Column({ name: 'party_id', type: 'uuid' }) partyId!: string;
  @Column({ name: 'account_id', type: 'uuid' }) accountId!: string;
  @Column({ type: 'char', length: 3 }) currency!: string;
  @money('fc_balance_paise') fcBalancePaise!: number;
  @Column({ type: 'numeric', precision: 18, scale: 8 }) rate!: string;
  @money('carried_paise') carriedPaise!: number;
  @money('revalued_paise') revaluedPaise!: number;
  @money('difference_paise') differencePaise!: number;
}

export const FX_ENTITIES = [ExchangeRate, FxRevaluation, FxRevaluationLine];
