import { PATH_METADATA } from '@nestjs/common/constants';
import { ShipmentsController } from './shipments.controller';

describe('ShipmentsController', () => {
  it('serves /v1/shipments', () => {
    expect([Reflect.getMetadata(PATH_METADATA, ShipmentsController)].flat()).toEqual(['shipments']);
  });

  it('only matches UUIDs on record routes, so /shipments/export and friends are not captured', () => {
    const recordPath = Reflect.getMetadata(
      PATH_METADATA,
      ShipmentsController.prototype.record,
    ) as string;
    expect(recordPath).toBe(':id([0-9a-fA-F-]{36})');
  });
});
