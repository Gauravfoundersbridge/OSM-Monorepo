import { PATH_METADATA } from '@nestjs/common/constants';
import { RtoController } from './rto.controller';

describe('RtoController', () => {
  it('serves /v1/returns/rto', () => {
    expect([Reflect.getMetadata(PATH_METADATA, RtoController)].flat()).toEqual(['returns/rto']);
  });

  it('returns an empty tenant-scoped page until the rto tables exist', () => {
    expect(new RtoController().list('11111111-1111-4111-8111-111111111111')).toEqual({
      items: [],
      nextCursor: null,
      total: 0,
      facets: {},
    });
  });
});
