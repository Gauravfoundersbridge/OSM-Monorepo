import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';

/** Order transitions exposed to the desk (§11 POST /orders/{id}/confirm, /hold, …). */
export const ORDER_TRANSITION_ACTIONS = [
  'confirm',
  'hold',
  'release',
  'cancel',
  'complete',
] as const;
export type OrderTransitionAction = (typeof ORDER_TRANSITION_ACTIONS)[number];

export const MAX_BULK_IDS = 1000;

export class TransitionOrderDto {
  /** Required for hold (HOLD_REASONS) and cancel (CANCEL_REASONS); checked per action. */
  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9_]{1,64}$/, { message: 'reasonCode must be a reason code from the list' })
  reasonCode?: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
  /** Optimistic lock: the version the user saw; 409 when the order changed since. */
  @IsOptional() @IsInt() @Min(1) version?: number;
}

export class BulkTransitionDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_BULK_IDS)
  @IsUUID('all', { each: true })
  ids!: string[];
  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9_]{1,64}$/, { message: 'reasonCode must be a reason code from the list' })
  reasonCode?: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}
