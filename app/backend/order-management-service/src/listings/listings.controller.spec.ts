import { PATH_METADATA } from '@nestjs/common/constants';
import { ListingsController } from './listings.controller';

describe('ListingsController', () => {
  it('serves /v1/channels/listings, /v1/listings', () => {
    expect([Reflect.getMetadata(PATH_METADATA, ListingsController)].flat()).toEqual([
      'channels/listings',
      'listings',
    ]);
  });

  it('returns an empty tenant-scoped page until the listings tables exist', () => {
    expect(new ListingsController().list('11111111-1111-4111-8111-111111111111')).toEqual({
      items: [],
      nextCursor: null,
      total: 0,
      facets: {},
    });
  });
});
