import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsISO8601,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { NDR_CALL_OUTCOMES } from '../ndr.service';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const PIN = /^[1-9]\d{5}$/;

export class NdrListQueryDto {
  @IsOptional() @IsString() @MaxLength(24) tab?: string;
  @IsOptional() @IsUUID() courierAccountId?: string;
  @IsOptional() @IsString() @MaxLength(40) reason?: string;
  @IsOptional() @IsIn(['1', '2', '3', '3+']) attempt?: string;
  @IsOptional() @IsIn(['0_24h', '24_48h', '48_72h', '72h_plus']) ageBucket?: string;
  @IsOptional() @IsString() @MaxLength(16) responseStatus?: string;
  @IsOptional() @IsUUID() locationId?: string;
  @IsOptional() @Matches(PIN) pincode?: string;
  @IsOptional() @IsString() @MaxLength(128) assignedTo?: string;
  @IsOptional() @IsIn(['true', 'false']) priority?: string;
  @IsOptional() @IsString() @MaxLength(64) q?: string;
  @IsOptional() @IsIn(['-raisedAt', 'raisedAt', 'priority', 'age', 'deadline']) sort?: string;
  @IsOptional() @IsString() @MaxLength(64) cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
}

export class NdrSummaryQueryDto {
  @IsOptional() @IsISO8601() from?: string;
  @IsOptional() @IsISO8601() to?: string;
}

export class NdrAddressDto {
  @IsOptional() @IsString() @MaxLength(120) name?: string;
  @IsString() @MinLength(3) @MaxLength(255) line1!: string;
  @IsOptional() @IsString() @MaxLength(255) line2?: string;
  @IsOptional() @IsString() @MaxLength(120) landmark?: string;
  @IsOptional() @IsString() @MaxLength(80) city?: string;
  @IsOptional() @IsString() @MaxLength(80) state?: string;
  @Matches(PIN, { message: 'pincode must be a 6-digit pincode' }) pincode!: string;
  @IsOptional() @IsString() @MaxLength(20) phone?: string;
}

export class NdrContactDto {
  @IsIn(['whatsapp', 'sms', 'email', 'call']) channel!: 'whatsapp' | 'sms' | 'email' | 'call';
  @IsOptional() @IsString() @MaxLength(64) template?: string;
  @IsOptional() @IsIn(NDR_CALL_OUTCOMES) outcome?: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
  @IsOptional() @Matches(DATE) date?: string;
  @IsOptional() @ValidateNested() @Type(() => NdrAddressDto) address?: NdrAddressDto;
}

export class NdrReattemptDto {
  @IsOptional() @Matches(DATE, { message: 'date must be YYYY-MM-DD' }) date?: string;
  @IsOptional() @IsString() @MaxLength(500) instructions?: string;
  @IsOptional() @IsString() @MaxLength(32) slot?: string;
}

export class NdrRtoDto {
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class NdrMarkFakeDto {
  @IsString() @MinLength(3) @MaxLength(1000) statement!: string;
}

export class NdrCourierAckDto {
  @IsBoolean() accepted!: boolean;
  @IsOptional() @IsString() @MaxLength(128) reference?: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class NdrAssignDto {
  @IsOptional() @IsString() @MaxLength(128) assignedTo?: string | null;
}

export class NdrNoteDto {
  @IsString() @MinLength(1) @MaxLength(2000) note!: string;
}

export class NdrCloseDto {
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class NdrReplyDto {
  @IsIn(['deliver_tomorrow', 'change_address', 'cancel_order'])
  button!: 'deliver_tomorrow' | 'change_address' | 'cancel_order';
  @IsOptional() @Matches(DATE) date?: string;
  @IsOptional() @ValidateNested() @Type(() => NdrAddressDto) address?: NdrAddressDto;
  @IsOptional() @IsString() @MaxLength(1000) text?: string;
}

export class NdrInboundDto extends NdrReplyDto {
  @IsUUID() contextId!: string;
}

export class NdrBulkDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @IsUUID('all', { each: true })
  ids!: string[];
  @IsOptional() @Matches(DATE) date?: string;
  @IsOptional() @IsString() @MaxLength(500) instructions?: string;
  @IsOptional() @IsString() @MaxLength(128) assignedTo?: string | null;
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}
