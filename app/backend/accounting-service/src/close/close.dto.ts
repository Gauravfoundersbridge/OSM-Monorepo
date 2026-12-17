import { IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';

export class EntityQuery {
  @IsUUID() entityId!: string;
}

export class TieOutQuery {
  @IsUUID() entityId!: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) asOf!: string;
}

export class UpdateItemDto {
  @IsOptional() @IsIn(['open', 'done', 'not_applicable']) status?:
    'open' | 'done' | 'not_applicable';
  @IsOptional() @IsString() @MaxLength(128) owner?: string | null;
  @IsOptional() @IsString() @MaxLength(4000) note?: string | null;
}

export class NotesDto {
  @IsOptional() @IsString() @MaxLength(8000) notes?: string | null;
}

export class ReasonDto {
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}
