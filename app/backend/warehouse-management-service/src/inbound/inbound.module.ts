import { Module } from '@nestjs/common';
import { FilesService } from '../files/files.service';
import { InventoryModule } from '../inventory/inventory.module';
import { ExpectationsService } from './expectations.service';
import { GrnsService } from './grns.service';
import { InboundController } from './inbound.controller';
import { PutawayService } from './putaway.service';
import { QcService } from './qc.service';

const SERVICES = [ExpectationsService, GrnsService, QcService, PutawayService, FilesService];

/** P5 — inbound: expected receipts, GRNs, QC, put-away rules and tasks, photos. */
@Module({
  imports: [InventoryModule],
  controllers: [InboundController],
  providers: SERVICES,
  exports: SERVICES,
})
export class InboundModule {}
