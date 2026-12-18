import { Module } from '@nestjs/common';
import { FilesService } from '../files/files.service';
import { InventoryModule } from '../inventory/inventory.module';
import { DispatchService } from './dispatch.service';
import { OmsEventsService } from './oms-events.service';
import { OutboundController } from './outbound.controller';
import { OutboundSetupService } from './outbound-setup.service';
import { PackingController } from './packing.controller';
import { PackingService } from './packing.service';
import { PickingService } from './picking.service';
import { ReadyService } from './ready.service';
import { WavesService } from './waves.service';

const SERVICES = [
  OutboundSetupService,
  PickingService,
  ReadyService,
  WavesService,
  OmsEventsService,
  PackingService,
  DispatchService,
  FilesService,
];

/**
 * P7 — outbound I: ready-to-pick projection, wave rules, waves, pick lists, picking.
 * P8 — outbound II: packing, unpack, manifests, dispatch.
 */
@Module({
  imports: [InventoryModule],
  controllers: [OutboundController, PackingController],
  providers: SERVICES,
  exports: SERVICES,
})
export class OutboundModule {}
