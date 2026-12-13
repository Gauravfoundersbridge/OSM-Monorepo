import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common';
import { Response } from 'express';
import { RequirePermission } from '../common/decorators/access.decorators';
import { RequestCtx } from '../common/decorators/ctx.decorator';
import { Ctx } from '../common/request-context';
import { InventoryQueryService } from './inventory-query.service';
import { InvariantsService } from './invariants.service';
import {
  AvailabilityQuery,
  BatchListQuery,
  CreateBatchDto,
  DashboardQuery,
  InventoryListQuery,
  LedgerQuery,
  ListReservationsQuery,
  OpeningBalanceDto,
  PositionsQuery,
  ReleaseDto,
  ReserveDto,
} from './inventory.dto';
import { ReservationsService } from './reservations/reservations.service';
import { StockCommandsService } from './stock-commands.service';
import { StockByBinQuery } from './operations/operations.dto';

@Controller('wms')
export class InventoryController {
  constructor(
    private readonly query: InventoryQueryService,
    private readonly commands: StockCommandsService,
    private readonly reservations: ReservationsService,
    private readonly invariants: InvariantsService,
  ) {}

  /** Stock invariants for this tenant (task.md §5.5); empty violations = healthy. */
  @Get('system/invariants')
  @RequirePermission('wms.read')
  invariantStatus(@RequestCtx() ctx: Ctx) {
    return this.invariants.status(ctx.organisationId);
  }

  @Get('inventory')
  @RequirePermission('wms.read')
  list(@RequestCtx() ctx: Ctx, @Query() q: InventoryListQuery) {
    return this.query.list(ctx, q);
  }

  @Get('inventory/positions')
  @RequirePermission('wms.read')
  positions(@RequestCtx() ctx: Ctx, @Query() q: PositionsQuery) {
    return this.query.positions(ctx, q);
  }

  /** Stock by bin (P4-FE-02): bins with utilisation and contents. */
  @Get('inventory/bins')
  @RequirePermission('wms.read')
  byBin(@RequestCtx() ctx: Ctx, @Query() q: StockByBinQuery) {
    return this.query.stockByBin(ctx, q);
  }

  @Get('inventory/available')
  @RequirePermission('wms.read')
  available(@RequestCtx() ctx: Ctx, @Query() q: AvailabilityQuery) {
    return this.reservations.availability(ctx, q.sku_ids.split(','), q.location_id);
  }

  @Get('inventory/skus/:skuId')
  @RequirePermission('wms.read')
  sku(@RequestCtx() ctx: Ctx, @Param('skuId', ParseUUIDPipe) skuId: string) {
    return this.query.sku(ctx, skuId);
  }

  @Post('inventory/opening-balance')
  @RequirePermission('wms.stock.adjust')
  opening(@RequestCtx() ctx: Ctx, @Body() dto: OpeningBalanceDto) {
    return this.commands.openingBalance(ctx, dto);
  }

  @Get('batches')
  @RequirePermission('wms.read')
  batches(@RequestCtx() ctx: Ctx, @Query() q: BatchListQuery) {
    return this.query.batches(ctx, q);
  }

  @Post('batches')
  @RequirePermission('wms.inbound.receive')
  createBatch(@RequestCtx() ctx: Ctx, @Body() dto: CreateBatchDto) {
    return this.commands.createBatch(ctx, dto);
  }

  @Get('ledger')
  @RequirePermission('wms.read')
  async ledger(
    @RequestCtx() ctx: Ctx,
    @Query() q: LedgerQuery,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.query.ledger(ctx, q);
    if (q.format !== 'csv') return result;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="stock-ledger.csv"');
    return this.query.ledgerCsv(result.data, ctx.actor.permissions.includes('wms.valuation.read'));
  }

  @Get('dashboard/summary')
  @RequirePermission('wms.read')
  dashboard(@RequestCtx() ctx: Ctx, @Query() q: DashboardQuery) {
    return this.query.dashboard(ctx, q.location_id);
  }

  @Get('reservations')
  @RequirePermission('wms.read')
  listReservations(@RequestCtx() ctx: Ctx, @Query() q: ListReservationsQuery) {
    return this.reservations.list(ctx, {
      ...q,
      page: q.page ?? 1,
      pageSize: Math.min(q.page_size ?? 25, 200),
    });
  }

  @Post('reservations')
  @RequirePermission('wms.stock.adjust')
  reserve(@RequestCtx() ctx: Ctx, @Body() dto: ReserveDto) {
    return this.reservations.reserve(ctx, {
      ...dto,
      expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : undefined,
    });
  }

  @Post('reservations/:id/release')
  @RequirePermission('wms.stock.adjust')
  release(@RequestCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReleaseDto) {
    return this.reservations.release(ctx, id, dto.reason);
  }
}
