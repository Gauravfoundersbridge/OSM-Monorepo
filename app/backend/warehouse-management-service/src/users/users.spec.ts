import { grantRefusal } from './users';

const BLR = '00000000-0000-4000-8000-0000000000b1';
const DEL = '00000000-0000-4000-8000-0000000000d1';

describe('grantRefusal (no privilege escalation)', () => {
  const owner = { roles: ['owner' as const], locationIds: null };
  const admin = { roles: ['admin' as const], locationIds: null };
  const manager = { roles: ['warehouse_manager' as const], locationIds: [BLR] };
  const supervisor = { roles: ['supervisor' as const], locationIds: [BLR] };

  it('lets an all-location admin grant any role except owner, anywhere', () => {
    expect(grantRefusal(admin, 'warehouse_manager', BLR)).toBeNull();
    expect(grantRefusal(admin, 'ops_head', null)).toBeNull();
    expect(grantRefusal(admin, 'admin', null)).toBeNull();
    expect(grantRefusal(admin, 'owner', null)).toMatch(/cannot grant or remove owner/);
    expect(grantRefusal(owner, 'owner', null)).toBeNull();
  });

  it('never gives the floor role "all locations"', () => {
    expect(grantRefusal(admin, 'floor', null)).toMatch(/exactly one warehouse/);
    expect(grantRefusal(admin, 'floor', BLR)).toBeNull();
  });

  it('lets a manager grant only floor-level roles, at their own warehouses', () => {
    expect(grantRefusal(manager, 'floor', BLR)).toBeNull();
    expect(grantRefusal(manager, 'qc', BLR)).toBeNull();
    expect(grantRefusal(manager, 'warehouse_manager', BLR)).toMatch(/cannot grant/);
    expect(grantRefusal(manager, 'admin', BLR)).toMatch(/cannot grant/);
    expect(grantRefusal(manager, 'floor', DEL)).toMatch(/outside your scope/);
    expect(grantRefusal(manager, 'qc', null)).toMatch(/all-location/);
  });

  it('gives roles without a grant ladder no grant rights', () => {
    expect(grantRefusal(supervisor, 'floor', BLR)).toMatch(/cannot grant/);
  });
});
