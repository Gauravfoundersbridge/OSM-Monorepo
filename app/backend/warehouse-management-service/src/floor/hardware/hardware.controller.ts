import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { RequirePermission } from '../../common/decorators/access.decorators';
import { RequestCtx } from '../../common/decorators/ctx.decorator';
import { Ctx } from '../../common/request-context';
import {
  BoxPresetListQuery,
  CreateBoxPresetDto,
  CreatePrinterDto,
  CreateScaleDto,
  CreateStationDto,
  HardwareListQuery,
  UpdateBoxPresetDto,
  UpdatePrinterDto,
  UpdateScaleDto,
  UpdateStationDto,
} from './hardware.dto';
import { HardwareService } from './hardware.service';

/** Setup → Stations, devices, printers & scales (`/warehouse/setup/stations`). */
@Controller('wms')
export class HardwareController {
  constructor(private readonly hardware: HardwareService) {}

  @Get('stations')
  @RequirePermission('wms.read')
  listStations(@RequestCtx() ctx: Ctx, @Query() q: HardwareListQuery) {
    return this.hardware.listStations(ctx, q.location_id);
  }

  @Post('stations')
  @RequirePermission('wms.setup.manage')
  createStation(@RequestCtx() ctx: Ctx, @Body() dto: CreateStationDto) {
    return this.hardware.createStation(ctx, dto);
  }

  @Patch('stations/:id')
  @RequirePermission('wms.setup.manage')
  updateStation(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateStationDto,
  ) {
    return this.hardware.updateStation(ctx, id, dto);
  }

  @Get('printers')
  @RequirePermission('wms.read')
  listPrinters(@RequestCtx() ctx: Ctx, @Query() q: HardwareListQuery) {
    return this.hardware.listPrinters(ctx, q.location_id);
  }

  @Post('printers')
  @RequirePermission('wms.setup.manage')
  createPrinter(@RequestCtx() ctx: Ctx, @Body() dto: CreatePrinterDto) {
    return this.hardware.createPrinter(ctx, dto);
  }

  @Patch('printers/:id')
  @RequirePermission('wms.setup.manage')
  updatePrinter(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePrinterDto,
  ) {
    return this.hardware.updatePrinter(ctx, id, dto);
  }

  @Get('scales')
  @RequirePermission('wms.read')
  listScales(@RequestCtx() ctx: Ctx, @Query() q: HardwareListQuery) {
    return this.hardware.listScales(ctx, q.location_id);
  }

  @Post('scales')
  @RequirePermission('wms.setup.manage')
  createScale(@RequestCtx() ctx: Ctx, @Body() dto: CreateScaleDto) {
    return this.hardware.createScale(ctx, dto);
  }

  @Patch('scales/:id')
  @RequirePermission('wms.setup.manage')
  updateScale(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateScaleDto,
  ) {
    return this.hardware.updateScale(ctx, id, dto);
  }

  @Get('box-presets')
  @RequirePermission('wms.read')
  listBoxPresets(@RequestCtx() ctx: Ctx, @Query() q: BoxPresetListQuery) {
    return this.hardware.listBoxPresets(ctx, q.location_id);
  }

  @Post('box-presets')
  @RequirePermission('wms.setup.manage')
  createBoxPreset(@RequestCtx() ctx: Ctx, @Body() dto: CreateBoxPresetDto) {
    return this.hardware.createBoxPreset(ctx, dto);
  }

  @Patch('box-presets/:id')
  @RequirePermission('wms.setup.manage')
  updateBoxPreset(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateBoxPresetDto,
  ) {
    return this.hardware.updateBoxPreset(ctx, id, dto);
  }
}
