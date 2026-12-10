import { PATH_METADATA } from '@nestjs/common/constants';
import { PickupsController } from './pickups.controller';

describe('PickupsController', () => {
  it('serves /v1/shipments/pickups, /v1/pickups', () => {
    expect([Reflect.getMetadata(PATH_METADATA, PickupsController)].flat()).toEqual([
      'shipments/pickups',
      'pickups',
    ]);
  });

  it('returns an empty tenant-scoped page until the pickups tables exist', () => {
    expect(new PickupsController().list('11111111-1111-4111-8111-111111111111')).toEqual({
      items: [],
      nextCursor: null,
      total: 0,
      facets: {},
    });
  });
});
