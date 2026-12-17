import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { ActorId, OrganisationId } from '../common/organisation-id.decorator';
import { EntityQuery, ExportQuery, ImportMastersDto, MappingsDto } from './tally.dto';
import { TallyImport } from './tally.entities';
import { TallyService } from './tally.service';

@ApiTags('Books · Tally')
@Controller('books/tally')
export class TallyController {
  constructor(private readonly tally: TallyService) {}

  @Get('imports')
  list(@OrganisationId() org: string, @Query() q: EntityQuery): Promise<TallyImport[]> {
    return this.tally.list(org, q.entityId);
  }

  /** Reads a TallyPrime masters export and suggests where every ledger goes. */
  @Post('imports')
  import(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Body() dto: ImportMastersDto,
  ): Promise<TallyImport> {
    return this.tally.importMasters(org, dto, actor);
  }

  @Get('imports/:id')
  get(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string): Promise<TallyImport> {
    return this.tally.get(org, id);
  }

  @Put('imports/:id/mapping')
  mapping(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MappingsDto,
  ): Promise<TallyImport> {
    return this.tally.saveMapping(org, id, dto.mappings ?? []);
  }

  /** Creates contacts and accounts and an opening-balance draft. */
  @Post('imports/:id/commit')
  commit(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MappingsDto,
  ): Promise<TallyImport> {
    return this.tally.commit(org, id, dto.mappings ?? [], actor);
  }

  /** Tally XML of the period: `kind=masters` (ledgers, import first) or `vouchers`. */
  @Get('export')
  async export(
    @OrganisationId() org: string,
    @Query() q: ExportQuery,
    @Res() res: Response,
  ): Promise<void> {
    const file =
      q.kind === 'masters'
        ? await this.tally.exportMasters(org, q.entityId, q.from, q.to)
        : await this.tally.exportVouchers(org, q.entityId, q.from, q.to);
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.setHeader('X-Record-Count', String(file.count));
    res.send(file.text);
  }
}
