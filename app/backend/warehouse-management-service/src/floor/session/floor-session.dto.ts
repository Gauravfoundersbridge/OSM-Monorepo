import { IsIn, IsString, Length, Matches } from 'class-validator';
import { WMS_PERMISSIONS } from '@oms/shared-types';

const PIN = /^\d{4,6}$/;
const PIN_MESSAGE = 'pin must be 4-6 digits';

export class FloorLoginDto {
  @IsString() @Length(1, 40) employeeCode!: string;
  @Matches(PIN, { message: PIN_MESSAGE }) pin!: string;
}

export class FloorUnlockDto {
  @Matches(PIN, { message: PIN_MESSAGE }) pin!: string;
}

export class SupervisorPinDto {
  @IsString() @Length(1, 40) employeeCode!: string;
  @Matches(PIN, { message: PIN_MESSAGE }) pin!: string;
  @IsIn(WMS_PERMISSIONS) permission!: string;
}
