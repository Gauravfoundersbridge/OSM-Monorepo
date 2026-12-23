import { Module } from '@nestjs/common';
import { ChannelsModule } from '../channels/channels.module';
import { InventorySyncJobService } from './inventory-sync-job.service';
import { InventorySyncController } from './inventory-sync.controller';
import { InventorySyncService } from './inventory-sync.service';

/** Inventory push to channels (Phase 10, Build Spec 1 §8.3, §10). */
@Module({
  imports: [ChannelsModule],
  controllers: [InventorySyncController],
  providers: [InventorySyncService, InventorySyncJobService],
  exports: [InventorySyncService],
})
export class InventorySyncModule {}
