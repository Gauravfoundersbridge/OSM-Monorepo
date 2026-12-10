import { PATH_METADATA } from '@nestjs/common/constants';
import { ManifestsController } from './manifests.controller';

describe('ManifestsController', () => {
  it('serves /v1/shipments/manifests, /v1/manifests', () => {
    expect([Reflect.getMetadata(PATH_METADATA, ManifestsController)].flat()).toEqual([
      'shipments/manifests',
      'manifests',
    ]);
  });

  it('returns an empty tenant-scoped page until the manifests tables exist', () => {
    expect(new ManifestsController().list('11111111-1111-4111-8111-111111111111')).toEqual({
      items: [],
      nextCursor: null,
      total: 0,
      facets: {},
    });
  });
});
