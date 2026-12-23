import { CustomersModule } from '../customers/customers.module';
import { RefundsModule } from '../refunds/refunds.module';
import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bull';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrdersController } from './orders.controller';
import { ClientsModule } from '../clients/clients.module';
import { Order } from './entities/order.entity';
import { OrderLine } from './entities/order-line.entity';
import { OrdersService } from './orders.service';
import { OrderImportService } from './import/order-import.service';
import { OrderLineStatusHistory, OrderStatusHistory } from './entities/order-status-history.entity';
import { OutboxEvent } from '../outbox/outbox-event.entity';
import { ImportController } from './import/import.controller';
import { ImportJobsService, ORDER_IMPORT_QUEUE } from './import/import-jobs.service';
import { OrderImportProcessor } from './import/import.processor';
import { ImportJob } from './import/import-job.entity';
import { ImportMappingTemplate } from './import/import-mapping.entity';
import { OrderHold } from './holds/order-hold.entity';
import { OrderNote } from './record/order-note.entity';
import { OrderRecordController } from './record/order-record.controller';
import { OrderRecordService } from './record/order-record.service';
import { SlaModule } from '../sla/sla.module';
import { AllocationModule } from '../allocation/allocation.module';
import { RiskModule } from '../risk/risk.module';
import { SettingsModule } from '../settings/settings.module';
import { PricingModule } from '../pricing/pricing.module';
import { InvoicingModule } from '../invoicing/invoicing.module';
import { OrderRiskController } from './order-risk.controller';
import { ConfirmationTimeoutJobService } from './confirmation-timeout-job.service';
@Module({
  imports: [
    ClientsModule,
    CustomersModule,
    SlaModule,
    AllocationModule,
    RefundsModule,
    RiskModule,
    SettingsModule,
    PricingModule,
    InvoicingModule,
    BullModule.registerQueue({ name: 'notifications' }),
    BullModule.registerQueue({ name: ORDER_IMPORT_QUEUE }),
    TypeOrmModule.forFeature([
      Order,
      OrderLine,
      OrderStatusHistory,
      OrderLineStatusHistory,
      OutboxEvent,
      ImportJob,
      ImportMappingTemplate,
      OrderHold,
      OrderNote,
    ]),
  ],
  // ImportController first: its static `orders/import/...` routes must win over `orders/:id`.
  // OrderRecordController before OrdersController: `orders/exceptions` must win over `orders/:id`.
  controllers: [ImportController, OrderRecordController, OrderRiskController, OrdersController],
  providers: [
    ConfirmationTimeoutJobService,
    OrderRecordService,
    OrdersService,
    OrderImportService,
    ImportJobsService,
    OrderImportProcessor,
  ],
  // Phase 10: the public API (src/public-api) creates and cancels orders through OrdersService.
  exports: [OrdersService, OrderRecordService],
})
export class OrdersModule {}
