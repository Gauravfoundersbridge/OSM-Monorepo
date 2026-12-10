import {
  BadRequestException,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import { WmsPermission } from '@oms/shared-types';
import { AppConfig } from '../config/config';
import { REQUIRED_PERMISSIONS, WMS_PUBLIC_IN_DEV } from '../common/decorators/access.decorators';
import { AccessService } from './access.service';
import { canAccessLocation } from './actor-from-scopes';
import { DEV_USER_HEADER } from './wms-actor';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Permission + location-scope guard for every `/wms` route (task.md P1-BE-02).
 * - Deny by default: a handler without `@RequirePermission` is refused.
 * - Acting user comes from `x-wms-user` only while AUTH_DISABLED=true (D-05); the header is
 *   rejected when auth is on.
 * - Any `location_id` in params, query or body must be inside the user's scope.
 */
@Injectable()
export class WmsAccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly config: ConfigService,
    private readonly access: AccessService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    if (!request.path.startsWith('/wms')) return true;
    const targets = [context.getHandler(), context.getClass()];
    const authDisabled = this.config.getOrThrow<AppConfig>('app').authDisabled;

    if (this.reflector.getAllAndOverride<boolean>(WMS_PUBLIC_IN_DEV, targets)) {
      if (authDisabled) return true;
      throw new ForbiddenException('This endpoint is only available while AUTH_DISABLED=true');
    }

    const required = this.reflector.getAllAndOverride<WmsPermission[] | undefined>(
      REQUIRED_PERMISSIONS,
      targets,
    );
    if (!required || required.length === 0)
      throw new ForbiddenException('No permission declared for this route (deny by default)');

    const organisationId = request.headers['x-organisation-id'];
    if (typeof organisationId !== 'string' || !UUID.test(organisationId))
      throw new BadRequestException('x-organisation-id header must be a UUID');

    const userHeader = request.headers[DEV_USER_HEADER];
    if (!authDisabled) {
      if (userHeader !== undefined)
        throw new ForbiddenException(
          `${DEV_USER_HEADER} is only accepted while AUTH_DISABLED=true`,
        );
      throw new ForbiddenException(
        'WMS user resolution from tokens arrives with platform auth (D-05)',
      );
    }
    if (typeof userHeader !== 'string' || userHeader.trim() === '')
      throw new UnauthorizedException(`${DEV_USER_HEADER} header required`);

    const actor = await this.access.resolveActor(organisationId.toLowerCase(), userHeader.trim());
    if (!actor) throw new ForbiddenException(`Unknown or inactive WMS user ${userHeader.trim()}`);

    const missing = required.filter((permission) => !actor.permissions.includes(permission));
    if (missing.length > 0)
      throw new ForbiddenException(`Missing permission: ${missing.join(', ')}`);

    for (const locationId of requestedLocations(request)) {
      if (!canAccessLocation(actor, locationId))
        throw new ForbiddenException(`Location ${locationId} is outside your scope`);
    }

    request.wmsActor = actor;
    return true;
  }
}

function requestedLocations(request: Request): string[] {
  const found = new Set<string>();
  const add = (value: unknown): void => {
    if (typeof value === 'string' && value) found.add(value);
    if (Array.isArray(value)) value.forEach(add);
  };
  add(request.params?.locationId);
  add((request.query as Record<string, unknown> | undefined)?.location_id);
  const body = request.body as Record<string, unknown> | undefined;
  if (body && typeof body === 'object') {
    add(body.location_id);
    add(body.locationId);
  }
  return [...found];
}
