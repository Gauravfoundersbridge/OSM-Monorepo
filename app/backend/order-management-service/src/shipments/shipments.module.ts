import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CourierAccount } from '../couriers/courier-account.entity';
import { Location } from '../master-data/entities/location.entity';
import { OrderLine } from '../orders/entities/order-line.entity';
import { Order } from '../orders/entities/order.entity';
import { ShippingModule } from '../shipping/shipping.module';
import { Manifest, ManifestItem, Pickup } from './entities/manifest.entity';
import {
  Shipment,
  ShipmentItem,
  ShipmentPackage,
  ShipmentStatusHistory,
  ShippingFile,
} from './entities/shipment.entity';
import {
  ShipmentNotification,
  ShipmentTrackingEvent,
  TrackingPageSettings,
} from './entities/tracking.entity';
import { OrderShipmentsController, ShipmentsController } from './shipments.controller';
import { ShipmentsService } from './shipments.service';

/** Shipments (P3, Build Spec 1 §6.2–6.4). */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      Shipment,
      ShipmentPackage,
      ShipmentItem,
      ShipmentStatusHistory,
      ShippingFile,
      Manifest,
      ManifestItem,
      Pickup,
      ShipmentTrackingEvent,
      ShipmentNotification,
      TrackingPageSettings,
      Order,
      OrderLine,
      CourierAccount,
      Location,
    ]),
    ShippingModule,
  ],
  controllers: [ShipmentsController, OrderShipmentsController],
  providers: [ShipmentsService],
  exports: [ShipmentsService, TypeOrmModule],
})
export class ShipmentsModule {}
