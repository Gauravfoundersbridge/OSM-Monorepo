import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import { RequirePermission } from '../common/decorators/access.decorators';
import { WmsError } from '../common/errors/wms-error';
import { FloorAccess, RequireSupervisor } from './floor-auth.decorators';
import { FloorAuthGuard, isFloorPath } from './floor-auth.guard';
import { FloorAuthService } from './floor-auth.service';
import { FloorDeviceCtx, FloorSessionCtx } from './floor-context';

const DEVICE: FloorDeviceCtx = {
  deviceId: 'd1',
  organisationId: 'org',
  locationId: 'blr',
  stationId: null,
  label: 'HH-01',
  tokenExpiresAt: new Date('2027-03-01T00:00:00Z'),
  presentedTokenHash: 'hash',
};
const SESSION: FloorSessionCtx = {
  sessionId: 's1',
  userId: 'u1',
  expiresAt: new Date('2026-12-13T18:00:00Z'),
  actor: {
    userId: 'u1',
    employeeCode: 'pick.blr1',
    displayName: 'Picker',
    organisationId: 'org',
    roles: ['floor'],
    permissions: ['wms.read', 'wms.putaway.execute'],
    locationIds: ['blr'],
  },
};

class Handlers {
  @FloorAccess('registration') register(): void {}
  @FloorAccess('device') device(): void {}
  @FloorAccess('session_locked') unlock(): void {}
  @FloorAccess('session') me(): void {}
  @FloorAccess('session') @RequirePermission('wms.putaway.execute') putaway(): void {}
  @FloorAccess('session') @RequirePermission('wms.stock.adjust') adjust(): void {}
  @FloorAccess('session') @RequireSupervisor('wms.packing.override_weight') override(): void {}
  undeclared(): void {}
}

function setup(overrides: Partial<Record<keyof FloorAuthService, jest.Mock>> = {}) {
  const floorAuth = {
    authenticateDevice: jest.fn(async () => DEVICE),
    authenticateSession: jest.fn(async () => SESSION),
    authenticateSupervisor: jest.fn(async () => ({
      sessionId: 'sup',
      supervisorUserId: 'u9',
      permission: 'wms.packing.override_weight',
      expiresAt: new Date(),
    })),
    ...overrides,
  } as unknown as FloorAuthService;
  const guard = new FloorAuthGuard(new Reflector(), floorAuth);
  const run = (
    handler: keyof Handlers,
    headers: Record<string, string> = {},
    path = '/floor/x',
  ) => {
    const request = { path, headers } as unknown as Request;
    const context = {
      getHandler: () => Handlers.prototype[handler],
      getClass: () => Handlers,
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
    return { result: guard.canActivate(context), request };
  };
  return { run, floorAuth };
}

const DEVICE_H = { 'x-floor-device': 'dev-token' };
const SESSION_H = { ...DEVICE_H, 'x-floor-session': 'sess-token' };

describe('FloorAuthGuard', () => {
  it('recognises /floor paths only', () => {
    expect(isFloorPath('/floor/login')).toBe(true);
    expect(isFloorPath('/floor')).toBe(true);
    expect(isFloorPath('/FLOOR/login')).toBe(true);
    expect(isFloorPath('/Floor')).toBe(true);
    expect(isFloorPath('/flooring')).toBe(false);
    expect(isFloorPath('/wms/floor-users')).toBe(false);
  });

  it('refuses a handler with no declared floor access (deny by default)', async () => {
    await expect(setup().run('undeclared', SESSION_H).result).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('refuses to run for non-floor paths', async () => {
    await expect(setup().run('me', SESSION_H, '/wms/zones').result).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('lets registration through without a device token (the code is checked by the service)', async () => {
    const { run, floorAuth } = setup();
    await expect(run('register').result).resolves.toBe(true);
    expect(floorAuth.authenticateDevice).not.toHaveBeenCalled();
  });

  it('requires a device token for device routes', async () => {
    await expect(setup().run('device').result).rejects.toThrow('DEVICE_UNKNOWN');
  });

  it('passes on revoked / expired / unknown device errors unchanged', async () => {
    for (const code of ['DEVICE_REVOKED', 'DEVICE_TOKEN_EXPIRED', 'DEVICE_UNKNOWN'] as const) {
      const { run } = setup({
        authenticateDevice: jest.fn(async () => {
          throw new WmsError(code, 'nope');
        }),
      });
      await expect(run('device', DEVICE_H).result).rejects.toThrow(code);
    }
  });

  it('attaches the device and stops at device level', async () => {
    const { run, floorAuth } = setup();
    const { result, request } = run('device', DEVICE_H);
    await expect(result).resolves.toBe(true);
    expect(request.floorDevice).toBe(DEVICE);
    expect(floorAuth.authenticateSession).not.toHaveBeenCalled();
  });

  it('requires a session token for session routes', async () => {
    await expect(setup().run('me', DEVICE_H).result).rejects.toThrow('SESSION_INVALID');
  });

  it('allows idle sessions only on session_locked routes', async () => {
    const { run, floorAuth } = setup();
    await run('unlock', SESSION_H).result;
    expect(floorAuth.authenticateSession).toHaveBeenLastCalledWith(DEVICE, 'sess-token', {
      allowIdle: true,
    });
    await run('me', SESSION_H).result;
    expect(floorAuth.authenticateSession).toHaveBeenLastCalledWith(DEVICE, 'sess-token', {
      allowIdle: false,
    });
  });

  it('sets wmsActor so cost fields are stripped for floor users', async () => {
    const { result, request } = setup().run('me', SESSION_H);
    await result;
    expect(request.wmsActor).toBe(SESSION.actor);
    expect(request.wmsActor?.locationIds).toEqual(['blr']);
  });

  it('enforces declared permissions against the floor actor', async () => {
    await expect(setup().run('putaway', SESSION_H).result).resolves.toBe(true);
    await expect(setup().run('adjust', SESSION_H).result).rejects.toThrow(
      'Missing permission: wms.stock.adjust',
    );
  });

  it('requires a supervisor token where declared', async () => {
    await expect(setup().run('override', SESSION_H).result).rejects.toThrow(
      'Supervisor override required',
    );
    const { run, floorAuth } = setup();
    const { result, request } = run('override', {
      ...SESSION_H,
      'x-floor-supervisor': 'sup-token',
    });
    await expect(result).resolves.toBe(true);
    expect(floorAuth.authenticateSupervisor).toHaveBeenCalledWith(
      DEVICE,
      SESSION,
      'sup-token',
      'wms.packing.override_weight',
    );
    expect(request.floorSupervisor?.supervisorUserId).toBe('u9');
  });

  it('ignores the dev x-wms-user header entirely', async () => {
    await expect(
      setup().run('me', { 'x-wms-user': 'admin', 'x-organisation-id': 'org' }).result,
    ).rejects.toThrow('DEVICE_UNKNOWN');
  });
});
