import { Module } from '@nestjs/common';
import { ManifestsModule } from './manifests/manifests.module';
import { PickupsModule } from './pickups/pickups.module';
import { ShipmentsModule } from './shipments/shipments.module';
import { TrackingModule } from './tracking/tracking.module';
import { NdrModule } from './ndr/ndr.module';
import { RtoModule } from './rto/rto.module';
import { ReturnsModule } from './returns/returns.module';
import { RefundsModule } from './refunds/refunds.module';
import { ListingsModule } from './listings/listings.module';
import { InventorySyncModule } from './inventory-sync/inventory-sync.module';
import { ChannelsModule } from './channels/channels.module';
import { RateCardsModule } from './rate-cards/rate-cards.module';
import { ServiceabilityModule } from './serviceability/serviceability.module';
import { AllocationModule } from './allocation/allocation.module';
import { CouriersModule } from './couriers/couriers.module';
import { SettingsModule } from './settings/settings.module';
import { ShippingModule } from './shipping/shipping.module';
import { ShippingDashboardModule } from './shipping-dashboard/shipping-dashboard.module';
import { PublicTrackingModule } from './public-tracking/public-tracking.module';
import { SlaModule } from './sla/sla.module';
import { InvoicingModule } from './invoicing/invoicing.module';
import { BoxPresetsModule } from './box-presets/box-presets.module';
import { PricingModule } from './pricing/pricing.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { ReportsModule } from './reports/reports.module';
import { PublicApiModule } from './public-api/public-api.module';
import { WebhooksModule } from './webhooks/webhooks.module';

/**
 * OMS sub-modules from Build Spec 1 §3 that have no tables yet (P1-17). Order matters: nested
 * paths (`shipments/manifests`, `returns/rto`, `channels/listings`, `couriers/rate-cards` …)
 * are registered before their parent so a later `GET <parent>/:id` route cannot capture them.
 */
@Module({
  imports: [
    ManifestsModule,
    PickupsModule,
    ShipmentsModule,
    TrackingModule,
    NdrModule,
    RtoModule,
    ReturnsModule,
    RefundsModule,
    ListingsModule,
    InventorySyncModule,
    ChannelsModule,
    RateCardsModule,
    ServiceabilityModule,
    AllocationModule,
    CouriersModule,
    SettingsModule,
    ShippingDashboardModule,
    PublicTrackingModule,
    ShippingModule,
    SlaModule,
    BoxPresetsModule,
    PricingModule,
    InvoicingModule,
    PublicApiModule,
    WebhooksModule,
    DashboardModule,
    ReportsModule,
  ],
})
export class OmsModulesModule {}
