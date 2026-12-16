import { PATH_METADATA } from '@nestjs/common/constants';
import { PickupsController } from './pickups.controller';

describe('PickupsController', () => {
  it('serves /v1/shipments/pickups, /v1/pickups', () => {
    expect([Reflect.getMetadata(PATH_METADATA, PickupsController)].flat()).toEqual([
      'shipments/pickups',
      'pickups',
    ]);
  });
});
