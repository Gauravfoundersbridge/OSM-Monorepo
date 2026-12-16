import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class ListManifestsQuery {
  @IsOptional() @IsIn(['all', 'open', 'closed', 'picked_up', 'partial']) tab?: string;
  @IsOptional() @IsUUID() locationId?: string;
  @IsOptional() @IsUUID() courierAccountId?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) pickupDate?: string;
  @IsOptional() @IsString() @MaxLength(40) q?: string;
  @IsOptional() @IsString() @MaxLength(40) sort?: string;
  @IsOptional() @IsString() @MaxLength(500) cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
}

export class CreateManifestDto {
  @IsUUID() locationId!: string;
  @IsUUID() courierAccountId!: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) pickupDate?: string;
}

export class ManifestItemsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(1000)
  @IsUUID('all', { each: true })
  shipmentIds!: string[];
}
