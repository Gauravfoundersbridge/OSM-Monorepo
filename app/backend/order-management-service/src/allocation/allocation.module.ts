import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CourierAccount } from '../couriers/courier-account.entity';
import { CouriersModule } from '../couriers/couriers.module';
import { Location } from '../master-data/entities/location.entity';
import { Pincode } from '../master-data/entities/pincode.entity';
import { Sku } from '../master-data/entities/sku.entity';
import { Order } from '../orders/entities/order.entity';
import { SettingsModule } from '../settings/settings.module';
import { ShippingModule } from '../shipping/shipping.module';
import {
  AllocationRulesController,
  CourierPerformanceController,
  LocationChannelRulesController,
  OrderAllocationController,
  StockStubController,
} from './allocation.controller';
import { AllocationPlanner } from './allocation-planner';
import { AllocationRulesService } from './allocation-rules.service';
import { AllocationSettingsReader } from './allocation-settings';
import { AllocationService } from './allocation.service';
import { CourierPerformanceService } from './courier-performance.service';
import { ALLOCATION_ENTITIES } from './entities/allocation.entities';
import { INVENTORY_PORT } from './inventory/inventory.port';
import { StubInventoryAdapter } from './inventory/stub-inventory.adapter';
import { StockStubService } from './stock-stub.service';

/**
 * Allocation (Phase 5, Build Spec 1 §6.1, §8.7, §10): warehouse + courier allocation, decision
 * log, split, rules + simulation, courier performance, and the WMS stand-in behind `InventoryPort`.
 * Depends on couriers / shipping / settings only, so orders and shipments can import it.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      ...ALLOCATION_ENTITIES,
      Order,
      Location,
      Sku,
      Pincode,
      CourierAccount,
    ]),
    CouriersModule,
    ShippingModule,
    SettingsModule,
  ],
  controllers: [
    OrderAllocationController,
    AllocationRulesController,
    CourierPerformanceController,
    StockStubController,
    LocationChannelRulesController,
  ],
  providers: [
    AllocationService,
    AllocationPlanner,
    AllocationSettingsReader,
    AllocationRulesService,
    CourierPerformanceService,
    StockStubService,
    { provide: INVENTORY_PORT, useClass: StubInventoryAdapter },
  ],
  exports: [AllocationService],
})
export class AllocationModule {}
