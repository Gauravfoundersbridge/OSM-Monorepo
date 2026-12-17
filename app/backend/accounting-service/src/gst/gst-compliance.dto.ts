import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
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

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_MSG = { message: 'must be a date YYYY-MM-DD' };
const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;
const PERIOD_MSG = { message: 'must be a month YYYY-MM' };
const FY = /^\d{4}-\d{2}$/;
const FY_MSG = { message: 'must be a financial year like 2026-27' };
const MAX_PAISE = Number.MAX_SAFE_INTEGER;
const PAISE = () => (target: object, key: string) => {
  IsOptional()(target, key);
  IsInt()(target, key);
  Min(0)(target, key);
  Max(MAX_PAISE)(target, key);
};

export class HeadsDto {
  @PAISE() igstPaise?: number;
  @PAISE() cgstPaise?: number;
  @PAISE() sgstPaise?: number;
  @PAISE() cessPaise?: number;
}

export class EntityQuery {
  @IsUUID() entityId!: string;
}

export class ReturnsQuery {
  @IsUUID() entityId!: string;
  @IsOptional() @IsUUID() gstRegistrationId?: string;
  @IsOptional() @IsIn(['gstr1', 'gstr3b']) returnType?: 'gstr1' | 'gstr3b';
}

export class CalendarQuery {
  @IsUUID() entityId!: string;
  /** Any date in the financial year to show (default today). */
  @IsOptional() @Matches(DATE, DATE_MSG) date?: string;
}

export class PeriodDto {
  @IsUUID() gstRegistrationId!: string;
  @Matches(PERIOD, PERIOD_MSG) period!: string;
}

export class PeriodQuery extends PeriodDto {}

export class PrepareGstr3bDto extends PeriodDto {
  /** Credit in the electronic credit ledger before this period (first return in Books only). */
  @IsOptional() @ValidateNested() @Type(() => HeadsDto) openingCredit?: HeadsDto;
  @IsOptional() @ValidateNested() @Type(() => HeadsDto) interest?: HeadsDto;
  @IsOptional() @ValidateNested() @Type(() => HeadsDto) lateFee?: HeadsDto;
}

export class MarkFiledDto {
  /** Acknowledgement reference number the portal gave. */
  @Matches(/^[A-Z0-9]{14,15}$/, {
    message: 'ARN is 14–15 letters and digits, e.g. AA271126001234X',
  })
  arn!: string;
  @Matches(DATE, DATE_MSG) filedOn!: string;
  /** GSTR-3B: bank or cash account the tax was paid from. */
  @IsOptional() @IsUUID() paidFromAccountId?: string;
}

// ---------------------------------------------------------------- 2B and ITC

export class Import2bDto {
  @IsUUID() gstRegistrationId!: string;
  /** The JSON downloaded from the portal, as text. */
  @IsString() @MaxLength(10_000_000) content!: string;
  @IsOptional() @IsString() @MaxLength(200) fileName?: string;
}

export class Gstr2bActionDto {
  @IsIn(['accepted', 'disputed', 'pending']) action!: 'accepted' | 'disputed' | 'pending';
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class Link2bDto {
  @IsUUID() billId!: string;
}

export class ItcAdjustmentDto extends HeadsDto {
  @IsUUID() gstRegistrationId!: string;
  @Matches(PERIOD, PERIOD_MSG) period!: string;
  @IsIn(['reversal', 'reclaim']) kind!: 'reversal' | 'reclaim';
  @IsIn(['rule_37', 'section_17_5', 'rule_42_43', 'gifts_samples', 'not_received', 'other'])
  reasonCode!:
    'rule_37' | 'section_17_5' | 'rule_42_43' | 'gifts_samples' | 'not_received' | 'other';
  @IsOptional() @IsUUID() billId?: string;
  @IsString() @Length(3, 500) reason!: string;
}

export class VoidDto {
  @IsString() @Length(3, 500) reason!: string;
}

// ---------------------------------------------------------------- e-invoice and e-way bill

export class EDocsQuery {
  @IsUUID() entityId!: string;
  @Matches(DATE, DATE_MSG) from!: string;
  @Matches(DATE, DATE_MSG) to!: string;
  @IsOptional() @IsIn(['pending', 'generated', 'failed', 'cancelled']) status?: string;
}

export class DocumentRefDto {
  @IsIn(['invoice', 'credit_note']) documentKind!: 'invoice' | 'credit_note';
  @IsUUID() documentId!: string;
}

export class BulkIrnDto {
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => DocumentRefDto)
  documents!: DocumentRefDto[];
}

export class CancelDto {
  /** 1 duplicate, 2 data entry mistake, 3 order cancelled, 4 other. */
  @IsInt() @Min(1) @Max(4) reasonCode!: number;
  @IsString() @Length(3, 100) remarks!: string;
}

export class RecordIrnDto extends DocumentRefDto {
  @Matches(/^[0-9a-f]{64}$/i, { message: 'IRN is 64 letters and digits' }) irn!: string;
  @Matches(/^\d{12,20}$/, { message: 'acknowledgement number is 12–20 digits' }) ackNo!: string;
  @IsString() ackDate!: string;
  @IsOptional() @IsString() @MaxLength(4000) signedQr?: string;
}

export class EwayDto {
  @IsIn(['invoice', 'challan']) documentKind!: 'invoice' | 'challan';
  @IsUUID() documentId!: string;
  @IsInt() @Min(0) @Max(4000) distanceKm!: number;
  @IsIn(['road', 'rail', 'air', 'ship']) transportMode!: 'road' | 'rail' | 'air' | 'ship';
  @IsOptional() @IsIn(['regular', 'odc']) vehicleType?: 'regular' | 'odc';
  @IsOptional() @IsString() @MaxLength(15) vehicleNo?: string;
  @IsOptional() @IsString() @Length(15, 15) transporterId?: string;
  @IsOptional() @IsString() @MaxLength(100) transporterName?: string;
  @IsOptional() @IsString() @MaxLength(20) transportDocNo?: string;
  @IsOptional() @Matches(DATE, DATE_MSG) transportDocDate?: string;
}

export class RecordEwayDto extends EwayDto {
  @Matches(/^\d{12}$/, { message: 'e-way bill number is 12 digits' }) ewbNo!: string;
  @IsString() ewbDate!: string;
  @IsOptional() @IsString() validUntil?: string;
}

export class PartBDto {
  @IsOptional() @IsString() @MaxLength(15) vehicleNo?: string;
  @IsOptional() @IsString() @Length(15, 15) transporterId?: string;
  @IsString() @Length(2, 50) fromPlace!: string;
  @IsString() @Length(3, 100) reason!: string;
}

export class ExtendDto {
  /** Distance still to go from where the goods are now. */
  @IsInt() @Min(1) @Max(4000) remainingKm!: number;
  @IsString() @Length(2, 50) fromPlace!: string;
  @IsString() @Length(3, 100) reason!: string;
}

export class EwayQuery {
  @IsUUID() entityId!: string;
  @IsOptional() @Matches(DATE, DATE_MSG) from?: string;
  @IsOptional() @Matches(DATE, DATE_MSG) to?: string;
}

// ---------------------------------------------------------------- TDS and TCS

export class FyQuery {
  @IsUUID() entityId!: string;
  @Matches(FY, FY_MSG) fy!: string;
}

export class QuarterQuery extends FyQuery {
  @Type(() => Number) @IsInt() @Min(1) @Max(4) quarter!: number;
}

export class DeductionsQuery extends FyQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(4) quarter?: number;
  @IsOptional() @IsIn(['true', 'false']) unallocated?: string;
}

export class CreateChallanDto {
  @IsUUID() entityId!: string;
  @IsString() @MaxLength(12) section!: string;
  @PAISE() taxPaise!: number;
  @PAISE() surchargePaise?: number;
  @PAISE() cessPaise?: number;
  @PAISE() interestPaise?: number;
  @PAISE() feePaise?: number;
  @PAISE() otherPaise?: number;
  @Matches(DATE, DATE_MSG) challanDate!: string;
  @Matches(/^\d{7}$/, { message: 'BSR code is 7 digits' }) bsrCode!: string;
  @Matches(/^\d{1,5}$/, { message: 'challan serial is up to 5 digits' }) challanSerial!: string;
  /** Bank account it was paid from: posts Dr TDS payable, Cr bank. */
  @IsOptional() @IsUUID() paidFromAccountId?: string;
  /** Deductions it pays (same section). */
  @IsArray() @ArrayMaxSize(1000) @IsUUID('all', { each: true }) deductionIds!: string[];
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
}

export class AllocateDto {
  @IsArray() @ArrayMaxSize(1000) @IsUUID('all', { each: true }) deductionIds!: string[];
}

export class Import26asDto {
  @IsUUID() entityId!: string;
  @Matches(FY, FY_MSG) fy!: string;
  @IsString() @MaxLength(1_000_000) content!: string;
  @IsOptional() @IsString() @MaxLength(200) fileName?: string;
}

export class Link26asDto {
  @IsUUID() contactId!: string;
}

export class TcsQuery {
  @IsUUID() entityId!: string;
  @Matches(DATE, DATE_MSG) from!: string;
  @Matches(DATE, DATE_MSG) to!: string;
}
