import { PATH_METADATA } from '@nestjs/common/constants';
import { NdrController } from './ndr.controller';

describe('NdrController', () => {
  it('serves /v1/ndr', () => {
    expect([Reflect.getMetadata(PATH_METADATA, NdrController)].flat()).toEqual(['ndr']);
  });

  it('returns an empty tenant-scoped page until the ndr tables exist', () => {
    expect(new NdrController().list('11111111-1111-4111-8111-111111111111')).toEqual({
      items: [],
      nextCursor: null,
      total: 0,
      facets: {},
    });
  });
});
