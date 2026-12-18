import {
  Body,
  Controller,
  Get,
  HttpCode,
  Ip,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { Request } from 'express';
import { WMS_FLOOR_POLICY } from '@oms/shared-types';
import { RegisterDeviceDto } from './devices/devices.dto';
import { DevicesService } from './devices/devices.service';
import { CurrentDevice, CurrentSession, FloorAccess } from './floor-auth.decorators';
import { FloorDeviceCtx, FloorSessionCtx } from './floor-context';
import { FloorLoginDto, FloorUnlockDto, SupervisorPinDto } from './session/floor-session.dto';
import { FloorSessionService } from './session/floor-session.service';
import {
  BootstrapQuery,
  ClaimDto,
  HeartbeatDto,
  LookupQuery,
  PrintDto,
  ReleaseDto,
  SyncDto,
  TasksQuery,
} from './work/floor-work.dto';
import { FloorSyncService } from './work/floor-sync.service';
import { FloorWorkService, floorCtx } from './work/floor-work.service';

/**
 * Floor app API (task.md §8.6). Authenticated by FloorAuthGuard — device token, then a PIN
 * shift session — never by the web's platform token or the dev `x-wms-user` header.
 */
@Controller('floor')
export class FloorController {
  constructor(
    private readonly devices: DevicesService,
    private readonly sessions: FloorSessionService,
    private readonly work: FloorWorkService,
    private readonly syncer: FloorSyncService,
  ) {}

  @Post('devices/register')
  @HttpCode(200)
  @FloorAccess('registration')
  register(@Body() dto: RegisterDeviceDto, @Ip() ip: string) {
    return this.devices.register(dto, ip);
  }

  @Post('devices/rotate-token')
  @HttpCode(200)
  @FloorAccess('device')
  rotateToken(@CurrentDevice() device: FloorDeviceCtx) {
    return this.devices.rotateToken(device);
  }

  /** Sign-in screen: shows which warehouse and station this device belongs to. */
  @Get('device')
  @FloorAccess('device')
  device(@CurrentDevice() device: FloorDeviceCtx) {
    return {
      deviceId: device.deviceId,
      label: device.label,
      locationId: device.locationId,
      stationId: device.stationId,
      tokenExpiresAt: device.tokenExpiresAt.toISOString(),
      policy: WMS_FLOOR_POLICY,
    };
  }

  @Post('login')
  @HttpCode(200)
  @FloorAccess('device')
  login(@CurrentDevice() device: FloorDeviceCtx, @Body() dto: FloorLoginDto, @Ip() ip: string) {
    return this.sessions.login(device, dto, ip);
  }

  @Post('unlock')
  @HttpCode(200)
  @FloorAccess('session_locked')
  unlock(
    @CurrentDevice() device: FloorDeviceCtx,
    @CurrentSession() session: FloorSessionCtx,
    @Body() dto: FloorUnlockDto,
    @Ip() ip: string,
  ) {
    return this.sessions.unlock(device, session, dto, ip);
  }

  @Post('logout')
  @HttpCode(200)
  @FloorAccess('session_locked')
  logout(@CurrentDevice() device: FloorDeviceCtx, @CurrentSession() session: FloorSessionCtx) {
    return this.sessions.logout(device, session);
  }

  @Post('supervisor-pin')
  @HttpCode(200)
  @FloorAccess('session')
  supervisorPin(
    @CurrentDevice() device: FloorDeviceCtx,
    @CurrentSession() session: FloorSessionCtx,
    @Body() dto: SupervisorPinDto,
    @Ip() ip: string,
  ) {
    return this.sessions.supervisorPin(device, session, dto, ip);
  }

  /** Who is signed in; also how the app checks the session is still live. */
  @Get('me')
  @FloorAccess('session')
  me(@CurrentDevice() device: FloorDeviceCtx, @CurrentSession() session: FloorSessionCtx) {
    return {
      sessionId: session.sessionId,
      expiresAt: session.expiresAt.toISOString(),
      user: {
        userId: session.actor.userId,
        employeeCode: session.actor.employeeCode,
        displayName: session.actor.displayName,
        roles: session.actor.roles,
        permissions: session.actor.permissions,
      },
      device: { deviceId: device.deviceId, label: device.label, stationId: device.stationId },
      locationId: device.locationId,
    };
  }

  // ---------------------------------------------------------------- work (P6-BE-03..06)
  /** Everything the app caches: warehouse, user, policy, masters (incremental with `since`), tasks. */
  @Get('bootstrap')
  @FloorAccess('session')
  bootstrap(
    @CurrentDevice() device: FloorDeviceCtx,
    @CurrentSession() session: FloorSessionCtx,
    @Query() q: BootstrapQuery,
  ) {
    return this.work.bootstrap(device, session, q);
  }

  @Get('tasks')
  @FloorAccess('session')
  tasks(
    @CurrentDevice() device: FloorDeviceCtx,
    @CurrentSession() session: FloorSessionCtx,
    @Query() q: TasksQuery,
  ) {
    return this.work.tasks(device, session, q);
  }

  @Post('claim')
  @HttpCode(200)
  @FloorAccess('session')
  claim(
    @CurrentDevice() device: FloorDeviceCtx,
    @CurrentSession() session: FloorSessionCtx,
    @Body() dto: ClaimDto,
  ) {
    return this.work.claim(device, session, dto);
  }

  @Post('release')
  @HttpCode(200)
  @FloorAccess('session')
  release(
    @CurrentDevice() device: FloorDeviceCtx,
    @CurrentSession() session: FloorSessionCtx,
    @Body() dto: ReleaseDto,
  ) {
    return this.work.release(device, session, dto);
  }

  /** Device health; works signed out too (battery, pending outbox, app version). */
  @Post('heartbeat')
  @HttpCode(200)
  @FloorAccess('device')
  heartbeat(
    @CurrentDevice() device: FloorDeviceCtx,
    @Body() dto: HeartbeatDto,
    @Req() req: Request,
  ) {
    return this.work.heartbeat(device, req.floorSession, dto);
  }

  @Post('sync')
  @HttpCode(200)
  @FloorAccess('session')
  sync(
    @CurrentDevice() device: FloorDeviceCtx,
    @CurrentSession() session: FloorSessionCtx,
    @Body() dto: SyncDto,
  ) {
    return this.syncer.sync(device, session, dto);
  }

  /** A pick list with its lines (P7-FL-01): the app caches it and picks offline from it. */
  @Get('picklists/:id')
  @FloorAccess('session')
  picklist(
    @CurrentDevice() device: FloorDeviceCtx,
    @CurrentSession() session: FloorSessionCtx,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.work.picklist(device, session, id);
  }

  @Get('picklists/:id/lines/:lineId/alternatives')
  @FloorAccess('session')
  pickAlternatives(
    @CurrentDevice() device: FloorDeviceCtx,
    @CurrentSession() session: FloorSessionCtx,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('lineId', ParseUUIDPipe) lineId: string,
  ) {
    return this.work.pickAlternatives(device, session, id, lineId);
  }

  @Get('lookup')
  @FloorAccess('session')
  lookup(@CurrentDevice() device: FloorDeviceCtx, @Query() q: LookupQuery) {
    return this.work.lookup(device.organisationId, device.locationId, q.code);
  }

  @Post('print')
  @HttpCode(200)
  @FloorAccess('session')
  print(
    @CurrentDevice() device: FloorDeviceCtx,
    @CurrentSession() session: FloorSessionCtx,
    @Body() dto: PrintDto,
  ) {
    return this.work.print(floorCtx(device, session), device.locationId, dto, device.deviceId);
  }
}
