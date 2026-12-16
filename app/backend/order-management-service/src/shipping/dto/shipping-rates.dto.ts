import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsUUID,
  Matches,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';
import { COURIER_MODES } from '../../couriers/providers';

const PINCODE = /^[1-9][0-9]{5}$/;
const PINCODE_MESSAGE = 'must be a 6-digit pincode that does not start with 0';

/** `POST /v1/shipping/rates` (§8.5 rate calculator, §10 expected shipping cost). */
export class ShippingRatesDto {
  /** Origin pincode, or give `shipFromLocationId` and its pincode is used. */
  @ValidateIf((o: ShippingRatesDto) => !o.shipFromLocationId || o.fromPincode !== undefined)
  @Matches(PINCODE, { message: `fromPincode ${PINCODE_MESSAGE} (or send shipFromLocationId)` })
  fromPincode?: string;
  @IsOptional() @IsUUID() shipFromLocationId?: string;
  @Matches(PINCODE, { message: `toPincode ${PINCODE_MESSAGE}` }) toPincode!: string;
  @IsInt() @Min(1) @Max(1_000_000) weightG!: number;
  @IsOptional() @IsInt() @Min(1) @Max(1000) lengthCm?: number;
  @IsOptional() @IsInt() @Min(1) @Max(1000) widthCm?: number;
  @IsOptional() @IsInt() @Min(1) @Max(1000) heightCm?: number;
  @IsIn(['cod', 'prepaid']) paymentMode!: 'cod' | 'prepaid';
  @IsOptional() @IsInt() @Min(0) @Max(10_000_000_000) codAmountPaise?: number;
  @IsOptional() @IsIn(COURIER_MODES) mode?: string;
  @IsOptional() @IsBoolean() reverse?: boolean;
}
