import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  VersionColumn,
} from 'typeorm';
import { paiseTransformer } from '../common/money';

const paise = { type: 'bigint', transformer: paiseTransformer } as const;
const paiseOrNull = { type: 'bigint', nullable: true, transformer: paiseTransformer } as const;

/** Spec 3 §7: current, OD, cash credit, savings, cash, credit card, wallet, gateway nodal. */
export const BANK_ACCOUNT_TYPES = [
  'current',
  'savings',
  'od',
  'cash_credit',
  'cash',
  'credit_card',
  'wallet',
  'gateway_nodal',
] as const;
export type BankAccountType = (typeof BANK_ACCOUNT_TYPES)[number];

export const STATEMENT_PARSERS = ['generic', 'hdfc', 'icici'] as const;
export type StatementParser = (typeof STATEMENT_PARSERS)[number];

export const BANK_TXN_STATUSES = [
  'uncategorised',
  'matched',
  'categorised',
  'excluded',
  'transfer',
] as const;
export type BankTxnStatus = (typeof BANK_TXN_STATUSES)[number];

/** What was done to a bank line (kept for undo and the action log). */
export type BankTxnAction =
  'match_entries' | 'receive_payment' | 'make_payment' | 'categorise' | 'transfer' | 'loan_emi';

/** Column mapping for the generic CSV parser: header names in the bank's file. */
export interface CsvMapping {
  date: string;
  narration: string;
  valueDate?: string;
  reference?: string;
  /** Either separate debit and credit columns… */
  debit?: string;
  credit?: string;
  /** …or one amount column (negative = debit, or with a Dr/Cr column). */
  amount?: string;
  drCr?: string;
  balance?: string;
  /** dd/mm/yyyy (default), dd-mm-yyyy, yyyy-mm-dd, mm/dd/yyyy, dd-mmm-yyyy. */
  dateFormat?: string;
}

export interface RuleConditions {
  /** Any of these words in the narration (case ignored). */
  narrationContains?: string[];
  /** A regular expression on the narration (case ignored). */
  narrationPattern?: string;
  minPaise?: number;
  maxPaise?: number;
}

export type RuleAction =
  | {
      kind: 'categorise';
      accountId: string;
      contactId?: string;
      taxCode?: string;
      itcBlocked?: boolean;
      description?: string;
    }
  | { kind: 'transfer'; toBankAccountId: string }
  | { kind: 'match'; documentType: 'invoice' | 'bill' | 'entry' };

@Entity({ schema: 'books', name: 'banking_settings' })
export class BankingSettings {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'amount_tolerance_paise', type: 'integer' }) amountTolerancePaise!: number;
  @Column({ name: 'date_window_days', type: 'integer' }) dateWindowDays!: number;
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

@Entity({ schema: 'books', name: 'bank_accounts' })
export class BankAccount {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'account_id', type: 'uuid' }) accountId!: string;
  @Column({ type: 'varchar', length: 120 }) name!: string;
  @Column({ name: 'bank_name', type: 'varchar', length: 120, nullable: true })
  bankName!: string | null;
  @Column({ name: 'account_no_last4', type: 'char', length: 4, nullable: true })
  accountNoLast4!: string | null;
  @Column({ type: 'char', length: 11, nullable: true }) ifsc!: string | null;
  @Column({ type: 'varchar', length: 16 }) type!: BankAccountType;
  @Column({ type: 'char', length: 3 }) currency!: string;
  @Column({ name: 'statement_parser', type: 'varchar', length: 16 })
  statementParser!: StatementParser;
  @Column({ name: 'csv_mapping', type: 'jsonb', nullable: true }) csvMapping!: CsvMapping | null;
  @Column({ name: 'opening_balance_paise', ...paise }) openingBalancePaise!: number;
  @Column({ name: 'opening_date', type: 'date', nullable: true }) openingDate!: string | null;
  @Column({ name: 'opening_journal_id', type: 'uuid', nullable: true })
  openingJournalId!: string | null;
  @Column({ name: 'last_import_at', type: 'timestamptz', nullable: true })
  lastImportAt!: Date | null;
  @Column({ name: 'is_active', type: 'boolean' }) isActive!: boolean;
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

@Entity({ schema: 'books', name: 'bank_statement_imports' })
export class BankStatementImport {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'bank_account_id', type: 'uuid' }) bankAccountId!: string;
  @Column({ name: 'file_name', type: 'varchar', length: 255 }) fileName!: string;
  @Column({ type: 'varchar', length: 16 }) parser!: StatementParser;
  @Column({ name: 'rows_total', type: 'integer' }) rowsTotal!: number;
  @Column({ name: 'rows_imported', type: 'integer' }) rowsImported!: number;
  @Column({ name: 'rows_duplicate', type: 'integer' }) rowsDuplicate!: number;
  @Column({ name: 'rows_skipped', type: 'integer' }) rowsSkipped!: number;
  @Column({ name: 'statement_from', type: 'date', nullable: true }) statementFrom!: string | null;
  @Column({ name: 'statement_to', type: 'date', nullable: true }) statementTo!: string | null;
  @Column({ name: 'closing_balance_paise', ...paiseOrNull })
  closingBalancePaise!: number | null;
  @Column({ type: 'jsonb' }) problems!: string[];
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

@Entity({ schema: 'books', name: 'bank_rules' })
export class BankRule {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'bank_account_id', type: 'uuid', nullable: true }) bankAccountId!: string | null;
  @Column({ type: 'varchar', length: 120 }) name!: string;
  @Column({ type: 'integer' }) priority!: number;
  @Column({ type: 'varchar', length: 8 }) direction!: 'any' | 'debit' | 'credit';
  @Column({ type: 'jsonb' }) conditions!: RuleConditions;
  @Column({ type: 'jsonb' }) action!: RuleAction;
  @Column({ name: 'is_active', type: 'boolean' }) isActive!: boolean;
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

@Entity({ schema: 'books', name: 'bank_reconciliations' })
export class BankReconciliation {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'bank_account_id', type: 'uuid' }) bankAccountId!: string;
  @Column({ name: 'period_start', type: 'date' }) periodStart!: string;
  @Column({ name: 'period_end', type: 'date' }) periodEnd!: string;
  @Column({ name: 'statement_closing_paise', ...paise }) statementClosingPaise!: number;
  @Column({ name: 'cleared_paise', ...paise }) clearedPaise!: number;
  @Column({ name: 'books_closing_paise', ...paise }) booksClosingPaise!: number;
  @Column({ type: 'varchar', length: 12 }) status!: 'draft' | 'completed' | 'undone';
  @Column({ name: 'is_opening', type: 'boolean' }) isOpening!: boolean;
  /** Journal line ids ticked while the reconciliation is a draft. */
  @Column({ type: 'jsonb' }) ticked!: string[];
  @Column({ name: 'completed_by', type: 'varchar', length: 128, nullable: true })
  completedBy!: string | null;
  @Column({ name: 'completed_at', type: 'timestamptz', nullable: true })
  completedAt!: Date | null;
  @Column({ name: 'undone_by', type: 'varchar', length: 128, nullable: true })
  undoneBy!: string | null;
  @Column({ name: 'undone_at', type: 'timestamptz', nullable: true }) undoneAt!: Date | null;
  @Column({ name: 'undo_reason', type: 'text', nullable: true }) undoReason!: string | null;
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

@Entity({ schema: 'books', name: 'bank_transactions' })
export class BankTransaction {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'bank_account_id', type: 'uuid' }) bankAccountId!: string;
  @Column({ name: 'txn_date', type: 'date' }) txnDate!: string;
  @Column({ name: 'value_date', type: 'date', nullable: true }) valueDate!: string | null;
  @Column({ type: 'text' }) narration!: string;
  @Column({ type: 'varchar', length: 64, nullable: true }) reference!: string | null;
  @Column({ name: 'debit_paise', ...paise }) debitPaise!: number;
  @Column({ name: 'credit_paise', ...paise }) creditPaise!: number;
  @Column({ name: 'balance_paise', ...paiseOrNull })
  balancePaise!: number | null;
  @Column({ type: 'varchar', length: 8 }) source!: 'import' | 'manual';
  @Column({ name: 'import_id', type: 'uuid', nullable: true }) importId!: string | null;
  @Column({ type: 'varchar', length: 64 }) fingerprint!: string;
  @Column({ type: 'varchar', length: 16 }) status!: BankTxnStatus;
  @Column({ type: 'varchar', length: 24, nullable: true }) action!: BankTxnAction | null;
  @Column({ name: 'created_journal_id', type: 'uuid', nullable: true })
  createdJournalId!: string | null;
  @Column({ name: 'document_kind', type: 'varchar', length: 24, nullable: true })
  documentKind!: 'payment_received' | 'payment_made' | 'expense' | null;
  @Column({ name: 'document_id', type: 'uuid', nullable: true }) documentId!: string | null;
  @Column({ name: 'rule_id', type: 'uuid', nullable: true }) ruleId!: string | null;
  @Column({ name: 'transfer_txn_id', type: 'uuid', nullable: true })
  transferTxnId!: string | null;
  @Column({ name: 'exclude_reason', type: 'text', nullable: true }) excludeReason!: string | null;
  @Column({ type: 'text', nullable: true }) notes!: string | null;
  @Column({ name: 'reconciliation_id', type: 'uuid', nullable: true })
  reconciliationId!: string | null;
  @Column({ name: 'reconciled_at', type: 'timestamptz', nullable: true })
  reconciledAt!: Date | null;
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

@Entity({ schema: 'books', name: 'bank_clearings' })
export class BankClearing {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'bank_account_id', type: 'uuid' }) bankAccountId!: string;
  @Column({ name: 'journal_line_id', type: 'uuid' }) journalLineId!: string;
  /** Signed as the bank sees it: money in positive, money out negative. */
  @Column({ name: 'amount_paise', ...paise }) amountPaise!: number;
  @Column({ name: 'bank_transaction_id', type: 'uuid', nullable: true })
  bankTransactionId!: string | null;
  @Column({ name: 'reconciliation_id', type: 'uuid', nullable: true })
  reconciliationId!: string | null;
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
}

@Entity({ schema: 'books', name: 'loans' })
export class Loan {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ type: 'varchar', length: 120 }) name!: string;
  @Column({ type: 'varchar', length: 120, nullable: true }) lender!: string | null;
  @Column({ name: 'loan_account_id', type: 'uuid' }) loanAccountId!: string;
  @Column({ name: 'interest_account_id', type: 'uuid' }) interestAccountId!: string;
  @Column({ name: 'bank_account_id', type: 'uuid', nullable: true }) bankAccountId!: string | null;
  @Column({ name: 'principal_paise', ...paise }) principalPaise!: number;
  @Column({ name: 'annual_rate_bp', type: 'integer' }) annualRateBp!: number;
  @Column({ name: 'tenure_months', type: 'integer' }) tenureMonths!: number;
  @Column({ name: 'first_emi_date', type: 'date' }) firstEmiDate!: string;
  @Column({ name: 'emi_paise', ...paise }) emiPaise!: number;
  @Column({ name: 'disbursed_on', type: 'date', nullable: true }) disbursedOn!: string | null;
  @Column({ name: 'disbursement_journal_id', type: 'uuid', nullable: true })
  disbursementJournalId!: string | null;
  @Column({ type: 'varchar', length: 12 }) status!: 'active' | 'closed';
  @Column({ type: 'text', nullable: true }) notes!: string | null;
  @Column({ name: 'created_by', type: 'varchar', length: 128 }) createdBy!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

@Entity({ schema: 'books', name: 'loan_installments' })
export class LoanInstallment {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'loan_id', type: 'uuid' }) loanId!: string;
  @Column({ name: 'installment_no', type: 'integer' }) installmentNo!: number;
  @Column({ name: 'due_date', type: 'date' }) dueDate!: string;
  @Column({ name: 'emi_paise', ...paise }) emiPaise!: number;
  @Column({ name: 'principal_paise', ...paise }) principalPaise!: number;
  @Column({ name: 'interest_paise', ...paise }) interestPaise!: number;
  @Column({ name: 'balance_after_paise', ...paise }) balanceAfterPaise!: number;
  @Column({ type: 'varchar', length: 8 }) status!: 'due' | 'paid';
  @Column({ name: 'paid_on', type: 'date', nullable: true }) paidOn!: string | null;
  @Column({ name: 'bank_transaction_id', type: 'uuid', nullable: true })
  bankTransactionId!: string | null;
  @Column({ name: 'journal_id', type: 'uuid', nullable: true }) journalId!: string | null;
}

@Entity({ schema: 'books', name: 'bank_action_log' })
export class BankActionLog {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organisation_id', type: 'uuid' }) organisationId!: string;
  @Column({ name: 'entity_id', type: 'uuid' }) entityId!: string;
  @Column({ name: 'bank_transaction_id', type: 'uuid' }) bankTransactionId!: string;
  @Column({ type: 'varchar', length: 24 }) action!: string;
  @Column({ type: 'jsonb' }) suggestions!: unknown[];
  @Column({ type: 'jsonb' }) chosen!: Record<string, unknown>;
  @Column({ type: 'varchar', length: 128 }) actor!: string;
  @CreateDateColumn({ name: 'at', type: 'timestamptz' }) at!: Date;
}
