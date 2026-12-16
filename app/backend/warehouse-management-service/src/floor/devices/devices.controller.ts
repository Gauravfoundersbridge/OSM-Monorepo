import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { RequirePermission } from '../../common/decorators/access.decorators';
import { RequestCtx } from '../../common/decorators/ctx.decorator';
import { Ctx } from '../../common/request-context';
import { CreateDeviceDto, ListDevicesQuery, RevokeDeviceDto, UpdateDeviceDto } from './devices.dto';
import { DevicesService } from './devices.service';

/** Web admin for handhelds (`/warehouse/setup/stations` → Devices tab). */
@Controller('wms/devices')
export class DevicesController {
  constructor(private readonly devices: DevicesService) {}

  @Get()
  @RequirePermission('wms.read')
  list(@RequestCtx() ctx: Ctx, @Query() query: ListDevicesQuery) {
    return this.devices.list(ctx, query);
  }

  @Post()
  @RequirePermission('wms.setup.manage')
  create(@RequestCtx() ctx: Ctx, @Body() dto: CreateDeviceDto) {
    return this.devices.create(ctx, dto);
  }

  /**
   * Spec §11 name for the QR bootstrap. Same as `POST /wms/devices`: creates the device and
   * returns a single-use, 24-hour registration code for the QR. Never returns a device token;
   * the handheld redeems the code at `POST /floor/devices/register`.
   */
  @Post('register')
  @RequirePermission('wms.setup.manage')
  register(@RequestCtx() ctx: Ctx, @Body() dto: CreateDeviceDto) {
    return this.devices.create(ctx, dto);
  }

  @Get(':id/status')
  @RequirePermission('wms.read')
  status(@RequestCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string) {
    return this.devices.status(ctx, id);
  }

  @Post(':id/registration-code')
  @RequirePermission('wms.setup.manage')
  reissueCode(@RequestCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string) {
    return this.devices.reissueCode(ctx, id);
  }

  @Patch(':id')
  @RequirePermission('wms.setup.manage')
  update(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateDeviceDto,
  ) {
    return this.devices.update(ctx, id, dto);
  }

  @Post(':id/revoke')
  @RequirePermission('wms.setup.manage')
  revoke(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RevokeDeviceDto,
  ) {
    return this.devices.revoke(ctx, id, dto);
  }
}
