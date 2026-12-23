import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

const EVENT_PATTERN = /^(\*|[a-z_]+(\.[a-z_]+)*(\.\*)?)$/;

/** `events` (web) or `eventTypes` (older name); one of them is required. */
export class CreateWebhookDto {
  @IsString() @MaxLength(500) url!: string;
  @IsOptional() @IsString() @MaxLength(200) description?: string;
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @Matches(EVENT_PATTERN, { each: true, message: 'events must be event names, prefix.* or *' })
  events?: string[];
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @Matches(EVENT_PATTERN, { each: true, message: 'eventTypes must be event names, prefix.* or *' })
  eventTypes?: string[];
}

export class UpdateWebhookDto {
  @IsOptional() @IsString() @MaxLength(500) url?: string;
  @IsOptional() @IsString() @MaxLength(200) description?: string;
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @Matches(EVENT_PATTERN, { each: true, message: 'eventTypes must be event names, prefix.* or *' })
  eventTypes?: string[];
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @Matches(EVENT_PATTERN, { each: true, message: 'events must be event names, prefix.* or *' })
  events?: string[];
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsBoolean() isActive?: boolean;
}
