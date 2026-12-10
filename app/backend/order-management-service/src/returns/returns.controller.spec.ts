import { PATH_METADATA } from '@nestjs/common/constants';
import { ReturnsController } from './returns.controller';

describe('ReturnsController', () => {
  it('serves /v1/returns', () => {
    expect([Reflect.getMetadata(PATH_METADATA, ReturnsController)].flat()).toEqual(['returns']);
  });

  it('returns an empty tenant-scoped page until the returns tables exist', () => {
    expect(new ReturnsController().list('11111111-1111-4111-8111-111111111111')).toEqual({
      items: [],
      nextCursor: null,
      total: 0,
      facets: {},
    });
  });
});
