import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { appConfig } from '../config/config';
import { Order } from '../orders/entities/order.entity';
import { OrderLine } from '../orders/entities/order-line.entity';
import { CreateOrdersAndOrderLines1765008000000 } from './migrations/1765008000000-CreateOrdersAndOrderLines';
import { OrderSpineV21765280000000 } from './migrations/1765280000000-OrderSpineV2';
import { StatusHistoryAndOutbox1765366400000 } from './migrations/1765366400000-StatusHistoryAndOutbox';
import {
  OrderLineStatusHistory,
  OrderStatusHistory,
} from '../orders/entities/order-status-history.entity';
import { OutboxEvent } from '../outbox/outbox-event.entity';
import { ImportJobsAndMappings1765370600000 } from './migrations/1765370600000-ImportJobsAndMappings';
import { ImportJob } from '../orders/import/import-job.entity';
import { ImportMappingTemplate } from '../orders/import/import-mapping.entity';
import { OrderHold } from '../orders/holds/order-hold.entity';
import { OrdersTrigramSearch1765370000000 } from './migrations/1765370000000-OrdersTrigramSearch';
import { OrderHolds1765370100000 } from './migrations/1765370100000-OrderHolds';
import { OutboxDispatchAndProcessedEvents1765370300000 } from './migrations/1765370300000-OutboxDispatchAndProcessedEvents';
import { ProcessedEvent } from '../outbox/processed-event.entity';
import { OrderNote } from '../orders/record/order-note.entity';
import { OrderNotes1765370200000 } from './migrations/1765370200000-OrderNotes';

import { Location } from '../master-data/entities/location.entity';
import { Sku } from '../master-data/entities/sku.entity';
import { Pincode } from '../master-data/entities/pincode.entity';
import { Customer } from '../customers/entities/customer.entity';
import { CustomerIdentity } from '../customers/entities/customer-identity.entity';
import { MasterDataStubs1765370400000 } from './migrations/1765370400000-MasterDataStubs';
import { Customers1765370500000 } from './migrations/1765370500000-Customers';
import { Serviceability } from '../serviceability/entities/serviceability.entity';
import { ServiceabilityOverride } from '../serviceability/entities/serviceability-override.entity';
import { Serviceability1765380100000 } from './migrations/1765380100000-Serviceability';
import { CourierAccount } from '../couriers/courier-account.entity';
import { RateCard, RateCardSlab, ZoneRuleRow } from '../rate-cards/rate-card.entity';
import { LocationPickupFields1765400000000 } from './migrations/1765400000000-LocationPickupFields';
import { ShippingCoreAndTracking1765390000000 } from './migrations/1765390000000-ShippingCoreAndTracking';
import {
  Shipment,
  ShipmentItem,
  ShipmentPackage,
  ShipmentStatusHistory,
  ShippingFile,
} from '../shipments/entities/shipment.entity';
import { Manifest, ManifestItem, Pickup } from '../shipments/entities/manifest.entity';
import {
  ShipmentNotification,
  ShipmentTrackingEvent,
  TrackingPageSettings,
} from '../shipments/entities/tracking.entity';
import { CourierAccountsAndRateCards1765380000000 } from './migrations/1765380000000-CourierAccountsAndRateCards';
import { Allocation1765410000000 } from './migrations/1765410000000-Allocation';
import { ALLOCATION_ENTITIES } from '../allocation/entities/allocation.entities';
import { SlaAndOrderSettings1765410100000 } from './migrations/1765410100000-SlaAndOrderSettings';
import { NdrManagement1765420000000 } from './migrations/1765420000000-NdrManagement';
import { NDR_ENTITIES } from '../ndr/ndr.entities';
import { RETURN_ENTITIES } from '../returns/returns.entities';
import { REFUND_ENTITIES } from '../refunds/refunds.entities';
import { RtoCase } from '../rto/rto.entities';
import { CUSTOMER_V2_ENTITIES } from '../customers/entities/customer-v2.entities';
import { CourierHealthAndAwbPool1765440000000 } from './migrations/1765440000000-CourierHealthAndAwbPool';
import { RiskPricingInvoicing1765450000000 } from './migrations/1765450000000-RiskPricingInvoicing';
import { ChannelsListingsInventory1765460000000 } from './migrations/1765460000000-ChannelsListingsInventory';
import { ApiKeysWebhooksRoles1765470000000 } from './migrations/1765470000000-ApiKeysWebhooksRoles';
import { CourierAwbPool } from '../couriers/courier-awb-pool.entity';
import { ReturnsRtoRefundsCustomers1765430000000 } from './migrations/1765430000000-ReturnsRtoRefundsCustomers';
import { OrderSettingsRow } from '../settings/order-settings.entity';
import { LocationCutoff, SlaBreach, SlaDefinition } from '../sla/entities/sla.entities';

/** Used by the TypeORM CLI (`npm run migration:run`) against the built `dist/`. */
const settings = appConfig();

export default new DataSource({
  type: 'postgres',
  host: settings.postgresHost,
  port: settings.postgresPort,
  username: settings.postgresUser,
  password: settings.postgresPassword,
  database: settings.postgresDatabase,
  entities: [
    Order,
    OrderLine,
    OrderStatusHistory,
    OrderLineStatusHistory,
    OutboxEvent,
    ImportJob,
    ImportMappingTemplate,
    OrderHold,
    ProcessedEvent,
    OrderNote,
    Location,
    Sku,
    Pincode,
    Customer,
    CustomerIdentity,
    Serviceability,
    ServiceabilityOverride,
    CourierAccount,
    RateCard,
    RateCardSlab,
    ZoneRuleRow,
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
    ...ALLOCATION_ENTITIES,
    OrderSettingsRow,
    SlaDefinition,
    LocationCutoff,
    SlaBreach,
    ...NDR_ENTITIES,
    ...RETURN_ENTITIES,
    ...REFUND_ENTITIES,
    RtoCase,
    ...CUSTOMER_V2_ENTITIES,
    CourierAwbPool,
  ],
  migrations: [
    CreateOrdersAndOrderLines1765008000000,
    OrderSpineV21765280000000,
    StatusHistoryAndOutbox1765366400000,
    OrdersTrigramSearch1765370000000,
    OrderHolds1765370100000,
    OrderNotes1765370200000,
    OutboxDispatchAndProcessedEvents1765370300000,
    MasterDataStubs1765370400000,
    Customers1765370500000,
    ImportJobsAndMappings1765370600000,
    CourierAccountsAndRateCards1765380000000,
    Serviceability1765380100000,
    ShippingCoreAndTracking1765390000000,
    LocationPickupFields1765400000000,
    Allocation1765410000000,
    SlaAndOrderSettings1765410100000,
    NdrManagement1765420000000,
    ReturnsRtoRefundsCustomers1765430000000,
    CourierHealthAndAwbPool1765440000000,
    RiskPricingInvoicing1765450000000,
    ChannelsListingsInventory1765460000000,
    ApiKeysWebhooksRoles1765470000000,
  ],
  migrationsTableName: 'typeorm_migrations',
  synchronize: false,
});
