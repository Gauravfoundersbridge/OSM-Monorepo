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
import { RequirePermission } from '../../common/decorators/access.decorators';
import { RequestCtx } from '../../common/decorators/ctx.decorator';
import { Ctx } from '../../common/request-context';
import { AdjustmentsService } from './adjustments.service';
import { BatchControlService } from './batch-control.service';
import { HoldsService } from './holds.service';
import { MovesService } from './moves.service';
import {
  AdjustmentDecisionDto,
  BatchActionDto,
  CancelMoveDto,
  CreateAdjustmentDto,
  CreateHoldDto,
  CreateMoveDto,
  CreateReplenishmentRuleDto,
  ExecuteMoveDto,
  GenerateReplenishmentDto,
  ListAdjustmentsQuery,
  ListHoldsQuery,
  ListMovesQuery,
  ListRulesQuery,
  ReleaseHoldDto,
  SweepDto,
  UpdateAdjustmentDto,
  UpdateReplenishmentRuleDto,
} from './operations.dto';
import { ReplenishmentService } from './replenishment.service';

/** P4 inventory operations (task.md §8.2): holds, adjustments, moves, replenishment, batches. */
@Controller('wms')
export class OperationsController {
  constructor(
    private readonly holds: HoldsService,
    private readonly adjustments: AdjustmentsService,
    private readonly moves: MovesService,
    private readonly replenishment: ReplenishmentService,
    private readonly batches: BatchControlService,
  ) {}

  // ---------------------------------------------------------------- holds
  @Get('holds')
  @RequirePermission('wms.read')
  listHolds(@RequestCtx() ctx: Ctx, @Query() q: ListHoldsQuery) {
    return this.holds.list(ctx, q);
  }

  @Post('holds')
  @RequirePermission('wms.stock.hold')
  placeHold(@RequestCtx() ctx: Ctx, @Body() dto: CreateHoldDto) {
    return this.holds.place(ctx, dto);
  }

  @Post('holds/:id/release')
  @RequirePermission('wms.stock.hold')
  releaseHold(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReleaseHoldDto,
  ) {
    return this.holds.release(ctx, id, dto.reason);
  }

  // ---------------------------------------------------------------- adjustments
  @Get('adjustments')
  @RequirePermission('wms.read')
  listAdjustments(@RequestCtx() ctx: Ctx, @Query() q: ListAdjustmentsQuery) {
    return this.adjustments.list(ctx, q);
  }

  @Get('adjustments/:id')
  @RequirePermission('wms.read')
  getAdjustment(@RequestCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string) {
    return this.adjustments.get(ctx, id);
  }

  @Post('adjustments')
  @RequirePermission('wms.stock.adjust')
  createAdjustment(@RequestCtx() ctx: Ctx, @Body() dto: CreateAdjustmentDto) {
    return this.adjustments.create(ctx, dto);
  }

  @Put('adjustments/:id')
  @RequirePermission('wms.stock.adjust')
  updateAdjustment(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAdjustmentDto,
  ) {
    return this.adjustments.update(ctx, id, dto);
  }

  @Post('adjustments/:id/submit')
  @RequirePermission('wms.stock.adjust')
  submitAdjustment(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdjustmentDecisionDto,
  ) {
    return this.adjustments.submit(ctx, id, dto.version);
  }

  @Post('adjustments/:id/approve')
  @RequirePermission('wms.stock.approve_adjustment')
  approveAdjustment(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdjustmentDecisionDto,
  ) {
    return this.adjustments.approve(ctx, id, dto.note);
  }

  @Post('adjustments/:id/reject')
  @RequirePermission('wms.stock.approve_adjustment')
  rejectAdjustment(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdjustmentDecisionDto,
  ) {
    return this.adjustments.reject(ctx, id, dto.note);
  }

  @Post('adjustments/:id/post')
  @RequirePermission('wms.stock.adjust')
  postAdjustment(@RequestCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string) {
    return this.adjustments.post(ctx, id);
  }

  @Post('adjustments/:id/cancel')
  @RequirePermission('wms.stock.adjust')
  cancelAdjustment(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdjustmentDecisionDto,
  ) {
    return this.adjustments.cancel(ctx, id, dto.note);
  }

  // ---------------------------------------------------------------- moves
  @Get('moves')
  @RequirePermission('wms.read')
  listMoves(@RequestCtx() ctx: Ctx, @Query() q: ListMovesQuery) {
    return this.moves.list(ctx, q);
  }

  @Post('moves')
  @RequirePermission('wms.stock.move')
  createMove(@RequestCtx() ctx: Ctx, @Body() dto: CreateMoveDto) {
    return this.moves.create(ctx, dto);
  }

  @Post('moves/:id/execute')
  @RequirePermission('wms.stock.move')
  executeMove(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ExecuteMoveDto,
  ) {
    return this.moves.execute(ctx, id, dto);
  }

  @Post('moves/:id/cancel')
  @RequirePermission('wms.stock.move')
  cancelMove(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CancelMoveDto,
  ) {
    return this.moves.cancel(ctx, id, dto.reason);
  }

  // ---------------------------------------------------------------- replenishment
  @Get('replenishment')
  @RequirePermission('wms.read')
  listReplenishment(@RequestCtx() ctx: Ctx, @Query() q: ListMovesQuery) {
    return this.moves.list(ctx, { ...q, kind: 'replenishment' });
  }

  @Post('replenishment/generate')
  @RequirePermission('wms.stock.move')
  generate(@RequestCtx() ctx: Ctx, @Body() dto: GenerateReplenishmentDto) {
    return this.replenishment.generate(ctx, dto.locationId);
  }

  @Get('replenishment/rules')
  @RequirePermission('wms.read')
  listRules(@RequestCtx() ctx: Ctx, @Query() q: ListRulesQuery) {
    return this.replenishment.listRules(ctx, q);
  }

  @Post('replenishment/rules')
  @RequirePermission('wms.setup.manage')
  createRule(@RequestCtx() ctx: Ctx, @Body() dto: CreateReplenishmentRuleDto) {
    return this.replenishment.createRule(ctx, dto);
  }

  @Patch('replenishment/rules/:id')
  @RequirePermission('wms.setup.manage')
  updateRule(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateReplenishmentRuleDto,
  ) {
    return this.replenishment.updateRule(ctx, id, dto);
  }

  // ---------------------------------------------------------------- batch control
  @Patch('batches/:id')
  @RequirePermission('wms.batches.block')
  batchAction(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: BatchActionDto,
  ) {
    return this.batches.act(ctx, id, dto);
  }

  @Post('batches/sweep')
  @RequirePermission('wms.batches.block')
  sweep(@RequestCtx() ctx: Ctx, @Body() dto: SweepDto) {
    return this.batches.sweep(ctx.organisationId, dto.batchIds, ctx);
  }
}
