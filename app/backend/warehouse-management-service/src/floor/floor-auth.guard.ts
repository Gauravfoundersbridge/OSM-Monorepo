import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import { WMS_FLOOR_HEADERS, WmsPermission } from '@oms/shared-types';
import { REQUIRED_PERMISSIONS } from '../common/decorators/access.decorators';
import { WmsError } from '../common/errors/wms-error';
import { FLOOR_ACCESS, FLOOR_SUPERVISOR, FloorAccessLevel } from './floor-auth.decorators';
import { FloorAuthService } from './floor-auth.service';

const LEVELS: readonly FloorAccessLevel[] = ['registration', 'device', 'session_locked', 'session'];

/** Case-insensitive, because Express route matching is: `/FLOOR/login` must not slip past. */
export function isFloorPath(path: string): boolean {
  const p = path.toLowerCase();
  return p === '/floor' || p.startsWith('/floor/');
}

/**
 * Authentication for `/floor/*` (task.md §7.9, P6-BE-01/02). Handhelds hold no platform user
 * token; they authenticate with a device token, then a shift session opened with the user's
 * PIN. This guard is the *only* way a `/floor` request is let through:
 *
 * - deny by default: a handler without `@FloorAccess` is refused;
 * - it applies whether or not AUTH_DISABLED is set (no dev shortcut on the floor);
 * - `x-wms-user` and platform `Authorization` are never consulted here.
 */
@Injectable()
export class FloorAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly floorAuth: FloorAuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    if (!isFloorPath(request.path))
      throw new ForbiddenException('Floor authentication applies to /floor routes only');
    const targets = [context.getHandler(), context.getClass()];

    const level = this.reflector.getAllAndOverride<FloorAccessLevel | undefined>(
      FLOOR_ACCESS,
      targets,
    );
    if (!level || !LEVELS.includes(level))
      throw new ForbiddenException(
        'No floor access level declared for this route (deny by default)',
      );
    // The registration code in the body is the credential; the service verifies it atomically.
    if (level === 'registration') return true;

    const device = await this.floorAuth.authenticateDevice(
      requiredHeader(request, WMS_FLOOR_HEADERS.device, 'DEVICE_UNKNOWN', 'Device token required'),
    );
    request.floorDevice = device;
    if (level === 'device') return true;

    const session = await this.floorAuth.authenticateSession(
      device,
      requiredHeader(request, WMS_FLOOR_HEADERS.session, 'SESSION_INVALID', 'Not signed in'),
      { allowIdle: level === 'session_locked' },
    );
    request.floorSession = session;
    // CostStripInterceptor reads wmsActor: floor users never see cost fields (spec §14).
    request.wmsActor = session.actor;
    if (level === 'session_locked') return true;

    const required =
      this.reflector.getAllAndOverride<WmsPermission[] | undefined>(
        REQUIRED_PERMISSIONS,
        targets,
      ) ?? [];
    const missing = required.filter((p) => !session.actor.permissions.includes(p));
    if (missing.length > 0)
      throw new ForbiddenException(`Missing permission: ${missing.join(', ')}`);

    const supervisorPermission = this.reflector.getAllAndOverride<WmsPermission | undefined>(
      FLOOR_SUPERVISOR,
      targets,
    );
    if (supervisorPermission)
      request.floorSupervisor = await this.floorAuth.authenticateSupervisor(
        device,
        session,
        requiredHeader(
          request,
          WMS_FLOOR_HEADERS.supervisor,
          'SESSION_INVALID',
          `Supervisor override required (${supervisorPermission})`,
        ),
        supervisorPermission,
      );
    return true;
  }
}

function requiredHeader(
  request: Request,
  name: string,
  code: 'DEVICE_UNKNOWN' | 'SESSION_INVALID',
  message: string,
): string {
  const value = request.headers[name];
  if (typeof value !== 'string' || value.trim() === '' || value.length > 200)
    throw new WmsError(code, message);
  return value.trim();
}
