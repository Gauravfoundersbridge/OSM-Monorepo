import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { RequirePermission } from '../common/decorators/access.decorators';
import { RequestCtx } from '../common/decorators/ctx.decorator';
import { Ctx } from '../common/request-context';
import { OmsEventsService } from './oms-events.service';
import {
  AssignPicklistDto,
  CancelWaveDto,
  ConfirmPickDto,
  CreatePickStrategyDto,
  CreateTotesDto,
  CreateWaveRuleDto,
  ListCountTasksQuery,
  ListPicklistsQuery,
  ListReadyQuery,
  ListRulesQuery,
  ListTotesQuery,
  ListWavesQuery,
  OmsEventDto,
  PicklistTotesDto,
  ReturnToOmsDto,
  ShortPickDto,
  StubOrdersDto,
  UpdatePickStrategyDto,
  UpdateWaveRuleDto,
  WaveRequestDto,
} from './outbound.dto';
import { OutboundSetupService } from './outbound-setup.service';
import { PickingService } from './picking.service';
import { ReadyService } from './ready.service';
import { WavesService } from './waves.service';

/** P7 outbound I (task.md §8.4): ready list, wave rules, waves, pick lists, picking. */
@Controller('wms')
export class OutboundController {
  constructor(
    private readonly ready: ReadyService,
    private readonly waves: WavesService,
    private readonly picking: PickingService,
    private readonly setup: OutboundSetupService,
    private readonly oms: OmsEventsService,
  ) {}

  // ---------------------------------------------------------------- ready to pick
  @Get('outbound/ready')
  @RequirePermission('wms.read')
  listReady(@RequestCtx() ctx: Ctx, @Query() q: ListReadyQuery) {
    return this.ready.list(ctx, q);
  }

  @Get('outbound/ready/:orderId')
  @RequirePermission('wms.read')
  getReady(@RequestCtx() ctx: Ctx, @Param('orderId') orderId: string) {
    return this.ready.get(ctx, orderId);
  }

  @Post('outbound/ready/:orderId/return-to-oms')
  @RequirePermission('wms.waves.manage')
  returnToOms(
    @RequestCtx() ctx: Ctx,
    @Param('orderId') orderId: string,
    @Body() dto: ReturnToOmsDto,
  ) {
    return this.ready.returnToOms(ctx, orderId, dto);
  }

  // ---------------------------------------------------------------- rules and totes
  @Get('rules/wave')
  @RequirePermission('wms.read')
  listWaveRules(@RequestCtx() ctx: Ctx, @Query() q: ListRulesQuery) {
    return this.setup.listRules(ctx, 'wave_rules', q);
  }

  @Post('rules/wave')
  @RequirePermission('wms.setup.manage')
  createWaveRule(@RequestCtx() ctx: Ctx, @Body() dto: CreateWaveRuleDto) {
    return this.setup.createRule(ctx, 'wave_rules', dto);
  }

  @Patch('rules/wave/:id')
  @RequirePermission('wms.setup.manage')
  updateWaveRule(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateWaveRuleDto,
  ) {
    return this.setup.updateRule(ctx, 'wave_rules', id, dto);
  }

  @Get('rules/pick')
  @RequirePermission('wms.read')
  listPickStrategies(@RequestCtx() ctx: Ctx, @Query() q: ListRulesQuery) {
    return this.setup.listRules(ctx, 'pick_strategies', q);
  }

  @Post('rules/pick')
  @RequirePermission('wms.setup.manage')
  createPickStrategy(@RequestCtx() ctx: Ctx, @Body() dto: CreatePickStrategyDto) {
    return this.setup.createRule(ctx, 'pick_strategies', dto);
  }

  @Patch('rules/pick/:id')
  @RequirePermission('wms.setup.manage')
  updatePickStrategy(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePickStrategyDto,
  ) {
    return this.setup.updateRule(ctx, 'pick_strategies', id, dto);
  }

  @Get('totes')
  @RequirePermission('wms.read')
  listTotes(@RequestCtx() ctx: Ctx, @Query() q: ListTotesQuery) {
    return this.setup.listTotes(ctx, q);
  }

  @Post('totes')
  @RequirePermission('wms.setup.manage')
  createTotes(@RequestCtx() ctx: Ctx, @Body() dto: CreateTotesDto) {
    return this.setup.createTotes(ctx, dto);
  }

  // ---------------------------------------------------------------- waves
  @Get('waves')
  @RequirePermission('wms.read')
  listWaves(@RequestCtx() ctx: Ctx, @Query() q: ListWavesQuery) {
    return this.waves.list(ctx, q);
  }

  @Post('waves/preview')
  @RequirePermission('wms.waves.manage')
  previewWave(@RequestCtx() ctx: Ctx, @Body() dto: WaveRequestDto) {
    return this.waves.preview(ctx, dto);
  }

  @Post('waves')
  @RequirePermission('wms.waves.manage')
  createWave(@RequestCtx() ctx: Ctx, @Body() dto: WaveRequestDto) {
    return this.waves.create(ctx, dto);
  }

  @Get('waves/:id')
  @RequirePermission('wms.read')
  getWave(@RequestCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string) {
    return this.waves.get(ctx, id);
  }

  @Post('waves/:id/release')
  @RequirePermission('wms.waves.manage')
  releaseWave(@RequestCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string) {
    return this.waves.release(ctx, id);
  }

  @Post('waves/:id/cancel')
  @RequirePermission('wms.waves.manage')
  cancelWave(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CancelWaveDto,
  ) {
    return this.waves.cancel(ctx, id, dto);
  }

  // ---------------------------------------------------------------- pick lists
  @Get('picklists')
  @RequirePermission('wms.read')
  listPicklists(@RequestCtx() ctx: Ctx, @Query() q: ListPicklistsQuery) {
    return this.picking.list(ctx, q);
  }

  @Get('picklists/:id')
  @RequirePermission('wms.read')
  getPicklist(@RequestCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string) {
    return this.picking.get(ctx, id);
  }

  @Get('picklists/:id/next')
  @RequirePermission('wms.read')
  nextBin(@RequestCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string) {
    return this.picking.next(ctx, id);
  }

  @Post('picklists/:id/assign')
  @RequirePermission('wms.picking.assign')
  assignPicklist(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignPicklistDto,
  ) {
    return this.picking.assign(ctx, id, dto);
  }

  @Post('picklists/:id/claim')
  @RequirePermission('wms.picking.execute')
  claimPicklist(@RequestCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string) {
    return this.picking.assign(ctx, id, {});
  }

  @Post('picklists/:id/totes')
  @RequirePermission('wms.picking.execute')
  setTotes(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PicklistTotesDto,
  ) {
    return this.picking.setTotes(ctx, id, dto);
  }

  @Post('picklists/:id/confirm')
  @RequirePermission('wms.picking.execute')
  confirmPick(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ConfirmPickDto,
  ) {
    return this.picking.confirm(ctx, id, dto);
  }

  @Get('picklists/:id/lines/:lineId/alternatives')
  @RequirePermission('wms.read')
  alternatives(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('lineId', ParseUUIDPipe) lineId: string,
  ) {
    return this.picking.alternatives(ctx, id, lineId);
  }

  @Post('picklists/:id/lines/:lineId/short')
  @RequirePermission('wms.picking.execute')
  shortPick(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('lineId', ParseUUIDPipe) lineId: string,
    @Body() dto: ShortPickDto,
  ) {
    return this.picking.short(ctx, id, lineId, dto);
  }

  @Post('picklists/:id/lines/:lineId/skip')
  @RequirePermission('wms.picking.execute')
  skipLine(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('lineId', ParseUUIDPipe) lineId: string,
  ) {
    return this.picking.skip(ctx, id, lineId);
  }

  @Get('count-tasks')
  @RequirePermission('wms.read')
  listCountTasks(@RequestCtx() ctx: Ctx, @Query() q: ListCountTasksQuery) {
    return this.picking.listCountTasks(ctx, q);
  }

  // ---------------------------------------------------------------- OMS stub (P7-INT-01)
  /** Accepts an OMS order event (allocated / deallocated / cancelled / updated). */
  @Post('integrations/oms/events')
  @RequirePermission('wms.setup.manage')
  omsEvent(@RequestCtx() ctx: Ctx, @Body() dto: OmsEventDto) {
    return this.oms.receive(ctx, dto);
  }

  /** Stub generator: reserves stock and emits `oms.order.allocated` for N orders. */
  @Post('integrations/oms/stub-orders')
  @RequirePermission('wms.setup.manage')
  stubOrders(@RequestCtx() ctx: Ctx, @Body() dto: StubOrdersDto) {
    return this.oms.stubOrders(ctx, dto);
  }
}
