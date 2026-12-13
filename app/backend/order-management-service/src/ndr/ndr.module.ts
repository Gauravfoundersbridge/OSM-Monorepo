import { BullModule } from '@nestjs/bull';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CourierAccount } from '../couriers/courier-account.entity';
import { SettingsModule } from '../settings/settings.module';
import { ShippingModule } from '../shipping/shipping.module';
import { NdrJobService } from './ndr-job.service';
import { NdrController, ShipmentNdrController } from './ndr.controller';
import { NDR_ENTITIES } from './ndr.entities';
import { NdrService } from './ndr.service';

/**
 * NDR management (Phase 6, Build Spec 1 §7.1; design note 07). Depends on shipping (courier
 * adapters) and settings only, so tracking and shipments can import it.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([...NDR_ENTITIES, CourierAccount]),
    BullModule.registerQueue({ name: 'notifications' }),
    ShippingModule,
    SettingsModule,
  ],
  controllers: [NdrController, ShipmentNdrController],
  providers: [NdrService, NdrJobService],
  exports: [NdrService],
})
export class NdrModule {}
