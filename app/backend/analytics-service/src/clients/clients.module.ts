import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import {
  AuthClient,
  OrderManagementServiceClient,
  WarehouseManagementServiceClient,
  ReconciliationServiceClient,
  AnalyticsServiceClient,
  AccountingServiceClient,
  NotificationServiceClient,
  CronSchedulerClient,
  LogTracerClient,
} from './service-clients';
@Module({
  imports: [HttpModule],
  providers: [
    AuthClient,
    OrderManagementServiceClient,
    WarehouseManagementServiceClient,
    ReconciliationServiceClient,
    AnalyticsServiceClient,
    AccountingServiceClient,
    NotificationServiceClient,
    CronSchedulerClient,
    LogTracerClient,
  ],
  exports: [
    AuthClient,
    OrderManagementServiceClient,
    WarehouseManagementServiceClient,
    ReconciliationServiceClient,
    AnalyticsServiceClient,
    AccountingServiceClient,
    NotificationServiceClient,
    CronSchedulerClient,
    LogTracerClient,
  ],
})
export class ClientsModule {}
