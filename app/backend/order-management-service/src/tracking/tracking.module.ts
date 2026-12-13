import { BullModule } from '@nestjs/bull';
import { Module } from '@nestjs/common';
import { NdrModule } from '../ndr/ndr.module';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SettingsModule } from '../settings/settings.module';
import { ShipmentNotification, ShipmentTrackingEvent } from '../shipments/entities/tracking.entity';
import { ShippingModule } from '../shipping/shipping.module';
import { SHIPMENT_TRACKING_REFRESHER } from '../shipments/shipments.service';
import { ShipmentNotificationService } from './notifications/shipment-notification.service';
import { TrackingIngestService } from './tracking-ingest.service';
import { TrackingPollerService } from './tracking-poller.service';
import {
  CourierWebhookController,
  ShipmentTrackingController,
  TrackingController,
} from './tracking.controller';
import { TrackingService } from './tracking.service';

/** Tracking and customer notifications (Phase 4, Build Spec 1 §6.5). */
@Module({
  imports: [
    TypeOrmModule.forFeature([ShipmentTrackingEvent, ShipmentNotification]),
    BullModule.registerQueue({ name: 'notifications' }),
    SettingsModule,
    ShippingModule,
    NdrModule,
  ],
  controllers: [TrackingController, ShipmentTrackingController, CourierWebhookController],
  providers: [
    TrackingService,
    TrackingIngestService,
    ShipmentNotificationService,
    TrackingPollerService,
    // Bulk "refresh tracking" on the shipments list resolves this token (no module cycle).
    { provide: SHIPMENT_TRACKING_REFRESHER, useExisting: TrackingService },
  ],
  exports: [TrackingService, TrackingIngestService],
})
export class TrackingModule {}
