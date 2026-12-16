import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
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
import { COURIER_MODES } from '../../couriers/providers';

export const SHIPMENT_TABS = [
  'all',
  'label_pending',
  'pickup_pending',
  'manifested',
  'in_transit',
  'out_for_delivery',
  'delivered',
  'ndr',
  'rto_in_transit',
  'rto_delivered',
  'lost_damaged',
  'cancelled',
] as const;
export type ShipmentTab = (typeof SHIPMENT_TABS)[number];

const toBool = ({ value }: { value: unknown }) =>
  value === true || value === 'true' ? true : value === false || value === 'false' ? false : value;

export class ListShipmentsQuery {
  @IsOptional() @IsIn(SHIPMENT_TABS) tab?: ShipmentTab;
  /** Comma-separated shipment statuses. */
  @IsOptional() @IsString() status?: string;
  @IsOptional() @IsUUID() courierAccountId?: string;
  @IsOptional() @IsIn(COURIER_MODES) mode?: string;
  @IsOptional() @IsUUID() locationId?: string;
  @IsOptional() @IsUUID() orderId?: string;
  @IsOptional() @IsIn(['cod', 'prepaid']) paymentMode?: 'cod' | 'prepaid';
  @IsOptional() @IsString() @MaxLength(100) destinationState?: string;
  @IsOptional() @Transform(toBool) @IsBoolean() delayed?: boolean;
  @IsOptional() @Transform(toBool) @IsBoolean() stuck?: boolean;
  @IsOptional() @Transform(toBool) @IsBoolean() weightVariance?: boolean;
  @IsOptional() @IsString() @MaxLength(32) channel?: string;
  @IsOptional() @IsIn(['created', 'picked_up', 'delivered']) dateField?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}/) from?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}/) to?: string;
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  @IsOptional() @IsString() @MaxLength(40) sort?: string;
  @IsOptional() @IsString() @MaxLength(500) cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(5000) limit?: number;
}
export class PackageDto {
  @IsInt() @Min(10) @Max(3000) lengthMm!: number;
  @IsInt() @Min(10) @Max(3000) widthMm!: number;
  @IsInt() @Min(10) @Max(3000) heightMm!: number;
  @IsInt() @Min(1) @Max(1_000_000) declaredWeightG!: number;
  @IsOptional() @IsInt() @Min(1) @Max(1_000_000) packedWeightG?: number;
  @IsOptional() @IsString() @MaxLength(255) contents?: string;
  @IsOptional() @IsString() @MaxLength(64) boxPresetId?: string;
  @IsOptional() @IsString() @MaxLength(64) wmsPackageId?: string;
}

export class ShipmentItemDto {
  @IsUUID() orderLineId!: string;
  @IsInt() @Min(1) qty!: number;
}

export class CreateShipmentDto {
  @IsUUID() orderId!: string;
  @IsUUID() courierAccountId!: string;
  @IsIn(COURIER_MODES) mode!: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => PackageDto)
  packages!: PackageDto[];
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ShipmentItemDto)
  items?: ShipmentItemDto[];
  @IsOptional() @IsBoolean() generateLabel?: boolean;
}

export class UpdatePackagesDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => PackageDto)
  packages!: PackageDto[];
}

export class ReasonDto {
  @IsString() @MinLength(2) @MaxLength(255) reason!: string;
}

export class NoteDto {
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class MarkDeliveredDto {
  @IsString() @MinLength(2) @MaxLength(120) receiverName!: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class ChangeCourierDto {
  @IsUUID() courierAccountId!: string;
  @IsIn(COURIER_MODES) mode!: string;
}

export const BULK_ACTIONS = [
  'generate_labels',
  'print_labels',
  'add_to_manifest',
  'request_pickup',
  'cancel',
  'refresh_tracking',
] as const;
export type BulkAction = (typeof BULK_ACTIONS)[number];

export class BulkShipmentsDto {
  @IsIn(BULK_ACTIONS) action!: BulkAction;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(1000) @IsUUID('all', { each: true }) ids!: string[];
  @IsOptional() @IsString() @MaxLength(255) reason?: string;
}
