import { Module } from '@nestjs/common';
import { ChannelsModule } from '../channels/channels.module';
import { InventorySyncModule } from '../inventory-sync/inventory-sync.module';
import { OrdersModule } from '../orders/orders.module';
import { ListingsController } from './listings.controller';
import { ListingsService } from './listings.service';

/** Channel listings + SKU mapping (Phase 10, Build Spec 1 §8.2). */
@Module({
  imports: [ChannelsModule, InventorySyncModule, OrdersModule],
  controllers: [ListingsController],
  providers: [ListingsService],
  exports: [ListingsService],
})
export class ListingsModule {}
