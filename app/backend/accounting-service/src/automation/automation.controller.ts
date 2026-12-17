import { Body, Controller, Get, Param, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ActorId, OrganisationId } from '../common/organisation-id.decorator';
import { EventEnvelope } from '../posting/template';
import { IngestResult } from '../posting/posting.service';
import { AutomationService, Catalogue, PostingSettings } from './automation.service';
import { EntityQuery, InstallDefaultsDto, PostingSettingsDto } from './automation.dto';

@ApiTags('Books · Automatic posting')
@Controller('books/automation')
export class AutomationController {
  constructor(private readonly automation: AutomationService) {}

  /** Spec 3 §9 defaults with what this company has installed, plus the built-in documents. */
  @Get('defaults')
  catalogue(@OrganisationId() org: string, @Query() q: EntityQuery): Promise<Catalogue> {
    return this.automation.catalogue(org, q.entityId);
  }

  @Post('defaults/install')
  install(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Body() dto: InstallDefaultsDto,
  ): Promise<{ installed: string[] }> {
    return this.automation.install(org, dto.entityId, actor, dto.keys);
  }

  @Get('defaults/:key/sample')
  sample(
    @OrganisationId() org: string,
    @Param('key') key: string,
    @Query() q: EntityQuery,
  ): Promise<EventEnvelope> {
    return this.automation.sample(org, q.entityId, key);
  }

  /** Sends the sample through the engine (test companies only; refused in production). */
  @Post('defaults/:key/send-sample')
  sendSample(
    @OrganisationId() org: string,
    @Param('key') key: string,
    @Body() dto: EntityQuery,
  ): Promise<IngestResult> {
    return this.automation.sendSample(org, dto.entityId, key);
  }

  @Get('settings')
  settings(@OrganisationId() org: string, @Query() q: EntityQuery): Promise<PostingSettings> {
    return this.automation.settings(org, q.entityId);
  }

  @Put('settings')
  saveSettings(
    @OrganisationId() org: string,
    @Body() dto: PostingSettingsDto,
  ): Promise<PostingSettings> {
    return this.automation.saveSettings(org, dto.entityId, dto);
  }
}
