import { HttpException } from '@nestjs/common';
import { PATH_METADATA } from '@nestjs/common/constants';
import { OrderSettingsService } from './order-settings.service';
import { DEFAULT_ORDER_SETTINGS } from './order-settings.defaults';
import { SettingsController } from './settings.controller';

const ORG = '11111111-1111-4111-8111-111111111111';

describe('SettingsController', () => {
  const service = {
    view: jest.fn(async (organisationId: string) => ({
      organisationId,
      version: 0,
      ...DEFAULT_ORDER_SETTINGS,
    })),
    patch: jest.fn(async () => ({})),
  };
  const controller = new SettingsController(service as unknown as OrderSettingsService);

  it('serves /v1/settings and /v1/oms/settings', () => {
    expect([Reflect.getMetadata(PATH_METADATA, SettingsController)].flat()).toEqual([
      'settings',
      'oms/settings',
    ]);
  });

  it('returns every §8.8 section for the tenant with the version', async () => {
    const settings = await controller.get(ORG);
    expect(settings.organisationId).toBe(ORG);
    expect(settings.version).toBe(0);
    expect(Object.keys(settings)).toEqual(
      expect.arrayContaining([
        'confirmationAndRisk',
        'holds',
        'allocation',
        'cancellation',
        'sla',
        'invoicing',
        'packaging',
        'returns',
        'notifications',
      ]),
    );
    expect(settings.allocation.autoAllocateOnConfirm).toBe(false);
    expect(settings.allocation.balancedWeights).toEqual({
      cost: 0.4,
      tat: 0.3,
      delivered: 0.2,
      rto: 0.1,
    });
    expect(settings.allocation.splitAllowed).toBe(false);
  });

  it('PATCH needs the version (428) and passes it on', async () => {
    const actor = { source: 'user' as const, by: null };
    expect(() => controller.patch(ORG, 'sla', undefined, {}, actor)).toThrow(HttpException);
    await controller.patch(ORG, 'sla', '"3"', { confirmWithinHours: 12 }, actor);
    expect(service.patch).toHaveBeenCalledWith(ORG, 'sla', { confirmWithinHours: 12 }, 3, null);
  });
});
