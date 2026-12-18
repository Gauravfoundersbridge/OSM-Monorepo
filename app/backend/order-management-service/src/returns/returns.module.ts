import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CourierAccount } from '../couriers/courier-account.entity';
import { Location } from '../master-data/entities/location.entity';
import { RefundsModule } from '../refunds/refunds.module';
import { SettingsModule } from '../settings/settings.module';
import { ShipmentsModule } from '../shipments/shipments.module';
import { ShippingModule } from '../shipping/shipping.module';
import { ReturnsJobService } from './returns-job.service';
import { OrderReturnsController, ReturnsController } from './returns.controller';
import { RETURN_ENTITIES } from './returns.entities';
import { ReturnsService } from './returns.service';

/** Returns (Phase 7, Build Spec 1 §7.2; design note 08). */
@Module({
  imports: [
    TypeOrmModule.forFeature([...RETURN_ENTITIES, CourierAccount, Location]),
    RefundsModule,
    SettingsModule,
    ShippingModule,
    ShipmentsModule,
  ],
  controllers: [ReturnsController, OrderReturnsController],
  providers: [ReturnsService, ReturnsJobService],
  exports: [ReturnsService],
})
export class ReturnsModule {}
