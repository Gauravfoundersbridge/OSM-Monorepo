import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Location } from './entities/location.entity';
import { Pincode } from './entities/pincode.entity';
import { Sku } from './entities/sku.entity';
import { LocationsController, PincodesController, SkusController } from './master-data.controller';
import { MasterDataService } from './master-data.service';
import { PincodesService } from './pincodes.service';
import { PickupLocationsService } from './pickup-locations.service';
import { CourierAccount } from '../couriers/courier-account.entity';

/** Master data stubs: locations, SKUs, pincodes (P1-09). */
@Module({
  imports: [TypeOrmModule.forFeature([Location, Sku, Pincode, CourierAccount])],
  controllers: [LocationsController, SkusController, PincodesController],
  providers: [MasterDataService, PincodesService, PickupLocationsService],
  exports: [MasterDataService, PincodesService, PickupLocationsService],
})
export class MasterDataModule {}
