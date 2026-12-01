import { Module } from '@nestjs/common';
import { OrdersController } from './orders.controller';
import { ClientsModule } from '../clients/clients.module';
@Module({ imports: [ClientsModule], controllers: [OrdersController] })
export class OrdersModule {}
