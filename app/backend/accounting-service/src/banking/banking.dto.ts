import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  BANK_ACCOUNT_TYPES,
  BANK_TXN_STATUSES,
  BankAccountType,
  BankTxnStatus,
  CsvMapping,
  RuleAction,
  RuleConditions,
  STATEMENT_PARSERS,
  StatementParser,
} from './banking.entities';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_MSG = { message: 'must be a date YYYY-MM-DD' };
const MAX_PAISE = Number.MAX_SAFE_INTEGER;
const PAGE = () => (target: object, key: string) => {
  IsOptional()(target, key);
  Type(() => Number)(target, key);
  IsInt()(target, key);
  Min(1)(target, key);
};

export class EntityQuery {
  @IsUUID() entityId!: string;
}

// ---------------------------------------------------------------- bank accounts

export class CsvMappingDto implements CsvMapping {
  @IsString() @MaxLength(80) date!: string;
  @IsString() @MaxLength(80) narration!: string;
  @IsOptional() @IsString() @MaxLength(80) valueDate?: string;
  @IsOptional() @IsString() @MaxLength(80) reference?: string;
  @IsOptional() @IsString() @MaxLength(80) debit?: string;
  @IsOptional() @IsString() @MaxLength(80) credit?: string;
  @IsOptional() @IsString() @MaxLength(80) amount?: string;
  @IsOptional() @IsString() @MaxLength(80) drCr?: string;
  @IsOptional() @IsString() @MaxLength(80) balance?: string;
  @IsOptional()
  @IsIn([
    'dd/mm/yyyy',
    'dd/mm/yy',
    'dd-mm-yyyy',
    'yyyy-mm-dd',
    'mm/dd/yyyy',
    'dd-mmm-yyyy',
    'dd mmm yyyy',
  ])
  dateFormat?: string;
}

export class CreateBankAccountDto {
  @IsUUID() entityId!: string;
  @IsString() @Length(1, 120) name!: string;
  @IsIn(BANK_ACCOUNT_TYPES) type!: BankAccountType;
  @IsOptional() @IsString() @MaxLength(120) bankName?: string;
  /** Only the last 4 digits are kept (Spec 3: account numbers are not stored in clear). */
  @IsOptional()
  @Matches(/^\d{4}$/, { message: 'accountNoLast4 must be 4 digits' })
  accountNoLast4?: string;
  @IsOptional()
  @Matches(/^[A-Z]{4}0[A-Z0-9]{6}$/, { message: 'IFSC must look like HDFC0001234' })
  ifsc?: string;
  /** An existing ledger account (bank, cash or credit card); default: a new one is made. */
  @IsOptional() @IsUUID() accountId?: string;
  @IsOptional() @IsIn(STATEMENT_PARSERS) statementParser?: StatementParser;
  @IsOptional() @ValidateNested() @Type(() => CsvMappingDto) csvMapping?: CsvMappingDto;
  /** As the statement shows it: money in the account, or for a card the amount owed. */
  @IsOptional() @IsInt() @Min(-MAX_PAISE) @Max(MAX_PAISE) openingBalancePaise?: number;
  @IsOptional() @Matches(DATE, DATE_MSG) openingDate?: string;
}

export class UpdateBankAccountDto {
  @IsInt() @Min(1) version!: number;
  @IsOptional() @IsString() @Length(1, 120) name?: string;
  @IsOptional() @IsString() @MaxLength(120) bankName?: string | null;
  @IsOptional() @Matches(/^\d{4}$/) accountNoLast4?: string | null;
  @IsOptional() @Matches(/^[A-Z]{4}0[A-Z0-9]{6}$/) ifsc?: string | null;
  @IsOptional() @IsIn(STATEMENT_PARSERS) statementParser?: StatementParser;
  @IsOptional() @ValidateNested() @Type(() => CsvMappingDto) csvMapping?: CsvMappingDto | null;
  @IsOptional() @IsBoolean() isActive?: boolean;
  /** Only while no opening balance was recorded. */
  @IsOptional() @IsInt() @Min(-MAX_PAISE) @Max(MAX_PAISE) openingBalancePaise?: number;
  @IsOptional() @Matches(DATE, DATE_MSG) openingDate?: string;
}

export class ImportStatementDto {
  @IsString() @Length(1, 255) fileName!: string;
  /** The CSV file's text (up to 2 MB). */
  @IsString() @MaxLength(2_000_000) content!: string;
  @IsOptional() @IsIn(STATEMENT_PARSERS) parser?: StatementParser;
  @IsOptional() @ValidateNested() @Type(() => CsvMappingDto) mapping?: CsvMappingDto;
  /** Check only: nothing is saved. */
  @IsOptional() @IsBoolean() preview?: boolean;
}

export class ManualTransactionDto {
  @Matches(DATE, DATE_MSG) txnDate!: string;
  @IsString() @Length(1, 2000) narration!: string;
  @IsOptional() @IsString() @MaxLength(64) reference?: string;
  @IsOptional() @IsInt() @Min(1) @Max(MAX_PAISE) debitPaise?: number;
  @IsOptional() @IsInt() @Min(1) @Max(MAX_PAISE) creditPaise?: number;
}

export class ListTransactionsQuery {
  @IsOptional() @IsIn(['all', ...BANK_TXN_STATUSES]) status?: 'all' | BankTxnStatus;
  @IsOptional() @Matches(DATE, DATE_MSG) from?: string;
  @IsOptional() @Matches(DATE, DATE_MSG) to?: string;
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @PAGE() page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500) pageSize?: number;
}

export class ListEntriesQuery {
  @IsOptional() @Matches(DATE, DATE_MSG) from?: string;
  @IsOptional() @Matches(DATE, DATE_MSG) to?: string;
  @IsOptional() @IsString() @MaxLength(100) search?: string;
}

// ---------------------------------------------------------------- actions on a bank line

export class MatchEntriesDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  journalLineIds!: string[];
}

class AllocationDto {
  @IsUUID() documentId!: string;
  @IsInt() @Min(1) @Max(MAX_PAISE) amountPaise!: number;
}

export class ReceivePaymentDto {
  @IsUUID() customerId!: string;
  /** Default: oldest due first. Empty: all of it as a customer advance. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => AllocationDto)
  allocations?: AllocationDto[];
  @IsOptional() @IsInt() @Min(0) @Max(MAX_PAISE) bankChargesPaise?: number;
  @IsOptional() @IsInt() @Min(0) @Max(MAX_PAISE) tdsPaise?: number;
}

export class MakePaymentDto {
  @IsUUID() vendorId!: string;
  /** Default: oldest due first. Empty: all of it as a vendor advance. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => AllocationDto)
  allocations?: AllocationDto[];
  @IsOptional() @IsInt() @Min(0) @Max(MAX_PAISE) bankChargesPaise?: number;
}

export class CategoriseLineDto {
  @IsUUID() accountId!: string;
  @IsInt() @Min(1) @Max(MAX_PAISE) amountPaise!: number;
  @IsOptional() @IsString() @MaxLength(500) description?: string;
  /** GST included in the amount (money out only); recorded as an expense with input tax. */
  @IsOptional() @IsString() @MaxLength(32) taxCode?: string;
  @IsOptional() @IsString() @MaxLength(8) hsnSac?: string;
  @IsOptional() @IsBoolean() isService?: boolean;
  @IsOptional() @IsBoolean() itcBlocked?: boolean;
  @IsOptional() @IsBoolean() reverseCharge?: boolean;
}

export class CategoriseDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => CategoriseLineDto)
  lines!: CategoriseLineDto[];
  /** Vendor or customer (GST credit needs a registered vendor). */
  @IsOptional() @IsUUID() contactId?: string;
  @IsOptional() @IsString() @MaxLength(4000) notes?: string;
}

export class TransferDto {
  @IsUUID() toBankAccountId!: string;
  /** The same money's line in the other account's statement, matched at the same time. */
  @IsOptional() @IsUUID() counterpartTransactionId?: string;
}

export class LoanEmiDto {
  @IsUUID() loanId!: string;
  /** Default: the first EMI still due. */
  @IsOptional() @IsInt() @Min(1) installmentNo?: number;
}

export class ExcludeDto {
  @IsString() @Length(3, 500) reason!: string;
}

export class BulkActionDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @IsUUID('all', { each: true }) ids!: string[];
  /** apply_rule: confirm each line's rule suggestion; exclude: exclude them all (reason needed). */
  @IsIn(['apply_rule', 'exclude']) action!: 'apply_rule' | 'exclude';
  @IsOptional() @IsString() @Length(3, 500) reason?: string;
}

// ---------------------------------------------------------------- rules

export class RuleConditionsDto implements RuleConditions {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(80, { each: true })
  narrationContains?: string[];
  @IsOptional() @IsString() @MaxLength(200) narrationPattern?: string;
  @IsOptional() @IsInt() @Min(0) @Max(MAX_PAISE) minPaise?: number;
  @IsOptional() @IsInt() @Min(0) @Max(MAX_PAISE) maxPaise?: number;
}

export class CreateBankRuleDto {
  @IsUUID() entityId!: string;
  @IsString() @Length(1, 120) name!: string;
  @IsOptional() @IsUUID() bankAccountId?: string | null;
  @IsOptional() @IsInt() @Min(1) @Max(10000) priority?: number;
  @IsOptional() @IsIn(['any', 'debit', 'credit']) direction?: 'any' | 'debit' | 'credit';
  @ValidateNested() @Type(() => RuleConditionsDto) conditions!: RuleConditionsDto;
  /** { kind: 'categorise', accountId, contactId?, taxCode? } | { kind: 'transfer', toBankAccountId } | { kind: 'match', documentType } */
  @IsObject() action!: RuleAction;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class UpdateBankRuleDto {
  @IsInt() @Min(1) version!: number;
  @IsOptional() @IsString() @Length(1, 120) name?: string;
  @IsOptional() @IsUUID() bankAccountId?: string | null;
  @IsOptional() @IsInt() @Min(1) @Max(10000) priority?: number;
  @IsOptional() @IsIn(['any', 'debit', 'credit']) direction?: 'any' | 'debit' | 'credit';
  @IsOptional() @ValidateNested() @Type(() => RuleConditionsDto) conditions?: RuleConditionsDto;
  @IsOptional() @IsObject() action?: RuleAction;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

// ---------------------------------------------------------------- reconciliation

export class StartReconciliationDto {
  @Matches(DATE, DATE_MSG) periodEnd!: string;
  /** As the statement shows it (for a card: the amount owed). */
  @IsInt() @Min(-MAX_PAISE) @Max(MAX_PAISE) statementClosingPaise!: number;
}

export class UpdateReconciliationDto {
  @IsOptional() @IsArray() @ArrayMaxSize(20000) @IsUUID('all', { each: true }) ticked?: string[];
  @IsOptional() @IsInt() @Min(-MAX_PAISE) @Max(MAX_PAISE) statementClosingPaise?: number;
}

export class UndoReconciliationDto {
  @IsString() @Length(3, 500) reason!: string;
}

// ---------------------------------------------------------------- transfers, loans, settings

export class CreateTransferDto {
  @IsUUID() entityId!: string;
  @IsUUID() fromBankAccountId!: string;
  @IsUUID() toBankAccountId!: string;
  @Matches(DATE, DATE_MSG) date!: string;
  @IsInt() @Min(1) @Max(MAX_PAISE) amountPaise!: number;
  @IsOptional() @IsString() @MaxLength(64) referenceNo?: string;
  @IsOptional() @IsString() @MaxLength(4000) notes?: string;
}

export class CreateLoanDto {
  @IsUUID() entityId!: string;
  @IsString() @Length(1, 120) name!: string;
  @IsOptional() @IsString() @MaxLength(120) lender?: string;
  @IsInt() @Min(1) @Max(MAX_PAISE) principalPaise!: number;
  /** Interest per year in basis points: 10.5% = 1050. */
  @IsInt() @Min(0) @Max(10000) annualRateBp!: number;
  @IsInt() @Min(1) @Max(600) tenureMonths!: number;
  @Matches(DATE, DATE_MSG) firstEmiDate!: string;
  /** Default: worked out from principal, rate and tenure. */
  @IsOptional() @IsInt() @Min(1) @Max(MAX_PAISE) emiPaise?: number;
  /** The bank account the loan came into and EMIs go out of. */
  @IsOptional() @IsUUID() bankAccountId?: string;
  /** Record the money received: Dr bank, Cr the loan account, on this date. */
  @IsOptional() @Matches(DATE, DATE_MSG) disbursedOn?: string;
  /** Existing liability account; default: a new one under Long-term borrowings. */
  @IsOptional() @IsUUID() loanAccountId?: string;
  @IsOptional() @IsUUID() interestAccountId?: string;
  @IsOptional() @IsString() @MaxLength(4000) notes?: string;
}

export class BankingSettingsDto {
  @IsUUID() entityId!: string;
  @IsOptional() @IsInt() @Min(0) @Max(100000) amountTolerancePaise?: number;
  @IsOptional() @IsInt() @Min(0) @Max(31) dateWindowDays?: number;
}
