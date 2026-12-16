import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';

export class ListDevicesQuery {
  @IsUUID() location_id!: string;
}

export class CreateDeviceDto {
  @IsUUID() locationId!: string;
  @IsString() @Length(1, 40) label!: string;
  @IsOptional() @IsUUID() stationId?: string;
  @IsOptional() @IsBoolean() isCertified?: boolean;
}

export class UpdateDeviceDto {
  @IsInt() version!: number;
  @IsOptional() @IsString() @Length(1, 40) label?: string;
  /** null detaches the device from its station. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() stationId?: string | null;
  @IsOptional() @IsBoolean() trusted?: boolean;
  @IsOptional() @IsBoolean() isCertified?: boolean;
}

export class RevokeDeviceDto {
  @IsString() @Length(3, 200) reason!: string;
}

/** Sent by the handheld with the code it scanned from the QR (or typed). */
export class RegisterDeviceDto {
  @IsString()
  @Matches(/^[0-9A-Za-z -]{10,14}$/, { message: 'code must be the 10-character registration code' })
  code!: string;
  @IsOptional() @IsString() @MaxLength(60) os?: string;
  @IsOptional() @IsString() @MaxLength(60) model?: string;
  @IsOptional() @IsString() @MaxLength(30) appVersion?: string;
}
