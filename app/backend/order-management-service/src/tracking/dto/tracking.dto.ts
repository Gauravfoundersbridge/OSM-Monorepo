import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import {
  NOTIFICATION_CHANNELS,
  NOTIFICATION_STATUSES,
  NOTIFICATION_TRIGGERS,
} from '../../shipments/entities/tracking.entity';
import { NDR_REASONS } from '../status-maps/ndr-reasons';
import { SIMULATABLE } from '../simulator/scan-script';
import { BOARD_TABS } from '../tracking.service';

export class TrackingBoardQueryDto {
  @IsOptional() @IsIn(BOARD_TABS) tab?: string;
  @IsOptional() @IsUUID() courierAccountId?: string;
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  @IsOptional() @IsString() cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
}

export class NotificationListQueryDto {
  @IsOptional() @IsIn(NOTIFICATION_TRIGGERS) trigger?: string;
  @IsOptional() @IsIn(NOTIFICATION_CHANNELS) channel?: string;
  @IsOptional() @IsIn(NOTIFICATION_STATUSES) status?: string;
  @IsOptional() @IsUUID() shipmentId?: string;
  @IsOptional() @IsString() cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
}

export class SimulateDto {
  @IsIn(SIMULATABLE) to!: string;
  @IsOptional() @IsIn(NDR_REASONS) ndrReason?: string;
  @IsOptional() @IsString() @MaxLength(120) receiverName?: string;
}
