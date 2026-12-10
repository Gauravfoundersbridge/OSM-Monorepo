import {
  BadRequestException,
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import { RequirePermission, PublicInDev } from '../common/decorators/access.decorators';
import { AccessService } from './access.service';
import { actorFromScopes } from './actor-from-scopes';
import { UserLocationScope } from './entities/user-location-scope.entity';
import { WmsAccessGuard } from './wms-access.guard';

const ORG = '00000000-0000-4000-8000-000000000001';
const BLR = '11111111-1111-4111-8111-111111111111';
const DEL = '22222222-2222-4222-8222-222222222222';

function scope(partial: Partial<UserLocationScope>): UserLocationScope {
  return {
    organisationId: ORG,
    userId: '00000000-0000-4000-8000-000000000101',
    employeeCode: 'mgr.blr',
    displayName: 'Manager',
    roleCode: 'warehouse_manager',
    locationId: BLR,
    isActive: true,
    ...partial,
  } as UserLocationScope;
}

class Handlers {
  @RequirePermission('wms.read') read(): void {}
  @RequirePermission('wms.valuation.read') valuation(): void {}
  @PublicInDev() devUsers(): void {}
  undeclared(): void {}
}

function setup(authDisabled = true, scopes: UserLocationScope[] = [scope({})]) {
  const config = { getOrThrow: () => ({ authDisabled }) } as unknown as ConfigService;
  const access = {
    resolveActor: jest.fn(async () => actorFromScopes(scopes)),
  } as unknown as AccessService;
  const guard = new WmsAccessGuard(new Reflector(), config, access);
  const run = (handler: keyof Handlers, req: Partial<Request>) => {
    const request = {
      path: '/wms/x',
      headers: { 'x-organisation-id': ORG, 'x-wms-user': 'mgr.blr' },
      params: {},
      query: {},
      body: {},
      ...req,
    } as Request;
    const context = {
      getHandler: () => Handlers.prototype[handler],
      getClass: () => Handlers,
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
    return { result: guard.canActivate(context), request };
  };
  return { run };
}

describe('WmsAccessGuard', () => {
  it('ignores non-/wms routes such as /health', async () => {
    await expect(setup().run('undeclared', { path: '/health' }).result).resolves.toBe(true);
  });

  it('denies handlers without a declared permission', async () => {
    await expect(setup().run('undeclared', {}).result).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('allows a permitted user and attaches the actor', async () => {
    const { result, request } = setup().run('read', {});
    await expect(result).resolves.toBe(true);
    expect(request.wmsActor?.roles).toEqual(['warehouse_manager']);
  });

  it('refuses a missing permission', async () => {
    await expect(setup().run('valuation', {}).result).rejects.toThrow(
      'Missing permission: wms.valuation.read',
    );
  });

  it('requires the organisation header and the dev user header', async () => {
    await expect(
      setup().run('read', { headers: { 'x-wms-user': 'a' } }).result,
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      setup().run('read', { headers: { 'x-organisation-id': ORG } }).result,
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('refuses unknown users', async () => {
    await expect(setup(true, []).run('read', {}).result).rejects.toThrow(/Unknown or inactive/);
  });

  it('rejects the dev header when auth is enabled', async () => {
    await expect(setup(false).run('read', {}).result).rejects.toThrow(
      /only accepted while AUTH_DISABLED/,
    );
  });

  it('enforces location scope on query, params and body', async () => {
    const { run } = setup();
    await expect(run('read', { query: { location_id: BLR } }).result).resolves.toBe(true);
    await expect(run('read', { query: { location_id: DEL } }).result).rejects.toThrow(
      /outside your scope/,
    );
    await expect(run('read', { params: { locationId: DEL } }).result).rejects.toThrow(
      /outside your scope/,
    );
    await expect(run('read', { body: { location_id: DEL } }).result).rejects.toThrow(
      /outside your scope/,
    );
  });

  it('lets all-location users (location_id null) act anywhere', async () => {
    const { run } = setup(true, [scope({ roleCode: 'ops_head', locationId: null })]);
    await expect(run('read', { query: { location_id: DEL } }).result).resolves.toBe(true);
  });

  it('opens PublicInDev routes only while auth is disabled', async () => {
    await expect(setup(true).run('devUsers', { headers: {} }).result).resolves.toBe(true);
    await expect(setup(false).run('devUsers', { headers: {} }).result).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});
