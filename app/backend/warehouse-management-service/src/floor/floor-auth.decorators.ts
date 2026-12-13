import {
  createParamDecorator,
  ExecutionContext,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Request } from 'express';
import { WmsPermission } from '@oms/shared-types';
import { FloorDeviceCtx, FloorSessionCtx, FloorSupervisorCtx } from './floor-context';

export const FLOOR_ACCESS = 'wms:floor-access';
export const FLOOR_SUPERVISOR = 'wms:floor-supervisor';

/**
 * What a `/floor` handler requires. Every floor handler must declare one; undeclared handlers
 * are refused (deny by default).
 * - `registration`: no device token yet; the one-time registration code in the body is the
 *   credential and is checked by the handler's service.
 * - `device`: a valid, unrevoked, unexpired device token (`x-floor-device`).
 * - `session_locked`: device + a shift session that may be idle-locked (only for unlock/logout).
 * - `session`: device + an active, non-idle shift session (`x-floor-session`).
 */
export type FloorAccessLevel = 'registration' | 'device' | 'session_locked' | 'session';

export const FloorAccess = (level: FloorAccessLevel): MethodDecorator & ClassDecorator =>
  SetMetadata(FLOOR_ACCESS, level);

/** Handler also needs a supervisor override token for this permission (`x-floor-supervisor`). */
export const RequireSupervisor = (permission: WmsPermission): MethodDecorator & ClassDecorator =>
  SetMetadata(FLOOR_SUPERVISOR, permission);

/**
 * Second line of defence: if a request ever reached a floor handler without FloorAuthGuard
 * having authenticated it, these decorators refuse instead of passing `undefined` along.
 */
function required<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new UnauthorizedException(`${what} not authenticated`);
  return value;
}

export const CurrentDevice = createParamDecorator(
  (_: unknown, context: ExecutionContext): FloorDeviceCtx =>
    required(context.switchToHttp().getRequest<Request>().floorDevice, 'Floor device'),
);

export const CurrentSession = createParamDecorator(
  (_: unknown, context: ExecutionContext): FloorSessionCtx =>
    required(context.switchToHttp().getRequest<Request>().floorSession, 'Floor session'),
);

export const CurrentSupervisor = createParamDecorator(
  (_: unknown, context: ExecutionContext): FloorSupervisorCtx =>
    required(context.switchToHttp().getRequest<Request>().floorSupervisor, 'Supervisor override'),
);
