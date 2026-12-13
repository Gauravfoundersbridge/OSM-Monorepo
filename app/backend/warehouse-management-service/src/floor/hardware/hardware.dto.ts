import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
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
  ValidateIf,
} from 'class-validator';
import {
  WMS_HARDWARE_CONNECTIONS,
  WMS_HARDWARE_STATUSES,
  WMS_PRINTER_KINDS,
  WMS_SCALE_PROTOCOLS,
  WMS_STATION_KINDS,
  WmsHardwareConnection,
  WmsHardwareStatus,
  WmsPrinterKind,
  WmsScaleProtocol,
  WmsStationKind,
} from '@oms/shared-types';

const CODE = /^[A-Z0-9-]{1,24}$/;
const CODE_MESSAGE = 'code must be 1-24 of A-Z, 0-9, -';

export class HardwareListQuery {
  @IsUUID() location_id!: string;
}

/** Box presets may be global; `location_id` then also returns the global ones. */
export class BoxPresetListQuery {
  @IsOptional() @IsUUID() location_id?: string;
}

// ---------------------------------------------------------------- printers

export class CreatePrinterDto {
  @IsUUID() locationId!: string;
  @IsOptional() @Matches(CODE, { message: CODE_MESSAGE }) code?: string;
  @IsString() @Length(1, 80) name!: string;
  @IsOptional() @IsString() @MaxLength(80) model?: string;
  @IsIn(WMS_PRINTER_KINDS) kind!: WmsPrinterKind;
  @IsOptional() @IsIn(WMS_HARDWARE_CONNECTIONS) connection?: WmsHardwareConnection;
  /** IP:port for the print agent, or a device name. Never a credential. */
  @IsOptional() @IsString() @MaxLength(120) address?: string;
  @IsOptional() @IsString() @MaxLength(40) protocol?: string;
  @IsOptional() @IsBoolean() isCertified?: boolean;
}

export class UpdatePrinterDto {
  @IsInt() version!: number;
  @IsOptional() @IsString() @Length(1, 80) name?: string;
  @IsOptional() @IsString() @MaxLength(80) model?: string;
  @IsOptional() @IsIn(WMS_HARDWARE_CONNECTIONS) connection?: WmsHardwareConnection;
  @IsOptional() @IsString() @MaxLength(120) address?: string;
  @IsOptional() @IsString() @MaxLength(40) protocol?: string;
  @IsOptional() @IsIn(WMS_HARDWARE_STATUSES) status?: WmsHardwareStatus;
  @IsOptional() @IsBoolean() isCertified?: boolean;
}

// ---------------------------------------------------------------- scales

export class CreateScaleDto {
  @IsUUID() locationId!: string;
  @IsOptional() @Matches(CODE, { message: CODE_MESSAGE }) code?: string;
  @IsString() @Length(1, 80) name!: string;
  @IsOptional() @IsString() @MaxLength(80) model?: string;
  @IsOptional() @IsIn(WMS_HARDWARE_CONNECTIONS) connection?: WmsHardwareConnection;
  @IsOptional() @IsString() @MaxLength(120) address?: string;
  @IsOptional() @IsIn(WMS_SCALE_PROTOCOLS) protocol?: WmsScaleProtocol;
  @IsOptional() @IsIn(['g', 'kg']) unit?: 'g' | 'kg';
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(5000) toleranceG?: number;
  @IsOptional() @IsBoolean() isCertified?: boolean;
}

export class UpdateScaleDto {
  @IsInt() version!: number;
  @IsOptional() @IsString() @Length(1, 80) name?: string;
  @IsOptional() @IsString() @MaxLength(80) model?: string;
  @IsOptional() @IsIn(WMS_HARDWARE_CONNECTIONS) connection?: WmsHardwareConnection;
  @IsOptional() @IsString() @MaxLength(120) address?: string;
  @IsOptional() @IsIn(WMS_SCALE_PROTOCOLS) protocol?: WmsScaleProtocol;
  @IsOptional() @IsIn(['g', 'kg']) unit?: 'g' | 'kg';
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(5000) toleranceG?: number;
  @IsOptional() @IsIn(WMS_HARDWARE_STATUSES) status?: WmsHardwareStatus;
  @IsOptional() @IsBoolean() isCertified?: boolean;
}

// ---------------------------------------------------------------- box presets

export class CreateBoxPresetDto {
  /** Omit for a preset every warehouse can use. */
  @IsOptional() @IsUUID() locationId?: string;
  @Matches(CODE, { message: CODE_MESSAGE }) code!: string;
  @IsString() @Length(1, 80) name!: string;
  @Type(() => Number) @IsInt() @Min(1) @Max(5000) lengthMm!: number;
  @Type(() => Number) @IsInt() @Min(1) @Max(5000) widthMm!: number;
  @Type(() => Number) @IsInt() @Min(1) @Max(5000) heightMm!: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100000) tareG?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1000000) maxWeightG?: number;
}

export class UpdateBoxPresetDto {
  @IsInt() version!: number;
  @IsOptional() @IsString() @Length(1, 80) name?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(5000) lengthMm?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(5000) widthMm?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(5000) heightMm?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100000) tareG?: number;
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000000)
  maxWeightG?: number | null;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

// ---------------------------------------------------------------- stations

export class CreateStationDto {
  @IsUUID() locationId!: string;
  @Matches(CODE, { message: CODE_MESSAGE }) code!: string;
  /** Defaults to the station code. */
  @IsOptional() @IsString() @Length(1, 80) name?: string;
  @IsIn(WMS_STATION_KINDS) kind!: WmsStationKind;
  @IsOptional() @IsUUID() zoneId?: string;
  @IsOptional() @IsUUID() printerId?: string;
  @IsOptional() @IsUUID() documentPrinterId?: string;
  @IsOptional() @IsUUID() scaleId?: string;
  @IsOptional() @IsIn(['device', 'usb_webcam']) cameraMode?: 'device' | 'usb_webcam';
  @IsOptional() @IsArray() @ArrayMaxSize(30) @IsUUID('all', { each: true }) boxSet?: string[];
}

export class UpdateStationDto {
  @IsInt() version!: number;
  @IsOptional() @IsString() @Length(1, 80) name?: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() zoneId?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() printerId?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() documentPrinterId?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() scaleId?: string | null;
  @IsOptional() @IsIn(['device', 'usb_webcam']) cameraMode?: 'device' | 'usb_webcam';
  @IsOptional() @IsArray() @ArrayMaxSize(30) @IsUUID('all', { each: true }) boxSet?: string[];
  @IsOptional() @IsIn(['active', 'inactive']) status?: 'active' | 'inactive';
}
