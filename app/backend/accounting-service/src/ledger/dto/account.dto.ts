import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';
import { AccountType, ControlKind } from '../entities/ledger.enums';

const CODE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/;
const SYSTEM_KEY = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)*$/;

export class CreateAccountDto {
  @IsUUID() entityId!: string;
  @Matches(CODE, { message: 'code may use letters, digits, dot, dash and underscore (max 32)' })
  code!: string;
  @IsString() @Length(1, 200) name!: string;
  @IsEnum(AccountType) accountType!: AccountType;
  @IsOptional() @IsUUID() parentId?: string;
  @IsOptional() @IsString() @MaxLength(64) schedule3Line?: string;
  @IsOptional() @IsEnum(ControlKind) controlKind?: ControlKind;
  @IsOptional() @Matches(/^[A-Z]{3}$/) currency?: string;
  /** Lets a brand add a specific control account, e.g. `marketplace_receivable.jiomart`. */
  @IsOptional() @Matches(SYSTEM_KEY) @MaxLength(64) systemKey?: string;
  @IsOptional() @IsString() @MaxLength(2000) description?: string;
}

export class UpdateAccountDto {
  @IsInt() @Min(1) version!: number;
  @IsOptional() @Matches(CODE) code?: string;
  @IsOptional() @IsString() @Length(1, 200) name?: string;
  @IsOptional() @IsEnum(AccountType) accountType?: AccountType;
  /** `null` moves the account to the top level. */
  @IsOptional() @IsUUID() parentId?: string | null;
  @IsOptional() @IsString() @MaxLength(64) schedule3Line?: string;
  @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class ListAccountsQuery {
  @IsUUID() entityId!: string;
  @IsOptional() @IsEnum(AccountType) accountType?: AccountType;
  @IsOptional()
  @Transform(({ value }) => (value === 'true' ? true : value === 'false' ? false : value))
  @IsBoolean()
  isActive?: boolean;
  /** Matches code or name. */
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  /** Adds `balancePaise` (debit-positive) to each account, as on the Zoho chart of accounts. */
  @IsOptional() @IsIn(['true', 'false']) withBalances?: 'true' | 'false';
  @IsOptional() @IsDateString({ strict: true }) @Matches(/^\d{4}-\d{2}-\d{2}$/) asOf?: string;
}
