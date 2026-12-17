import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { ActorId, OrganisationId } from '../common/organisation-id.decorator';
import { AuditEngagement, AuditorPack } from './audit.entities';
import { CreateEngagementDto, CreatePackDto, EntityQuery } from './audit.dto';
import { AuditService } from './audit.service';
import { AuditScope, AuditScopeOf } from './auditor.guard';

@ApiTags('Books · Audit')
@Controller('books/audit')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get('engagements')
  engagements(@OrganisationId() org: string, @Query() q: EntityQuery): Promise<AuditEngagement[]> {
    return this.audit.engagements(org, q.entityId);
  }

  @Post('engagements')
  createEngagement(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Body() dto: CreateEngagementDto,
  ): Promise<AuditEngagement> {
    return this.audit.createEngagement(org, dto, actor);
  }

  @Post('engagements/:id/close')
  @HttpCode(200)
  close(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<AuditEngagement> {
    return this.audit.closeEngagement(org, id, actor);
  }

  /** For an auditor: their engagements (whom and which years they may read). */
  @Get('me')
  me(@OrganisationId() org: string, @AuditScopeOf() scope?: AuditScope) {
    return this.audit.me(org, scope);
  }

  @Get('packs')
  packs(
    @OrganisationId() org: string,
    @Query() q: EntityQuery,
    @AuditScopeOf() scope?: AuditScope,
  ): Promise<AuditorPack[]> {
    return this.audit.packs(org, q.entityId, scope);
  }

  @Post('packs')
  build(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Body() dto: CreatePackDto,
  ): Promise<AuditorPack> {
    return this.audit.buildPack(org, dto.entityId, dto.yearContaining, actor);
  }

  @Get('packs/:id')
  pack(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @AuditScopeOf() scope?: AuditScope,
  ): Promise<AuditorPack> {
    return this.audit.pack(org, id, scope);
  }

  @Get('packs/:id/file')
  async file(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
    @AuditScopeOf() scope?: AuditScope,
  ): Promise<StreamableFile> {
    const file = await this.audit.packFile(org, id, scope);
    res.set({
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${file.fileName.replace(/"/g, '')}"`,
      'Cache-Control': 'no-store',
    });
    return new StreamableFile(file.bytes);
  }
}
