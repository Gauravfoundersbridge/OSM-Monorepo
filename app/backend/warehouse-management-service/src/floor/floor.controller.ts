import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Ip,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Request } from 'express';
import { WMS_FLOOR_HEADERS, WMS_FLOOR_POLICY, WmsPermission } from '@oms/shared-types';
import { WmsError } from '../common/errors/wms-error';
import { FilesService, MAX_FILE_BYTES, UploadedBlob } from '../files/files.service';
import { DispatchService } from '../outbound/dispatch.service';
import { CloseManifestDto, OverrideWeightDto, PackageLabelDto } from '../outbound/packing.dto';
import { PackingService } from '../outbound/packing.service';
import { FloorAuthService } from './floor-auth.service';
import { RegisterDeviceDto } from './devices/devices.dto';
import { DevicesService } from './devices/devices.service';
import { CurrentDevice, CurrentSession, FloorAccess } from './floor-auth.decorators';
import { FloorDeviceCtx, FloorSessionCtx } from './floor-context';
import { FloorLoginDto, FloorUnlockDto, SupervisorPinDto } from './session/floor-session.dto';
import { FloorSessionService } from './session/floor-session.service';
import {
  BootstrapQuery,
  ClaimDto,
  FloorOpenManifestDto,
  FloorUploadDto,
  ReturnLookupFloorQuery,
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
    private readonly packing: PackingService,
    private readonly dispatch: DispatchService,
    private readonly files: FilesService,
    private readonly floorAuth: FloorAuthService,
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

  /** A count task (P9-FL-01): cached on the handheld; blind tasks carry no expected qty. */
  @Get('count-tasks/:id')
  @FloorAccess('session')
  countTask(
    @CurrentDevice() device: FloorDeviceCtx,
    @CurrentSession() session: FloorSessionCtx,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.work.countTask(device, session, id);
  }

  /** Scanned AWB / order → the expected return and suggested bins (P9-FL-01). */
  @Get('returns/lookup')
  @FloorAccess('session')
  returnLookup(
    @CurrentDevice() device: FloorDeviceCtx,
    @CurrentSession() session: FloorSessionCtx,
    @Query() q: ReturnLookupFloorQuery,
  ) {
    return this.work.returnLookup(device, session, q.code);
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

  // ---------------------------------------------------------------- packing and dispatch (P8-FL-01)
  /** The pack session for an order (OMS order id, uuid or a tote code), cached for offline. */
  @Get('pack/:orderId')
  @FloorAccess('session')
  packSession(
    @CurrentDevice() device: FloorDeviceCtx,
    @CurrentSession() session: FloorSessionCtx,
    @Param('orderId') orderId: string,
  ) {
    return this.work.packSession(device, session, orderId);
  }

  @Get('packages/:id')
  @FloorAccess('session')
  async getPackage(
    @CurrentDevice() device: FloorDeviceCtx,
    @CurrentSession() session: FloorSessionCtx,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.packing.get(floorCtx(device, session), id);
  }

  /** Label + packing slip; online only (the AWB comes from OMS / the courier). */
  @Post('packages/:id/label')
  @HttpCode(200)
  @FloorAccess('session')
  label(
    @CurrentDevice() device: FloorDeviceCtx,
    @CurrentSession() session: FloorSessionCtx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PackageLabelDto,
  ) {
    this.need(session, 'wms.packing.execute');
    return this.packing.label(floorCtx(device, session), id, dto);
  }

  /** Weight override: the user's own permission, or a supervisor token (`x-floor-supervisor`). */
  @Post('packages/:id/override-weight')
  @HttpCode(200)
  @FloorAccess('session')
  async overrideWeight(
    @CurrentDevice() device: FloorDeviceCtx,
    @CurrentSession() session: FloorSessionCtx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: OverrideWeightDto,
    @Req() req: Request,
  ) {
    const supervisor = await this.supervisor(device, session, req, 'wms.packing.override_weight');
    return this.packing.overrideWeight(floorCtx(device, session), id, dto, supervisor);
  }

  @Get('manifests/:id')
  @FloorAccess('session')
  manifest(
    @CurrentDevice() device: FloorDeviceCtx,
    @CurrentSession() session: FloorSessionCtx,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.dispatch.get(floorCtx(device, session), id);
  }

  @Get('dispatch/couriers')
  @FloorAccess('session')
  couriers(@CurrentDevice() device: FloorDeviceCtx, @CurrentSession() session: FloorSessionCtx) {
    return this.dispatch.couriers(floorCtx(device, session), device.locationId);
  }

  @Post('manifests')
  @HttpCode(200)
  @FloorAccess('session')
  openManifest(
    @CurrentDevice() device: FloorDeviceCtx,
    @CurrentSession() session: FloorSessionCtx,
    @Body() dto: FloorOpenManifestDto,
  ) {
    this.need(session, 'wms.dispatch.scan');
    return this.dispatch.open(floorCtx(device, session), {
      locationId: device.locationId,
      courierAccountId: dto.courierAccountId,
    });
  }

  /** Manifest close: the user's own `wms.dispatch.close`, or a supervisor token. */
  @Post('manifests/:id/close')
  @HttpCode(200)
  @FloorAccess('session')
  async closeManifest(
    @CurrentDevice() device: FloorDeviceCtx,
    @CurrentSession() session: FloorSessionCtx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CloseManifestDto,
    @Req() req: Request,
  ) {
    const supervisor = await this.supervisor(device, session, req, 'wms.dispatch.close');
    return this.dispatch.close(floorCtx(device, session), id, dto, supervisor);
  }

  /** Pack photo or courier signature from the handheld (multipart `file`). */
  @Post('files')
  @HttpCode(200)
  @FloorAccess('session')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_FILE_BYTES } }))
  upload(
    @CurrentDevice() device: FloorDeviceCtx,
    @CurrentSession() session: FloorSessionCtx,
    @UploadedFile() file: UploadedBlob | undefined,
    @Body() dto: FloorUploadDto,
  ) {
    this.need(
      session,
      dto.kind === 'signature'
        ? 'wms.dispatch.scan'
        : dto.ownerKind === 'return_receipt'
          ? 'wms.returns.grade'
          : 'wms.packing.execute',
    );
    return this.files.upload(floorCtx(device, session), file, {
      kind: dto.kind,
      locationId: device.locationId,
      ownerKind: dto.ownerKind,
      ownerId: dto.ownerId,
    });
  }

  private need(session: FloorSessionCtx, permission: WmsPermission): void {
    if (!session.actor.permissions.includes(permission))
      throw new ForbiddenException(`Missing permission: ${permission}`);
  }

  /**
   * Who approves a supervisor action: the signed-in user when they hold `permission`,
   * otherwise the supervisor whose override token comes in `x-floor-supervisor`.
   */
  private async supervisor(
    device: FloorDeviceCtx,
    session: FloorSessionCtx,
    req: Request,
    permission: WmsPermission,
  ): Promise<{ userId: string; deviceId: string } | undefined> {
    if (session.actor.permissions.includes(permission)) return undefined;
    const token = req.headers[WMS_FLOOR_HEADERS.supervisor];
    if (typeof token !== 'string' || !token.trim())
      throw new WmsError('SESSION_INVALID', `Supervisor override required (${permission})`);
    const sup = await this.floorAuth.authenticateSupervisor(
      device,
      session,
      token.trim(),
      permission,
    );
    return { userId: sup.supervisorUserId, deviceId: device.deviceId };
  }
}
