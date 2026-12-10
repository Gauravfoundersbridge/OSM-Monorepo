import { ForbiddenException } from '@nestjs/common';
import { WmsActor } from '../access/wms-actor';
import { WmsError } from './errors/wms-error';

/** Who is acting and for which tenant; passed from controllers into services. */
export interface Ctx {
  organisationId: string;
  actor: WmsActor;
}

/** Location ids this actor may see, or null for all (used to scope list queries). */
export function scopedLocations(ctx: Ctx): string[] | null {
  return ctx.actor.locationIds;
}

export function assertLocationInScope(ctx: Ctx, locationId: string): void {
  if (ctx.actor.locationIds !== null && !ctx.actor.locationIds.includes(locationId))
    throw new ForbiddenException(`Location ${locationId} is outside your scope`);
}

/** Optimistic locking (task.md §6): the client sends the version it edited. */
export function assertVersion(current: number, expected: number | undefined, what: string): void {
  if (expected !== undefined && expected !== current)
    throw new WmsError(
      'VERSION_CONFLICT',
      `${what} was changed by someone else (version ${current}, you had ${expected})`,
    );
}

/** Maps Postgres unique violations to DUPLICATE_CODE. */
export function rethrowUnique(error: unknown, what: string): never {
  const e = error as { code?: string; detail?: string };
  if (e?.code === '23505')
    throw new WmsError(
      'DUPLICATE_CODE',
      `${what} already exists${e.detail ? ` (${e.detail})` : ''}`,
    );
  throw error;
}

/** Context for background jobs (expiry, invariants): tenant-wide, no human actor. */
export function systemCtx(organisationId: string): Ctx {
  return {
    organisationId,
    actor: {
      userId: null as unknown as string, // audit rows record a null actor for system jobs
      employeeCode: 'system',
      displayName: 'System',
      organisationId,
      roles: [],
      permissions: [],
      locationIds: null,
    },
  };
}
