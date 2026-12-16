import {
  IsBoolean,
  IsEmail,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

/** PUT /v1/settings/tracking-page — every field optional (partial update). */
export class UpdateTrackingPageSettingsDto {
  @IsOptional()
  @Matches(/^[a-z0-9](?:[a-z0-9-]{1,62}[a-z0-9])?$/, {
    message: 'slug must be 2–64 lowercase letters, digits or hyphens',
  })
  slug?: string;

  @IsOptional() @IsString() @MaxLength(120) brandName?: string;
  @IsOptional() @IsUrl({ require_tld: false }) @MaxLength(500) logoUrl?: string | null;
  @IsOptional()
  @Matches(/^#[0-9a-fA-F]{6}$/, { message: 'primaryColor must be a hex colour like #2563eb' })
  primaryColor?: string;
  @IsOptional() @IsEmail() @MaxLength(160) supportEmail?: string | null;
  @IsOptional() @IsString() @MaxLength(32) supportPhone?: string | null;
  @IsOptional() @IsUrl({ require_tld: false }) @MaxLength(500) helpUrl?: string | null;
  @IsOptional() @IsBoolean() notifyWhatsapp?: boolean;
  @IsOptional() @IsBoolean() notifyEmail?: boolean;
  @IsOptional() @IsBoolean() notifySms?: boolean;
  @IsOptional() @IsInt() @Min(6) @Max(240) stuckAfterHours?: number;
}
