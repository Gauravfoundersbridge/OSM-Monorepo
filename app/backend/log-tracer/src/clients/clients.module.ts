import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import {
  AuthClient,
  OrderApiServiceClient,
  InventoryApiServiceClient,
  CatalogApiServiceClient,
  PaymentApiServiceClient,
  NotificationServiceClient,
  CronSchedulerClient,
  LogTracerClient,
} from './service-clients';
@Module({
  imports: [HttpModule],
  providers: [
    AuthClient,
    OrderApiServiceClient,
    InventoryApiServiceClient,
    CatalogApiServiceClient,
    PaymentApiServiceClient,
    NotificationServiceClient,
    CronSchedulerClient,
    LogTracerClient,
  ],
  exports: [
    AuthClient,
    OrderApiServiceClient,
    InventoryApiServiceClient,
    CatalogApiServiceClient,
    PaymentApiServiceClient,
    NotificationServiceClient,
    CronSchedulerClient,
    LogTracerClient,
  ],
})
export class ClientsModule {}
