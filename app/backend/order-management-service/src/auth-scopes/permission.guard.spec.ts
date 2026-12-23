import 'reflect-metadata';
import { Controller, ExecutionContext, ForbiddenException, Get, Post } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { claimsFromRequest } from './claims';
import { PermissionGuard } from './permission.guard';
import { DEFAULT_ROLE_TEMPLATES, grants, OMS_PERMISSIONS } from './permissions';
import { PermissionArea, RequirePermission } from './require-permission.decorator';
import { RoleTemplatesService } from './role-templates.service';

@Controller('x')
@PermissionArea('oms.orders.read', 'oms.orders.edit')
class Demo {
  @Get() read() {}
  @Post() write() {}
  @Post('cancel') @RequirePermission('oms.orders.cancel') cancel() {}
}
class Plain {
  open() {}
}

const jwt = (payload: object) =>
  `Bearer h.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.sig`;

const ctx = (handler: () => void, cls: unknown, method: string, auth?: string, path = '/v1/x') =>
  ({
    getType: () => 'http',
    getHandler: () => handler,
    getClass: () => cls,
    switchToHttp: () => ({
      getRequest: () => ({
        method,
        path,
        headers: auth ? { authorization: auth } : {},
      }),
    }),
  }) as unknown as ExecutionContext;

const roles = {
  permissionsFor: jest.fn(async (_org: string | null, role: string) =>
    role === 'support' ? DEFAULT_ROLE_TEMPLATES.find((t) => t.role === 'support')!.permissions : [],
  ),
} as unknown as RoleTemplatesService;

const guard = new PermissionGuard(new Reflector(), roles);
const p = Demo.prototype;

describe('PermissionGuard', () => {
  const prev = process.env.OMS_PERMISSIONS;
  afterEach(() => (process.env.OMS_PERMISSIONS = prev));

  describe('enforce', () => {
    beforeEach(() => (process.env.OMS_PERMISSIONS = 'enforce'));

    it('allows handlers without a permission', async () => {
      await expect(guard.canActivate(ctx(Plain.prototype.open, Plain, 'GET'))).resolves.toBe(true);
    });

    it('GET needs the area read code, POST the write code', async () => {
      const token = jwt({ perms: ['oms.orders.read'] });
      await expect(guard.canActivate(ctx(p.read, Demo, 'GET', token))).resolves.toBe(true);
      await expect(guard.canActivate(ctx(p.write, Demo, 'POST', token))).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('handler code wins over the area', async () => {
      const token = jwt({ perms: ['oms.orders.edit'] });
      await expect(guard.canActivate(ctx(p.cancel, Demo, 'POST', token))).rejects.toThrow(
        'oms.orders.cancel',
      );
      await expect(
        guard.canActivate(ctx(p.cancel, Demo, 'POST', jwt({ perms: ['oms.orders.*'] }))),
      ).resolves.toBe(true);
    });

    it('expands a role claim through the role template', async () => {
      const support = jwt({ role: 'support', org: 'o1' });
      await expect(guard.canActivate(ctx(p.read, Demo, 'GET', support))).resolves.toBe(true);
      await expect(guard.canActivate(ctx(p.cancel, Demo, 'POST', support))).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(roles.permissionsFor).toHaveBeenCalledWith('o1', 'support');
    });

    it('no claims → 403', async () => {
      await expect(guard.canActivate(ctx(p.read, Demo, 'GET'))).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      await expect(
        guard.canActivate(ctx(p.read, Demo, 'GET', 'Bearer opaque-token')),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('leaves /v1/public/* to the API key guard', async () => {
      await expect(
        guard.canActivate(ctx(p.cancel, Demo, 'POST', undefined, '/v1/public/orders/1/cancel')),
      ).resolves.toBe(true);
    });
  });

  it('log-only mode never refuses', async () => {
    process.env.OMS_PERMISSIONS = '';
    await expect(guard.canActivate(ctx(p.cancel, Demo, 'POST'))).resolves.toBe(true);
    await expect(
      guard.canActivate(ctx(p.cancel, Demo, 'POST', jwt({ perms: ['oms.orders.read'] }))),
    ).resolves.toBe(true);
  });
});

describe('permissions', () => {
  it('grants exact, module wildcard and oms.*', () => {
    expect(grants(['oms.orders.read'], 'oms.orders.read')).toBe(true);
    expect(grants(['oms.orders.*'], 'oms.orders.cancel')).toBe(true);
    expect(grants(['oms.*'], 'oms.refunds.execute')).toBe(true);
    expect(grants(['oms.orders.*'], 'oms.ordersx.read')).toBe(false);
    expect(grants([], 'oms.orders.read')).toBe(false);
  });

  it('role templates use only known codes, support cannot cancel or reveal PII', () => {
    const known = new Set<string>([...OMS_PERMISSIONS, 'oms.*']);
    for (const t of DEFAULT_ROLE_TEMPLATES)
      for (const code of t.permissions) expect(known.has(code)).toBe(true);
    const support = DEFAULT_ROLE_TEMPLATES.find((t) => t.role === 'support')!.permissions;
    expect(grants(support, 'oms.orders.cancel')).toBe(false);
    expect(grants(support, 'oms.customers.reveal_pii')).toBe(false);
    const viewer = DEFAULT_ROLE_TEMPLATES.find((t) => t.role === 'viewer')!.permissions;
    expect(viewer.every((c) => c.endsWith('.read'))).toBe(true);
  });

  it('claims parser tolerates junk', () => {
    expect(claimsFromRequest({ headers: {} })).toBeNull();
    expect(claimsFromRequest({ headers: { authorization: 'Bearer a.!!!.c' } })).toBeNull();
    expect(
      claimsFromRequest({ headers: { authorization: jwt({ location_ids: ['l1'], perms: 'x' }) } }),
    ).toMatchObject({ locationIds: ['l1'], perms: [] });
  });
});
