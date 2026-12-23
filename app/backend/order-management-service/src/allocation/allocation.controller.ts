import { PermissionArea, RequirePermission } from '../auth-scopes/require-permission.decorator';
import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseArrayPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { Actor } from '../common/actor.decorator';
import { OrganisationId } from '../common/organisation-id.decorator';
import type { ChangeActor } from '../orders/status/order-status';
import { AllocationOptions } from './allocation-planner';
import { AllocationRulesService, RuleView, SimulationResult } from './allocation-rules.service';
import {
  AllocateResult,
  AllocationRecord,
  AllocationService,
  BULK_ALLOCATION_ACTIONS,
  BulkAllocationAction,
  SplitResult,
} from './allocation.service';
import { CourierPerformanceRow, CourierPerformanceService } from './courier-performance.service';
import {
  AllocateDto,
  AssignCourierDto,
  BulkAllocationDto,
  ChangeShipFromDto,
  ChannelRuleDto,
  CourierPerformanceQuery,
  ReasonDto,
  ReorderRulesDto,
  RuleInputDto,
  RulePatchDto,
  ShortPickDto,
  SimulateRulesDto,
  SplitDto,
  StockStubDto,
} from './dto/allocation.dto';
import { ChannelRuleView, StockStubRow, StockStubService } from './stock-stub.service';

const ID = ':id';
const uuid = new ParseUUIDPipe();

/** Order-level allocation (Build Spec 1 §6.1, §11; design note 06). */
@PermissionArea('oms.orders.read', 'oms.orders.allocate')
@Controller('orders')
export class OrderAllocationController {
  constructor(private readonly allocation: AllocationService) {}

  /** Bulk allocate / allocate to location / assign courier (§5.1, addendum A1). */
  @Post(`bulk/:action(${BULK_ALLOCATION_ACTIONS.join('|')})`)
  @HttpCode(200)
  bulk(
    @OrganisationId() organisationId: string,
    @Param('action') action: BulkAllocationAction,
    @Body() dto: BulkAllocationDto,
    @Actor() actor: ChangeActor,
  ) {
    return this.allocation.bulk(organisationId, action, dto, actor);
  }

  @Get(`${ID}/allocation/options`)
  options(
    @OrganisationId() organisationId: string,
    @Param('id', uuid) id: string,
  ): Promise<AllocationOptions> {
    return this.allocation.options(organisationId, id);
  }

  @Get(`${ID}/allocations`)
  log(
    @OrganisationId() organisationId: string,
    @Param('id', uuid) id: string,
  ): Promise<AllocationRecord[]> {
    return this.allocation.log(organisationId, id);
  }

  @Post(`${ID}/allocate`)
  @HttpCode(200)
  allocate(
    @OrganisationId() organisationId: string,
    @Param('id', uuid) id: string,
    @Body() dto: AllocateDto,
    @Actor() actor: ChangeActor,
  ): Promise<AllocateResult> {
    return this.allocation.allocate(organisationId, id, dto, actor);
  }

  @Post(`${ID}/deallocate`)
  @HttpCode(200)
  deallocate(
    @OrganisationId() organisationId: string,
    @Param('id', uuid) id: string,
    @Body() dto: ReasonDto,
    @Actor() actor: ChangeActor,
  ) {
    return this.allocation.deallocate(organisationId, id, dto.reason, actor);
  }

  @RequirePermission('oms.orders.override_allocation')
  @Post(`${ID}/assign-courier`)
  @HttpCode(200)
  assignCourier(
    @OrganisationId() organisationId: string,
    @Param('id', uuid) id: string,
    @Body() dto: AssignCourierDto,
    @Actor() actor: ChangeActor,
  ): Promise<AllocationRecord> {
    return this.allocation.assignCourier(organisationId, id, dto, actor);
  }

  @RequirePermission('oms.orders.override_allocation')
  @Post(`${ID}/change-ship-from`)
  @HttpCode(200)
  changeShipFrom(
    @OrganisationId() organisationId: string,
    @Param('id', uuid) id: string,
    @Body() dto: ChangeShipFromDto,
    @Actor() actor: ChangeActor,
  ): Promise<AllocationRecord> {
    return this.allocation.changeShipFrom(organisationId, id, dto, actor);
  }

  @RequirePermission('oms.orders.split')
  @Post(`${ID}/split`)
  @HttpCode(200)
  split(
    @OrganisationId() organisationId: string,
    @Param('id', uuid) id: string,
    @Body() dto: SplitDto,
    @Actor() actor: ChangeActor,
  ): Promise<SplitResult> {
    return this.allocation.split(organisationId, id, dto.groups, actor);
  }
}

/** Ordered courier allocation rules (§8.7, §11). `couriers/rules` kept as an alias. */
@PermissionArea('oms.couriers.read', 'oms.rules.manage')
@Controller(['allocation-rules', 'couriers/rules'])
export class AllocationRulesController {
  constructor(private readonly rules: AllocationRulesService) {}

  @Get()
  list(@OrganisationId() organisationId: string): Promise<RuleView[]> {
    return this.rules.list(organisationId);
  }

  @Post()
  create(
    @OrganisationId() organisationId: string,
    @Body() dto: RuleInputDto,
    @Actor() actor: ChangeActor,
  ): Promise<RuleView> {
    return this.rules.create(organisationId, dto, actor.by ?? null);
  }

  /** Declared before `:id` so "order" is not read as an id. */
  @Put('order')
  reorder(
    @OrganisationId() organisationId: string,
    @Body() dto: ReorderRulesDto,
    @Actor() actor: ChangeActor,
  ): Promise<RuleView[]> {
    return this.rules.reorder(organisationId, dto.ids, actor.by ?? null);
  }

  @Post('simulate')
  @HttpCode(200)
  simulate(
    @OrganisationId() organisationId: string,
    @Body() dto: SimulateRulesDto,
  ): Promise<SimulationResult> {
    return this.rules.simulate(organisationId, dto);
  }

  @Patch(ID)
  update(
    @OrganisationId() organisationId: string,
    @Param('id', uuid) id: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body() dto: RulePatchDto,
    @Actor() actor: ChangeActor,
  ): Promise<RuleView> {
    return this.rules.update(organisationId, id, ifMatch?.replace(/"/g, ''), dto, actor.by ?? null);
  }

  @Delete(ID)
  @HttpCode(204)
  async remove(
    @OrganisationId() organisationId: string,
    @Param('id', uuid) id: string,
    @Actor() actor: ChangeActor,
  ): Promise<void> {
    await this.rules.remove(organisationId, id, actor.by ?? null);
  }
}

/** Courier scorecard by courier / lane / mode (§15, addendum A9). */
@PermissionArea('oms.couriers.read', 'oms.rules.manage')
@Controller('courier-performance')
export class CourierPerformanceController {
  constructor(private readonly performance: CourierPerformanceService) {}

  @Get()
  report(
    @OrganisationId() organisationId: string,
    @Query() query: CourierPerformanceQuery,
  ): Promise<CourierPerformanceRow[]> {
    return this.performance.report(organisationId, query);
  }
}

/** WMS stand-in stock (until the WMS stock API lands) and the short-pick dev trigger (A10). */
@PermissionArea('oms.orders.read', 'oms.settings.manage')
@Controller('stock-stub')
export class StockStubController {
  constructor(
    private readonly stock: StockStubService,
    private readonly allocation: AllocationService,
  ) {}

  @Get()
  list(@OrganisationId() organisationId: string): Promise<StockStubRow[]> {
    return this.stock.list(organisationId);
  }

  @Put()
  save(
    @OrganisationId() organisationId: string,
    @Body() dto: StockStubDto,
  ): Promise<StockStubRow[]> {
    return this.stock.save(organisationId, dto.rows);
  }

  @Post('short-pick')
  @HttpCode(200)
  shortPick(
    @OrganisationId() organisationId: string,
    @Body() dto: ShortPickDto,
    @Actor() actor: ChangeActor,
  ) {
    return this.allocation.shortPick(organisationId, dto, actor);
  }
}

/** Channel → location rules per location (§7.6, addendum A5). */
@PermissionArea('oms.settings.read', 'oms.settings.manage')
@Controller('locations')
export class LocationChannelRulesController {
  constructor(private readonly stock: StockStubService) {}

  @Get(`${ID}/channel-rules`)
  get(
    @OrganisationId() organisationId: string,
    @Param('id', uuid) id: string,
  ): Promise<ChannelRuleView[]> {
    return this.stock.channelRulesFor(organisationId, id);
  }

  @Put(`${ID}/channel-rules`)
  put(
    @OrganisationId() organisationId: string,
    @Param('id', uuid) id: string,
    @Body(new ParseArrayPipe({ items: ChannelRuleDto, whitelist: true })) rules: ChannelRuleDto[],
  ): Promise<ChannelRuleView[]> {
    return this.stock.saveChannelRules(organisationId, id, rules);
  }
}
