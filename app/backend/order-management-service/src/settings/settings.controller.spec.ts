import { PATH_METADATA } from '@nestjs/common/constants';
import { SettingsController } from './settings.controller';

describe('SettingsController', () => {
  it('serves /v1/settings and /v1/oms/settings', () => {
    expect([Reflect.getMetadata(PATH_METADATA, SettingsController)].flat()).toEqual([
      'settings',
      'oms/settings',
    ]);
  });

  it('returns the §8.8 defaults for the tenant', () => {
    const settings = new SettingsController().get('11111111-1111-4111-8111-111111111111');
    expect(settings.organisationId).toBe('11111111-1111-4111-8111-111111111111');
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
  });
});
