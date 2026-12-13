import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';
import { FloorAuthGuard } from '../floor/floor-auth.guard';
import { ServiceAuthGuard } from './service-auth.guard';
import { AuthClient } from './service-clients';

function setup(authDisabled: boolean, floorResult: () => Promise<boolean>) {
  const config = { getOrThrow: () => ({ authDisabled }) } as unknown as ConfigService;
  const auth = { verify: jest.fn(async () => true) } as unknown as AuthClient;
  const floor = { canActivate: jest.fn(floorResult) } as unknown as FloorAuthGuard;
  const guard = new ServiceAuthGuard(config, auth, floor);
  const run = (path: string, headers: Record<string, string> = {}) =>
    guard.canActivate({
      switchToHttp: () => ({ getRequest: () => ({ path, headers }) as unknown as Request }),
    } as unknown as ExecutionContext);
  return { run, auth, floor };
}

const refuse = async (): Promise<boolean> => {
  throw new UnauthorizedException('DEVICE_UNKNOWN: Device token required');
};

describe('ServiceAuthGuard', () => {
  it.each([true, false])(
    'sends /floor/* to FloorAuthGuard and never lets it through on its own (AUTH_DISABLED=%s)',
    async (authDisabled) => {
      const { run, auth, floor } = setup(authDisabled, refuse);
      await expect(run('/floor/login', { authorization: 'Bearer platform' })).rejects.toThrow(
        'DEVICE_UNKNOWN',
      );
      await expect(run('/FLOOR/me')).rejects.toThrow('DEVICE_UNKNOWN');
      expect(floor.canActivate).toHaveBeenCalledTimes(2);
      expect(auth.verify).not.toHaveBeenCalled();
    },
  );

  it('lets /floor/* through only when FloorAuthGuard authenticated it', async () => {
    const { run } = setup(true, async () => true);
    await expect(run('/floor/me')).resolves.toBe(true);
  });

  it('keeps the existing behaviour for every other path', async () => {
    const dev = setup(true, refuse);
    await expect(dev.run('/wms/zones')).resolves.toBe(true);
    await expect(dev.run('/health')).resolves.toBe(true);
    expect(dev.floor.canActivate).not.toHaveBeenCalled();

    const prod = setup(false, refuse);
    await expect(prod.run('/wms/zones')).rejects.toThrow('Authorization header required');
    await expect(prod.run('/wms/zones', { authorization: 'Bearer x' })).resolves.toBe(true);
    await expect(prod.run('/flooring')).rejects.toThrow('Authorization header required');
    expect(prod.floor.canActivate).not.toHaveBeenCalled();
  });
});
