import { PATH_METADATA } from '@nestjs/common/constants';
import {
  CourierServiceabilitySyncController,
  ServiceabilityController,
  ShippingServiceabilityController,
} from './serviceability.controller';

describe('Serviceability controllers', () => {
  const path = (target: object) => [Reflect.getMetadata(PATH_METADATA, target)].flat();

  it('keep /v1/couriers/serviceability and /v1/serviceability, add the §11 lookup and sync paths', () => {
    expect(path(ServiceabilityController)).toEqual(['couriers/serviceability', 'serviceability']);
    expect(path(ShippingServiceabilityController)).toEqual(['shipping/serviceability']);
    expect(path(CourierServiceabilitySyncController)).toEqual(['courier-accounts']);
    expect(
      Reflect.getMetadata(PATH_METADATA, CourierServiceabilitySyncController.prototype.sync),
    ).toBe(':id/sync-serviceability');
  });
});
