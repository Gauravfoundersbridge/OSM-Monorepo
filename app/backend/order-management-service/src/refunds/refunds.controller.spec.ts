import { PATH_METADATA } from '@nestjs/common/constants';
import { RefundsController } from './refunds.controller';

describe('RefundsController', () => {
  it('serves /v1/refunds', () => {
    expect([Reflect.getMetadata(PATH_METADATA, RefundsController)].flat()).toEqual(['refunds']);
  });

  it('returns an empty tenant-scoped page until the refunds tables exist', () => {
    expect(new RefundsController().list('11111111-1111-4111-8111-111111111111')).toEqual({
      items: [],
      nextCursor: null,
      total: 0,
      facets: {},
    });
  });
});
