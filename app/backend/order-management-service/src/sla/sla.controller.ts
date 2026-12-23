import { PermissionArea } from '../auth-scopes/require-permission.decorator';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseArrayPipe,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { Actor } from '../common/actor.decorator';
import { ListResult } from '../common/list';
import { OrganisationId } from '../common/organisation-id.decorator';
import type { ChangeActor } from '../orders/status/order-status';
import {
  ListBreachesQuery,
  LocationCalendarDto,
  LocationCutoffInputDto,
  ResolveBreachDto,
  SlaDefinitionInputDto,
  SlaSummaryQuery,
} from './dto/sla.dto';
import { slaBreachReasonCatalogue } from './sla-breach-reasons';
import {
  LocationCalendarView,
  LocationCutoffView,
  SlaConfigService,
  SlaDefinitionView,
} from './sla-config.service';
import { SlaRecomputeResult, SlaRecomputeService } from './sla-recompute.service';
import { SlaBreachView, SlaService, SlaSummary } from './sla.service';

/** SLA definitions per channel / location / kind (Build Spec 1 §8.8 SLA, §9). */
@PermissionArea('oms.settings.read', 'oms.settings.manage')
@Controller('sla-definitions')
export class SlaDefinitionsController {
  constructor(private readonly config: SlaConfigService) {}

  @Get()
  list(@OrganisationId() organisationId: string): Promise<SlaDefinitionView[]> {
    return this.config.listDefinitions(organisationId);
  }

  /** Replaces the whole set: `[{ channel?, locationId?, kind, hours, businessHoursOnly }]`. */
  @Put()
  replace(
    @OrganisationId() organisationId: string,
    @Body(new ParseArrayPipe({ items: SlaDefinitionInputDto, whitelist: true }))
    rows: SlaDefinitionInputDto[],
    @Actor() actor: ChangeActor,
  ): Promise<SlaDefinitionView[]> {
    return this.config.replaceDefinitions(organisationId, rows, actor.by ?? null);
  }
}

/** Location calendar and pickup cut-offs (Phase 5; OMS owns locations until WMS does). */
@PermissionArea('oms.settings.read', 'oms.settings.manage')
@Controller('locations')
export class LocationSlaController {
  constructor(private readonly config: SlaConfigService) {}

  @Get(':id/calendar')
  calendar(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<LocationCalendarView> {
    return this.config.getCalendar(organisationId, id);
  }

  @Put(':id/calendar')
  putCalendar(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: LocationCalendarDto,
    @Actor() actor: ChangeActor,
  ): Promise<LocationCalendarView> {
    return this.config.putCalendar(organisationId, id, dto, actor.by ?? null);
  }

  @Get(':id/cutoffs')
  cutoffs(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<LocationCutoffView[]> {
    return this.config.listCutoffs(organisationId, id);
  }

  /** Replaces the location's cut-offs: `[{ courierAccountId?, cutoffTime, days }]`. */
  @Put(':id/cutoffs')
  putCutoffs(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ParseArrayPipe({ items: LocationCutoffInputDto, whitelist: true }))
    rows: LocationCutoffInputDto[],
  ): Promise<LocationCutoffView[]> {
    return this.config.replaceCutoffs(organisationId, id, rows);
  }
}

/** Breaches desk and SLA dashboard (Build Spec 1 §10, §15 SLA performance). */
@PermissionArea('oms.orders.read', 'oms.orders.edit')
@Controller('sla')
export class SlaController {
  constructor(
    private readonly sla: SlaService,
    private readonly recompute: SlaRecomputeService,
  ) {}

  @Get('breaches')
  breaches(
    @OrganisationId() organisationId: string,
    @Query() query: ListBreachesQuery,
  ): Promise<ListResult<SlaBreachView>> {
    return this.sla.listBreaches(organisationId, query);
  }

  @Post('breaches/:id/resolve')
  @HttpCode(200)
  resolve(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResolveBreachDto,
    @Actor() actor: ChangeActor,
  ): Promise<SlaBreachView> {
    return this.sla.resolveBreach(organisationId, id, dto, actor.by ?? null);
  }

  /** Reasons catalogue `sla_breach` for the resolve dialog. */
  @Get('reasons')
  reasons(): { code: string; label: string }[] {
    return slaBreachReasonCatalogue();
  }

  @Get('summary')
  summary(
    @OrganisationId() organisationId: string,
    @Query() query: SlaSummaryQuery,
  ): Promise<SlaSummary> {
    return this.sla.summary(organisationId, query);
  }

  /**
   * Restamps every open order (after calendar, cut-off or definition changes) and evaluates
   * breaches for the organisation now instead of waiting for the 5-minute job.
   */
  @Post('recompute')
  @HttpCode(200)
  recomputeAll(@OrganisationId() organisationId: string): Promise<SlaRecomputeResult> {
    return this.recompute.run(organisationId);
  }
}
