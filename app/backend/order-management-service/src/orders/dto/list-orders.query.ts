import { Type } from 'class-transformer';
import {
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ORDER_STATUSES, OrderStatus, PAYMENT_MODES, PaymentMode } from '../entities/order.enums';
import { ORDER_CHANNELS, OrderChannel } from './create-order.dto';

export class ListOrdersQuery {
  @IsOptional() @IsIn(ORDER_STATUSES) status?: OrderStatus;
  @IsOptional() @IsIn(PAYMENT_MODES) paymentMode?: PaymentMode;
  @IsOptional() @IsIn(ORDER_CHANNELS) channel?: OrderChannel;
  /** Matches order no, channel order id, customer name or phone. */
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 20;
}
