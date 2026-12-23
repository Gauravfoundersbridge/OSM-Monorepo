import { Module } from '@nestjs/common';
import { FilesService } from '../files/files.service';
import { InboundModule } from '../inbound/inbound.module';
import { InventoryModule } from '../inventory/inventory.module';
import { TransfersController } from './transfers.controller';
import { TransfersService } from './transfers.service';

/** P9 — stock transfers: STN, approval, transfer wave, dispatch, receipt via GRN, disputes. */
@Module({
  imports: [InventoryModule, InboundModule],
  controllers: [TransfersController],
  providers: [TransfersService, FilesService],
  exports: [TransfersService],
})
export class TransfersModule {}
