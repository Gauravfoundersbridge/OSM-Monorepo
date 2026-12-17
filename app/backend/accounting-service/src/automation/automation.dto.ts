import { ArrayMaxSize, IsArray, IsIn, IsOptional, IsString, IsUUID } from 'class-validator';

export class EntityQuery {
  @IsUUID() entityId!: string;
}

export class InstallDefaultsDto {
  @IsUUID() entityId!: string;
  /** Only these rules; all missing defaults when left out. */
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) keys?: string[];
}

export class PostingSettingsDto {
  @IsUUID() entityId!: string;
  @IsOptional() @IsIn(['dispatch', 'delivery']) revenueRecognition?: 'dispatch' | 'delivery';
  @IsOptional() @IsIn(['income', 'reverse_expense']) recoveryPosting?: 'income' | 'reverse_expense';
}
