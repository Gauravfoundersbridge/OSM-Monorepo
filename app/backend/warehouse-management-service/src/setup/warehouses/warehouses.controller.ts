import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { RequirePermission } from '../../common/decorators/access.decorators';
import { RequestCtx } from '../../common/decorators/ctx.decorator';
import { Ctx } from '../../common/request-context';
import {
  CloneWarehouseDto,
  CreateWarehouseDto,
  ListWarehousesQuery,
  UpdateThresholdsDto,
  UpdateWarehouseDto,
} from './warehouses.dto';
import { WarehousesService } from './warehouses.service';

@Controller('wms')
export class WarehousesController {
  constructor(private readonly warehouses: WarehousesService) {}

  @Get('warehouses')
  @RequirePermission('wms.read')
  list(@RequestCtx() ctx: Ctx, @Query() query: ListWarehousesQuery) {
    return this.warehouses.list(ctx, query);
  }

  @Get('warehouses/:locationId')
  @RequirePermission('wms.read')
  get(@RequestCtx() ctx: Ctx, @Param('locationId', ParseUUIDPipe) id: string) {
    return this.warehouses.get(ctx, id);
  }

  @Post('warehouses')
  @RequirePermission('wms.setup.manage')
  create(@RequestCtx() ctx: Ctx, @Body() dto: CreateWarehouseDto) {
    return this.warehouses.create(ctx, dto);
  }

  @Patch('warehouses/:locationId')
  @RequirePermission('wms.setup.manage')
  update(
    @RequestCtx() ctx: Ctx,
    @Param('locationId', ParseUUIDPipe) id: string,
    @Body() dto: UpdateWarehouseDto,
  ) {
    return this.warehouses.update(ctx, id, dto);
  }

  @Post('warehouses/:locationId/open')
  @RequirePermission('wms.setup.manage')
  open(@RequestCtx() ctx: Ctx, @Param('locationId', ParseUUIDPipe) id: string) {
    return this.warehouses.setOpen(ctx, id, true);
  }

  @Post('warehouses/:locationId/close')
  @RequirePermission('wms.setup.manage')
  close(@RequestCtx() ctx: Ctx, @Param('locationId', ParseUUIDPipe) id: string) {
    return this.warehouses.setOpen(ctx, id, false);
  }

  @Post('warehouses/:locationId/default-ship-from')
  @RequirePermission('wms.setup.manage')
  defaultShipFrom(@RequestCtx() ctx: Ctx, @Param('locationId', ParseUUIDPipe) id: string) {
    return this.warehouses.setDefaultShipFrom(ctx, id);
  }

  @Post('warehouses/:locationId/clone')
  @RequirePermission('wms.setup.manage')
  clone(
    @RequestCtx() ctx: Ctx,
    @Param('locationId', ParseUUIDPipe) id: string,
    @Body() dto: CloneWarehouseDto,
  ) {
    return this.warehouses.clone(ctx, id, dto);
  }

  @Get('thresholds/:locationId')
  @RequirePermission('wms.read')
  thresholds(@RequestCtx() ctx: Ctx, @Param('locationId', ParseUUIDPipe) id: string) {
    return this.warehouses.getThresholds(ctx, id);
  }

  @Patch('thresholds/:locationId')
  @RequirePermission('wms.setup.manage')
  updateThresholds(
    @RequestCtx() ctx: Ctx,
    @Param('locationId', ParseUUIDPipe) id: string,
    @Body() dto: UpdateThresholdsDto,
  ) {
    return this.warehouses.updateThresholds(ctx, id, dto);
  }
}
