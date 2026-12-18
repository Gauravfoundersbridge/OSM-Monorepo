import { Module } from '@nestjs/common';
import { InventoryModule } from '../inventory/inventory.module';
import { OmsEventsService } from './oms-events.service';
import { OutboundController } from './outbound.controller';
import { OutboundSetupService } from './outbound-setup.service';
import { PickingService } from './picking.service';
import { ReadyService } from './ready.service';
import { WavesService } from './waves.service';

const SERVICES = [
  OutboundSetupService,
  PickingService,
  ReadyService,
  WavesService,
  OmsEventsService,
];

/** P7 — outbound I: ready-to-pick projection, wave rules, waves, pick lists, picking. */
@Module({
  imports: [InventoryModule],
  controllers: [OutboundController],
  providers: SERVICES,
  exports: SERVICES,
})
export class OutboundModule {}
