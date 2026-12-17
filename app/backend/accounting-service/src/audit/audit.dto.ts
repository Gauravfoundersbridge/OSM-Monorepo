import { IsDateString, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class EntityQuery {
  @IsUUID() entityId!: string;
}

export class CreateEngagementDto {
  @IsUUID() entityId!: string;
  @IsString() @MaxLength(120) auditorName!: string;
  @IsOptional() @IsString() @MaxLength(160) firm?: string | null;
  @IsString() @MaxLength(200) email!: string;
  /** Any date in the fiscal year to audit. */
  @IsDateString({ strict: true }) @Matches(DATE) yearContaining!: string;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string | null;
}

export class CreatePackDto {
  @IsUUID() entityId!: string;
  @IsDateString({ strict: true }) @Matches(DATE) yearContaining!: string;
}
