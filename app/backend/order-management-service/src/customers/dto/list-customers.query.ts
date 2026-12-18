import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class ListCustomersQuery {
  @IsOptional() @IsString() cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
  /** last_order_at (default, newest first), orders_count, lifetime_value_paise, display_name. */
  @IsOptional() @IsString() @MaxLength(32) sort?: string;
  /** Name contains, or an exact phone/email (matched by hash; never stored raw). */
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @IsString() @MaxLength(64) tag?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) minOrders?: number;
  @IsOptional()
  @Transform(({ value }) => (value === 'true' ? true : value === 'false' ? false : value))
  @IsBoolean()
  hasRto?: boolean;
  @IsOptional()
  @Transform(({ value }) => (value === 'true' ? true : value === 'false' ? false : value))
  @IsBoolean()
  blocked?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) maxOrders?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) minRto?: number;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) lastOrderFrom?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) lastOrderTo?: string;
  @IsOptional() @IsString() @MaxLength(32) channel?: string;
  @IsOptional() @IsString() @MaxLength(100) city?: string;
  @IsOptional() @IsString() @MaxLength(100) state?: string;
}
