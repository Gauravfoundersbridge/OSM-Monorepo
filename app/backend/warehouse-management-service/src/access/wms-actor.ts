import { WmsPermission, WmsRole } from '@oms/shared-types';

/** The acting WMS user for a request (task.md P1-BE-01, D-05). */
export interface WmsActor {
  userId: string;
  employeeCode: string;
  displayName: string;
  organisationId: string;
  roles: WmsRole[];
  permissions: WmsPermission[];
  /** Locations the user may act on; `null` means every location. */
  locationIds: string[] | null;
}

export const DEV_USER_HEADER = 'x-wms-user';

declare module 'express-serve-static-core' {
  interface Request {
    wmsActor?: WmsActor;
  }
}
