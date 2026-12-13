import { Body, Controller, Get, HttpCode, Ip, Post } from '@nestjs/common';
import { WMS_FLOOR_POLICY } from '@oms/shared-types';
import { RegisterDeviceDto } from './devices/devices.dto';
import { DevicesService } from './devices/devices.service';
import { CurrentDevice, CurrentSession, FloorAccess } from './floor-auth.decorators';
import { FloorDeviceCtx, FloorSessionCtx } from './floor-context';
import { FloorLoginDto, FloorUnlockDto, SupervisorPinDto } from './session/floor-session.dto';
import { FloorSessionService } from './session/floor-session.service';

/**
 * Floor app API (task.md §8.6). Authenticated by FloorAuthGuard — device token, then a PIN
 * shift session — never by the web's platform token or the dev `x-wms-user` header.
 */
@Controller('floor')
export class FloorController {
  constructor(
    private readonly devices: DevicesService,
    private readonly sessions: FloorSessionService,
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
}
