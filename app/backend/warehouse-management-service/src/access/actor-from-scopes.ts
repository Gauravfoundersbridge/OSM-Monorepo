import { WMS_ROLE_PERMISSIONS, WmsPermission, WmsRole } from '@oms/shared-types';
import { UserLocationScope } from './entities/user-location-scope.entity';
import { WmsActor } from './wms-actor';

/** Folds a user's scope rows into one actor: union of role permissions and locations. */
export function actorFromScopes(scopes: UserLocationScope[]): WmsActor | null {
  const active = scopes.filter((scope) => scope.isActive);
  if (active.length === 0) return null;
  const roles = [...new Set(active.map((scope) => scope.roleCode))] as WmsRole[];
  const permissions = new Set<WmsPermission>();
  for (const role of roles) for (const p of WMS_ROLE_PERMISSIONS[role] ?? []) permissions.add(p);
  const allLocations = active.some((scope) => scope.locationId === null);
  const first = active[0];
  return {
    userId: first.userId,
    employeeCode: first.employeeCode,
    displayName: first.displayName,
    organisationId: first.organisationId,
    roles,
    permissions: [...permissions].sort(),
    locationIds: allLocations
      ? null
      : [...new Set(active.map((scope) => scope.locationId as string))],
  };
}

export function canAccessLocation(actor: WmsActor, locationId: string): boolean {
  return actor.locationIds === null || actor.locationIds.includes(locationId);
}
