import { PATH_METADATA } from '@nestjs/common/constants';
import { ManifestsController } from './manifests.controller';

describe('ManifestsController', () => {
  it('serves /v1/shipments/manifests, /v1/manifests', () => {
    expect([Reflect.getMetadata(PATH_METADATA, ManifestsController)].flat()).toEqual([
      'shipments/manifests',
      'manifests',
    ]);
  });
});
