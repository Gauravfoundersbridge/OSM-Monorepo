import { PATH_METADATA } from '@nestjs/common/constants';
import { RateCardsController } from './rate-cards.controller';

describe('RateCardsController', () => {
  it('serves /v1/couriers/rate-cards, /v1/rate-cards', () => {
    expect([Reflect.getMetadata(PATH_METADATA, RateCardsController)].flat()).toEqual([
      'couriers/rate-cards',
      'rate-cards',
    ]);
  });

  it('returns an empty tenant-scoped page until the rate-cards tables exist', () => {
    expect(new RateCardsController().list('11111111-1111-4111-8111-111111111111')).toEqual({
      items: [],
      nextCursor: null,
      total: 0,
      facets: {},
    });
  });
});
