import { PATH_METADATA } from '@nestjs/common/constants';
import { TrackingController } from './tracking.controller';

describe('TrackingController', () => {
  it('serves /v1/tracking', () => {
    expect([Reflect.getMetadata(PATH_METADATA, TrackingController)].flat()).toEqual(['tracking']);
  });

  it('returns an empty tenant-scoped page until the tracking tables exist', () => {
    expect(new TrackingController().list('11111111-1111-4111-8111-111111111111')).toEqual({
      items: [],
      nextCursor: null,
      total: 0,
      facets: {},
    });
  });
});
