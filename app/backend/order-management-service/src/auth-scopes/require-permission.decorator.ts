import { SetMetadata } from '@nestjs/common';
import type { OmsPermission } from './permissions';

export const PERMISSION_KEY = 'oms:permission';
export const PERMISSION_AREA_KEY = 'oms:permission-area';

/** The permission a handler (or every handler of a controller) needs (Build Spec 1 §14). */
export const RequirePermission = (code: OmsPermission) => SetMetadata(PERMISSION_KEY, code);

/**
 * Controller-level default: GET/HEAD need `read`, every other method needs `write`.
 * A handler-level `@RequirePermission` wins over it.
 */
export const PermissionArea = (read: OmsPermission, write: OmsPermission) =>
  SetMetadata(PERMISSION_AREA_KEY, { read, write });
