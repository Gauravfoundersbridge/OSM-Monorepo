import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ActorId, OrganisationId } from '../common/organisation-id.decorator';
import { CURRENCIES } from './fx-rules';
import {
  EntityOnlyQuery,
  ListRatesQuery,
  RevaluationQuery,
  RunRevaluationDto,
  SaveRateDto,
  UndoRevaluationDto,
} from './fx.dto';
import { ExchangeRate, FxRevaluation, FxRevaluationLine } from './fx.entities';
import { FxService, RevaluationPreview } from './fx.service';

@ApiTags('Books · Foreign currency')
@Controller('books/fx')
export class FxController {
  constructor(private readonly fx: FxService) {}

  @Get('currencies')
  currencies(): Array<{ code: string; name: string; symbol: string }> {
    return Object.entries(CURRENCIES).map(([code, c]) => ({ code, ...c }));
  }

  @Get('rates')
  rates(@OrganisationId() org: string, @Query() q: ListRatesQuery): Promise<ExchangeRate[]> {
    return this.fx.listRates(org, q.currency);
  }

  @Put('rates')
  saveRate(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Body() dto: SaveRateDto,
  ): Promise<ExchangeRate> {
    return this.fx.saveRate(org, dto, actor);
  }

  @Delete('rates/:id')
  @HttpCode(204)
  deleteRate(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.fx.deleteRate(org, id);
  }

  @Get('revaluations')
  revaluations(
    @OrganisationId() org: string,
    @Query() q: EntityOnlyQuery,
  ): Promise<FxRevaluation[]> {
    return this.fx.listRevaluations(org, q.entityId);
  }

  /** What a revaluation on `asOf` would post, with the rates it would use. */
  @Get('revaluations/preview')
  preview(
    @OrganisationId() org: string,
    @Query() q: RevaluationQuery,
  ): Promise<RevaluationPreview> {
    return this.fx.preview(org, q.entityId, q.asOf);
  }

  @Post('revaluations/preview')
  @HttpCode(200)
  previewWithRates(
    @OrganisationId() org: string,
    @Body() dto: RunRevaluationDto,
  ): Promise<RevaluationPreview> {
    return this.fx.preview(org, dto.entityId, dto.asOf, dto.rates);
  }

  @Post('revaluations')
  run(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Body() dto: RunRevaluationDto,
  ): Promise<FxRevaluation> {
    return this.fx.runRevaluation(org, dto.entityId, dto.asOf, dto.rates ?? {}, actor);
  }

  @Get('revaluations/:id/lines')
  lines(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<FxRevaluationLine[]> {
    return this.fx.revaluationLines(org, id);
  }

  @Post('revaluations/:id/undo')
  undo(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UndoRevaluationDto,
  ): Promise<FxRevaluation> {
    return this.fx.undoRevaluation(org, id, dto.reason, actor);
  }
}
