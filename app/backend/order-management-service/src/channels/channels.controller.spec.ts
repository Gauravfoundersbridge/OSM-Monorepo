import { PATH_METADATA } from '@nestjs/common/constants';
import { ChannelsController } from './channels.controller';

describe('ChannelsController', () => {
  it('serves /v1/channels', () => {
    expect([Reflect.getMetadata(PATH_METADATA, ChannelsController)].flat()).toEqual(['channels']);
  });

  it('returns an empty tenant-scoped page until the channels tables exist', () => {
    expect(new ChannelsController().list('11111111-1111-4111-8111-111111111111')).toEqual({
      items: [],
      nextCursor: null,
      total: 0,
      facets: {},
    });
  });
});
