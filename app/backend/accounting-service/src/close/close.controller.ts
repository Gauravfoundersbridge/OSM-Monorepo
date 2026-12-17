import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ActorId, OrganisationId } from '../common/organisation-id.decorator';
import { EntityQuery, NotesDto, ReasonDto, TieOutQuery, UpdateItemDto } from './close.dto';
import { ChecklistView, CloseService } from './close.service';
import { OpenItem, TieOutReport, TieOutsService } from './tie-outs.service';

@ApiTags('Books · Period close')
@Controller('books/close')
export class CloseController {
  constructor(
    private readonly close: CloseService,
    private readonly tieOuts: TieOutsService,
  ) {}

  /** Control account tie-outs as of a date (Spec 3 §8.3, §16). */
  @Get('tie-outs')
  report(@OrganisationId() org: string, @Query() q: TieOutQuery): Promise<TieOutReport> {
    return this.tieOuts.report(org, q.entityId, q.asOf);
  }

  @Get('tie-outs/:accountId/items')
  items(
    @OrganisationId() org: string,
    @Param('accountId', ParseUUIDPipe) accountId: string,
    @Query() q: TieOutQuery,
  ): Promise<OpenItem[]> {
    return this.tieOuts.items(org, q.entityId, accountId, q.asOf);
  }

  /** The months of the company with their status and checklist progress. */
  @Get('periods')
  overview(@OrganisationId() org: string, @Query() q: EntityQuery) {
    return this.close.overview(org, q.entityId);
  }

  @Get('periods/:periodId')
  checklist(
    @OrganisationId() org: string,
    @Param('periodId', ParseUUIDPipe) periodId: string,
  ): Promise<ChecklistView> {
    return this.close.checklist(org, periodId);
  }

  @Patch('periods/:periodId/items/:key')
  updateItem(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('periodId', ParseUUIDPipe) periodId: string,
    @Param('key') key: string,
    @Body() dto: UpdateItemDto,
  ): Promise<ChecklistView> {
    return this.close.updateItem(org, periodId, key, dto, actor);
  }

  @Put('periods/:periodId/notes')
  notes(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('periodId', ParseUUIDPipe) periodId: string,
    @Body() dto: NotesDto,
  ): Promise<ChecklistView> {
    return this.close.saveNotes(org, periodId, dto.notes ?? null, actor);
  }

  @Post('periods/:periodId/soft-close')
  softClose(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('periodId', ParseUUIDPipe) periodId: string,
  ): Promise<ChecklistView> {
    return this.close.softClose(org, periodId, actor);
  }

  @Post('periods/:periodId/lock')
  lock(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('periodId', ParseUUIDPipe) periodId: string,
    @Body() dto: ReasonDto,
  ): Promise<ChecklistView> {
    return this.close.lock(org, periodId, actor, dto.reason);
  }

  @Post('periods/:periodId/reopen')
  reopen(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('periodId', ParseUUIDPipe) periodId: string,
    @Body() dto: ReasonDto,
  ): Promise<ChecklistView> {
    return this.close.reopen(org, periodId, actor, dto.reason ?? '');
  }
}
