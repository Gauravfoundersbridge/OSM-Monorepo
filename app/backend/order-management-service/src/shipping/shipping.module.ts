import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CouriersModule } from '../couriers/couriers.module';
import { Location } from '../master-data/entities/location.entity';
import { Pincode } from '../master-data/entities/pincode.entity';
import { RateCardsModule } from '../rate-cards/rate-cards.module';
import { ServiceabilityModule } from '../serviceability/serviceability.module';
import { ShippingRatesController } from './shipping.controller';
import { ShippingRatesService } from './shipping-rates.service';

/** Rate calculator across courier accounts (P2-06). */
@Module({
  imports: [
    TypeOrmModule.forFeature([Location, Pincode]),
    CouriersModule,
    RateCardsModule,
    ServiceabilityModule,
  ],
  controllers: [ShippingRatesController],
  providers: [ShippingRatesService],
  exports: [ShippingRatesService],
})
export class ShippingModule {}
