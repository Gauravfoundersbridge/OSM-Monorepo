import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Location } from '../master-data/entities/location.entity';
import { Order } from '../orders/entities/order.entity';
import { OrderLine } from '../orders/entities/order-line.entity';
import { SettingsModule } from '../settings/settings.module';
import {
  InvoiceSeriesController,
  InvoicesController,
  OrderInvoicesController,
} from './invoicing.controller';
import { INVOICING_ENTITIES } from './invoice.entities';
import { InvoicingService } from './invoicing.service';

/**
 * Invoicing (Phase 9, Build Spec 1 §6.6; design note 10). Depends on entities and settings only,
 * so orders and shipments can import it without a cycle.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([...INVOICING_ENTITIES, Order, OrderLine, Location]),
    SettingsModule,
  ],
  controllers: [InvoiceSeriesController, InvoicesController, OrderInvoicesController],
  providers: [InvoicingService],
  exports: [InvoicingService],
})
export class InvoicingModule {}
