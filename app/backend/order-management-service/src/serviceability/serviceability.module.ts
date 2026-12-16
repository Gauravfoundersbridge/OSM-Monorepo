import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Pincode } from '../master-data/entities/pincode.entity';
import { ServiceabilityOverride } from './entities/serviceability-override.entity';
import { Serviceability } from './entities/serviceability.entity';
import {
  CourierServiceabilitySyncController,
  ServiceabilityController,
  ShippingServiceabilityController,
} from './serviceability.controller';
import { ServiceabilityService } from './serviceability.service';

/** Serviceability (P2-07, Build Spec 1 §8.6). Exports the check used by the rate calculator. */
@Module({
  imports: [TypeOrmModule.forFeature([Serviceability, ServiceabilityOverride, Pincode])],
  controllers: [
    ServiceabilityController,
    ShippingServiceabilityController,
    CourierServiceabilitySyncController,
  ],
  providers: [ServiceabilityService],
  exports: [ServiceabilityService],
})
export class ServiceabilityModule {}
