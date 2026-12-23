import { Module } from '@nestjs/common';
import { InventoryModule } from '../inventory/inventory.module';
import { CountsController } from './counts.controller';
import { CountsService } from './counts.service';

/** P9 — cycle counts: plans, tasks, recounts, variance approval, accuracy. */
@Module({
  imports: [InventoryModule],
  controllers: [CountsController],
  providers: [CountsService],
  exports: [CountsService],
})
export class CountsModule {}
