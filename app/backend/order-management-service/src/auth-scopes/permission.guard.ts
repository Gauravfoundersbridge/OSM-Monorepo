import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { claimsFromRequest } from './claims';
import { grants, OmsPermission } from './permissions';
import { PERMISSION_AREA_KEY, PERMISSION_KEY } from './require-permission.decorator';
import { RoleTemplatesService } from './role-templates.service';

export type PermissionMode = 'enforce' | 'log';

export const permissionMode = (): PermissionMode =>
  process.env.OMS_PERMISSIONS === 'enforce' ? 'enforce' : 'log';

/** Which permission a handler needs, from its own decorator or the controller's area. */
export function requiredPermission(
  reflector: Reflector,
  context: ExecutionContext,
  method: string,
): OmsPermission | null {
  const handler = context.getHandler();
  const cls = context.getClass();
  const onHandler = reflector.get<OmsPermission | undefined>(PERMISSION_KEY, handler);
  if (onHandler) return onHandler;
  const area = reflector.get<{ read: OmsPermission; write: OmsPermission } | undefined>(
    PERMISSION_AREA_KEY,
    cls,
  );
  if (area) return method === 'GET' || method === 'HEAD' ? area.read : area.write;
  return reflector.get<OmsPermission | undefined>(PERMISSION_KEY, cls) ?? null;
}

/**
 * §14 permission check. Runs after `ServiceAuthGuard`. Permissions come from the token's
 * `perms` claim, else from the role template of its `role` claim. `OMS_PERMISSIONS=enforce`
 * refuses with 403; otherwise (default) a refusal is only logged, so demos without real login
 * keep working. `/v1/public/*` is checked by `ApiKeyGuard` against the key's scopes instead.
 */
@Injectable()
export class PermissionGuard implements CanActivate {
  private readonly logger = new Logger(PermissionGuard.name);
  private readonly logged = new Set<string>();

  constructor(
    private readonly reflector: Reflector,
    private readonly roles: RoleTemplatesService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const request = context.switchToHttp().getRequest<Request>();
    if (request.path.startsWith('/v1/public/')) return true;
    const required = requiredPermission(this.reflector, context, request.method);
    if (!required) return true;

    const held = await this.held(request);
    if (held && grants(held, required)) return true;

    const reason = held ? `missing ${required}` : `no permission claims (needs ${required})`;
    if (permissionMode() === 'enforce')
      throw new ForbiddenException(`You do not have permission for this action (${required}).`);
    const key = `${request.method} ${request.route?.path ?? request.path}`;
    if (!this.logged.has(key)) {
      this.logged.add(key);
      if (this.logged.size > 2000) this.logged.clear();
      this.logger.debug(`[log-only] ${key}: ${reason}`);
    }
    return true;
  }

  private async held(request: Request): Promise<string[] | null> {
    const claims = claimsFromRequest(request);
    if (!claims) return null;
    if (claims.perms.length) return claims.perms;
    if (!claims.role) return null;
    const org =
      claims.org ??
      (typeof request.headers['x-organisation-id'] === 'string'
        ? request.headers['x-organisation-id']
        : null);
    return this.roles.permissionsFor(org, claims.role);
  }
}
