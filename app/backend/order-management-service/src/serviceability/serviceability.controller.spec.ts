import { PATH_METADATA } from '@nestjs/common/constants';
import { ServiceabilityController } from './serviceability.controller';

describe('ServiceabilityController', () => {
  it('serves /v1/couriers/serviceability, /v1/serviceability', () => {
    expect([Reflect.getMetadata(PATH_METADATA, ServiceabilityController)].flat()).toEqual([
      'couriers/serviceability',
      'serviceability',
    ]);
  });

  it('returns an empty tenant-scoped page until the serviceability tables exist', () => {
    expect(new ServiceabilityController().list('11111111-1111-4111-8111-111111111111')).toEqual({
      items: [],
      nextCursor: null,
      total: 0,
      facets: {},
    });
  });
});
