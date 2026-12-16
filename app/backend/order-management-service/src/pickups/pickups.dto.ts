import { Type } from 'class-transformer';
import {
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

export const PICKUP_TABS = [
  'all',
  'today',
  'upcoming',
  'completed',
  'missed',
  'cancelled',
] as const;
export type PickupTab = (typeof PICKUP_TABS)[number];

export class ListPickupsQuery {
  @IsOptional() @IsIn(PICKUP_TABS) tab?: PickupTab;
  @IsOptional() @IsUUID() locationId?: string;
  @IsOptional() @IsUUID() courierAccountId?: string;
  @IsOptional() @IsString() @MaxLength(40) sort?: string;
  @IsOptional() @IsString() @MaxLength(500) cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
}

export class CreatePickupDto {
  @IsUUID() locationId!: string;
  @IsUUID() courierAccountId!: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) pickupDate?: string;
  @IsOptional() @IsString() @MaxLength(32) slot?: string;
}
