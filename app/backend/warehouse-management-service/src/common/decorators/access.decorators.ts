import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import { Request } from 'express';
import { WmsPermission } from '@oms/shared-types';
import { WmsActor } from '../../access/wms-actor';

export const REQUIRED_PERMISSIONS = 'wms:required-permissions';
export const WMS_PUBLIC_IN_DEV = 'wms:public-in-dev';

/** Every `/wms` handler must declare what it needs; undeclared handlers are denied. */
export const RequirePermission = (
  ...permissions: WmsPermission[]
): MethodDecorator & ClassDecorator => SetMetadata(REQUIRED_PERMISSIONS, permissions);

/** Reachable without an acting user, and only while AUTH_DISABLED=true (dev user switcher). */
export const PublicInDev = (): MethodDecorator & ClassDecorator =>
  SetMetadata(WMS_PUBLIC_IN_DEV, true);

export const CurrentActor = createParamDecorator(
  (_: unknown, context: ExecutionContext): WmsActor | undefined =>
    context.switchToHttp().getRequest<Request>().wmsActor,
);
