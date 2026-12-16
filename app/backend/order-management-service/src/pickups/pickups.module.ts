import { Module } from '@nestjs/common';
import { ShipmentsModule } from '../shipments/shipments.module';
import { ShippingModule } from '../shipping/shipping.module';
import { PickupsController } from './pickups.controller';
import { PickupsService } from './pickups.service';

/** Pickups (P3, Build Spec 1 §6.4). */
@Module({
  imports: [ShipmentsModule, ShippingModule],
  controllers: [PickupsController],
  providers: [PickupsService],
  exports: [PickupsService],
})
export class PickupsModule {}
