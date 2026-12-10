import { PATH_METADATA } from '@nestjs/common/constants';
import { InventorySyncController } from './inventory-sync.controller';

describe('InventorySyncController', () => {
  it('serves /v1/channels/inventory, /v1/inventory-sync', () => {
    expect([Reflect.getMetadata(PATH_METADATA, InventorySyncController)].flat()).toEqual([
      'channels/inventory',
      'inventory-sync',
    ]);
  });

  it('returns an empty tenant-scoped page until the inventory-sync tables exist', () => {
    expect(new InventorySyncController().list('11111111-1111-4111-8111-111111111111')).toEqual({
      items: [],
      nextCursor: null,
      total: 0,
      facets: {},
    });
  });
});
