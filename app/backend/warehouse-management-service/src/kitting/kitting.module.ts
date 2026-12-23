import { Module } from '@nestjs/common';
import { InventoryModule } from '../inventory/inventory.module';
import { KittingController } from './kitting.controller';
import { KittingService } from './kitting.service';

/** P9 — kitting: build and break bundles from their components. */
@Module({
  imports: [InventoryModule],
  controllers: [KittingController],
  providers: [KittingService],
  exports: [KittingService],
})
export class KittingModule {}
