import { WmsRole } from '@oms/shared-types';

/** Development tenant; matches platform-web's DEV_ORGANISATION_ID. */
export const DEMO_ORGANISATION_ID = '00000000-0000-4000-8000-000000000001';

/**
 * Second development brand offered by platform-web's brand switcher (DEV_BRANDS). Seeded with
 * a tenant and the all-location users only, so the warehouse module opens empty for it
 * instead of refusing every call with "Unknown or inactive WMS user".
 */
export const SECOND_BRAND = {
  organisationId: '00000000-0000-4000-8000-000000000002',
  code: 'URBAN-THREADS',
  name: 'Urban Threads',
} as const;

export interface DemoUser {
  userId: string;
  employeeCode: string;
  displayName: string;
  roleCode: WmsRole;
  /** Warehouse code this user is scoped to; null = all locations. Bound to ids in P2. */
  locationCode: string | null;
}

/**
 * The demo users from task.md §18 (plus the Owner added in P4). No credentials: PINs arrive in P6.
 * Until P2 creates locations, location-scoped users are stored with location_id = null.
 */
export const DEMO_USERS: DemoUser[] = [
  {
    employeeCode: 'mgr.blr',
    displayName: 'Warehouse Manager (BLR)',
    roleCode: 'warehouse_manager',
    locationCode: 'BLR-WH1',
  },
  {
    employeeCode: 'sup.blr',
    displayName: 'Supervisor (BLR)',
    roleCode: 'supervisor',
    locationCode: 'BLR-WH1',
  },
  {
    employeeCode: 'pick.blr1',
    displayName: 'Picker 1 (BLR)',
    roleCode: 'floor',
    locationCode: 'BLR-WH1',
  },
  {
    employeeCode: 'pack.blr1',
    displayName: 'Packer 1 (BLR)',
    roleCode: 'floor',
    locationCode: 'BLR-WH1',
  },
  {
    employeeCode: 'qc.blr',
    displayName: 'QC Inspector (BLR)',
    roleCode: 'qc',
    locationCode: 'BLR-WH1',
  },
  {
    employeeCode: 'mgr.del',
    displayName: 'Warehouse Manager (DEL)',
    roleCode: 'warehouse_manager',
    locationCode: 'DEL-WH2',
  },
  { employeeCode: 'opshead', displayName: 'Ops Head', roleCode: 'ops_head', locationCode: null },
  { employeeCode: 'finance', displayName: 'Finance', roleCode: 'finance', locationCode: null },
  { employeeCode: 'admin', displayName: 'WMS Admin', roleCode: 'admin', locationCode: null },
  // P4 (D-18): approves adjustments above the Owner threshold.
  { employeeCode: 'owner', displayName: 'Owner', roleCode: 'owner', locationCode: null },
].map((user, index) => ({
  ...user,
  roleCode: user.roleCode as WmsRole,
  userId: `00000000-0000-4000-8000-${String(101 + index).padStart(12, '0')}`,
}));
