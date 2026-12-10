import { PATH_METADATA } from '@nestjs/common/constants';
import { CouriersController } from './couriers.controller';

describe('CouriersController', () => {
  it('serves /v1/couriers, /v1/courier-accounts', () => {
    expect([Reflect.getMetadata(PATH_METADATA, CouriersController)].flat()).toEqual([
      'couriers',
      'courier-accounts',
    ]);
  });

  it('returns an empty tenant-scoped page until the couriers tables exist', () => {
    expect(new CouriersController().list('11111111-1111-4111-8111-111111111111')).toEqual({
      items: [],
      nextCursor: null,
      total: 0,
      facets: {},
    });
  });
});
