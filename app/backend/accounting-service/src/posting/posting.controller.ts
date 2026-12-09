import { ApiTags } from '@nestjs/swagger';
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
} from '@nestjs/common';
import { Response } from 'express';
import { ActorId, OrganisationId } from '../common/organisation-id.decorator';
import { Journal } from '../ledger/entities/journal.entity';
import {
  CreatePostingRuleDto,
  EventEnvelopeDto,
  IgnoreExceptionDto,
  ListExceptionsQuery,
  ListRulesQuery,
  ReplayExceptionDto,
  SimulateDto,
} from './posting.dto';
import { PostingException, PostingRule } from './posting.entities';
import { ExceptionPage, IngestResult, PostingService, SimulationResult } from './posting.service';

@ApiTags('Books · Automatic posting')
@Controller('books/posting')
export class PostingController {
  constructor(private readonly posting: PostingService) {}

  /**
   * Receives one domain event (OMS, WMS, Recon). 201 when processed now, 200 for a repeat.
   * Step 3 interlinking will deliver the same envelope through a Bull queue.
   */
  @Post('events')
  async ingest(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Body() event: EventEnvelopeDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<IngestResult> {
    const result = await this.posting.ingest(org, event, actor);
    if (result.outcome === 'duplicate' || result.outcome === 'ignored') response.status(200);
    return result;
  }

  @Get('rules')
  rules(@OrganisationId() org: string, @Query() query: ListRulesQuery): Promise<PostingRule[]> {
    return this.posting.listRules(org, query);
  }

  /** New rule, or the next version of an existing one (same event type and name). */
  @Post('rules')
  createRule(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Body() dto: CreatePostingRuleDto,
  ): Promise<PostingRule> {
    return this.posting.createRule(org, dto, actor);
  }

  @Post('rules/:id/deactivate')
  @HttpCode(200)
  deactivate(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PostingRule> {
    return this.posting.deactivateRule(org, id);
  }

  @Get('rules/:id/journals')
  ruleJournals(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<Journal[]> {
    return this.posting.ruleJournals(org, id);
  }

  @Post('simulate')
  @HttpCode(200)
  simulate(@OrganisationId() org: string, @Body() dto: SimulateDto): Promise<SimulationResult[]> {
    return this.posting.simulate(org, dto);
  }

  @Get('exceptions')
  exceptions(
    @OrganisationId() org: string,
    @Query() query: ListExceptionsQuery,
  ): Promise<ExceptionPage> {
    return this.posting.listExceptions(org, query);
  }

  @Post('exceptions/:id/replay')
  @HttpCode(200)
  replay(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReplayExceptionDto,
  ): Promise<IngestResult> {
    return this.posting.replay(org, id, actor, dto.postingDate);
  }

  @Post('exceptions/:id/ignore')
  @HttpCode(200)
  ignore(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: IgnoreExceptionDto,
  ): Promise<PostingException> {
    return this.posting.ignore(org, id, actor, dto.reason);
  }
}
