import {
  CourierConnectionController,
  CourierConnectionService,
} from './courier-connection.service';
import { CourierHealthService } from './adapters/courier-health';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CourierAccount } from '../couriers/courier-account.entity';
import { CouriersModule } from '../couriers/couriers.module';
import { CredentialsCipher } from '../couriers/credentials-cipher';
import { Location } from '../master-data/entities/location.entity';
import { Pincode } from '../master-data/entities/pincode.entity';
import { RateCardsModule } from '../rate-cards/rate-cards.module';
import { ServiceabilityModule } from '../serviceability/serviceability.module';
import { ShippingFile } from '../shipments/entities/shipment.entity';
import { CourierAdapterRegistry } from './adapters/courier-adapter.registry';
import { ShippingFilesController } from './shipping-files.controller';
import { ShippingFilesService } from './shipping-files.service';
import { ShippingRatesController } from './shipping.controller';
import { ShippingRatesService } from './shipping-rates.service';

/** Rate calculator (P2-06), courier adapters and stored shipping documents (P3). */
@Module({
  imports: [
    TypeOrmModule.forFeature([Location, Pincode, CourierAccount, ShippingFile]),
    CouriersModule,
    RateCardsModule,
    ServiceabilityModule,
  ],
  controllers: [ShippingRatesController, ShippingFilesController, CourierConnectionController],
  providers: [
    ShippingRatesService,
    CourierAdapterRegistry,
    CourierHealthService,
    CourierConnectionService,
    CredentialsCipher,
    ShippingFilesService,
  ],
  exports: [
    ShippingRatesService,
    CourierAdapterRegistry,
    ShippingFilesService,
    CourierHealthService,
  ],
})
export class ShippingModule {}
