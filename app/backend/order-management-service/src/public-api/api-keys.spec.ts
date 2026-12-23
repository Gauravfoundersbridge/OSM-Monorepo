import 'reflect-metadata';
import {
  ExecutionContext,
  ForbiddenException,
  HttpException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RequirePermission } from '../auth-scopes/require-permission.decorator';
import { ApiKeyGuard, KeyRateLimiter } from './api-key.guard';
import { API_KEY_PREFIX, displayPrefix, generateApiKey, hashApiKey } from './api-keys';
import { ApiKeysService } from './api-keys.service';

class Handlers {
  @RequirePermission('oms.orders.read') create() {}
  @RequirePermission('oms.orders.cancel') cancel() {}
}

describe('API key helpers', () => {
  it('generates prefixed random keys and hashes them with SHA-256', () => {
    const a = generateApiKey();
    const b = generateApiKey();
    expect(a.startsWith(API_KEY_PREFIX)).toBe(true);
    expect(a).not.toBe(b);
    expect(hashApiKey(a)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashApiKey(a)).toBe(hashApiKey(a));
    expect(displayPrefix(a)).toHaveLength(API_KEY_PREFIX.length + 4);
  });
});

describe('ApiKeysService', () => {
  const repo = {
    save: jest.fn(async (row) => ({ id: 'k1', createdAt: new Date(), ...row })),
    create: jest.fn((row) => row),
    findOne: jest.fn(),
    update: jest.fn(),
  };
  const service = new ApiKeysService(repo as never);

  it('stores only the hash and returns the key once', async () => {
    const created = await service.create('org', { name: ' Website ' }, null);
    expect(created.key.startsWith(API_KEY_PREFIX)).toBe(true);
    const saved = repo.save.mock.calls[0][0];
    expect(saved.keyHash).toBe(hashApiKey(created.key));
    expect(saved).not.toHaveProperty('key');
    expect(created).not.toHaveProperty('keyHash');
    expect(saved.name).toBe('Website');
    expect(saved.scopes).toEqual(['orders.read', 'orders.write', 'tracking.read']);
  });

  it('resolves by hash, ignoring revoked keys', async () => {
    repo.findOne.mockResolvedValueOnce(null);
    expect(await service.resolve('osm_live_nope')).toBeNull();
    const where = repo.findOne.mock.calls.at(-1)[0].where;
    expect(where.keyHash).toBe(hashApiKey('osm_live_nope'));
    expect(where.revokedAt).toBeDefined();
    expect(await service.resolve('x'.repeat(300))).toBeNull();
  });
});

describe('KeyRateLimiter', () => {
  it('limits per key per minute', () => {
    const l = new KeyRateLimiter();
    expect(l.take('a', 2, 0)).toBe(0);
    expect(l.take('a', 2, 1)).toBe(0);
    expect(l.take('a', 2, 2)).toBeGreaterThan(0);
    expect(l.take('b', 2, 2)).toBe(0);
    expect(l.take('a', 2, 60_001)).toBe(0);
  });
});

describe('ApiKeyGuard', () => {
  const key = {
    id: 'k1',
    organisationId: 'org-1',
    scopes: ['orders.read'],
    rateLimitPerMin: 1,
  };
  const keys = { resolve: jest.fn() };
  const guard = new ApiKeyGuard(keys as never, new Reflector());
  const ctx = (handler: () => void, headers: Record<string, string>) => {
    const req = { method: 'POST', headers: { ...headers } };
    const res = { setHeader: jest.fn() };
    return {
      req,
      c: {
        getHandler: () => handler,
        getClass: () => Handlers,
        switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }),
      } as unknown as ExecutionContext,
    };
  };

  it('needs a valid key', async () => {
    await expect(guard.canActivate(ctx(Handlers.prototype.create, {}).c)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    keys.resolve.mockResolvedValueOnce(null);
    await expect(
      guard.canActivate(ctx(Handlers.prototype.create, { 'x-api-key': 'bad' }).c),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('sets the tenant from the key, overriding the caller', async () => {
    keys.resolve.mockResolvedValueOnce({ ...key, id: 'k-tenant', rateLimitPerMin: 100 });
    const { c, req } = ctx(Handlers.prototype.create, {
      'x-api-key': 'k',
      'x-organisation-id': 'someone-else',
    });
    await expect(guard.canActivate(c)).resolves.toBe(true);
    expect(req.headers['x-organisation-id']).toBe('org-1');
  });

  it('checks the scope and the rate limit', async () => {
    keys.resolve.mockResolvedValue({ ...key, id: 'k-scope', rateLimitPerMin: 100 });
    await expect(
      guard.canActivate(ctx(Handlers.prototype.cancel, { 'x-api-key': 'k' }).c),
    ).rejects.toBeInstanceOf(ForbiddenException);
    keys.resolve.mockResolvedValue({ ...key, id: 'k-rate', rateLimitPerMin: 1 });
    await guard.canActivate(ctx(Handlers.prototype.create, { 'x-api-key': 'k' }).c);
    await expect(
      guard.canActivate(ctx(Handlers.prototype.create, { 'x-api-key': 'k' }).c),
    ).rejects.toBeInstanceOf(HttpException);
  });
});
