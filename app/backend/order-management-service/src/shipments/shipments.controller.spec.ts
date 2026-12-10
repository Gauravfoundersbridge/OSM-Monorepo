import { PATH_METADATA } from '@nestjs/common/constants';
import { ShipmentsController } from './shipments.controller';

describe('ShipmentsController', () => {
  it('serves /v1/shipments', () => {
    expect([Reflect.getMetadata(PATH_METADATA, ShipmentsController)].flat()).toEqual(['shipments']);
  });

  it('returns an empty tenant-scoped page until the shipments tables exist', () => {
    expect(new ShipmentsController().list('11111111-1111-4111-8111-111111111111')).toEqual({
      items: [],
      nextCursor: null,
      total: 0,
      facets: {},
    });
  });
});
