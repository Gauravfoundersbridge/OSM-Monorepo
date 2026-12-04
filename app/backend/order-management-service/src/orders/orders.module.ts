import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bull';
import { OrdersController } from './orders.controller';
import { ClientsModule } from '../clients/clients.module';
@Module({
  imports: [ClientsModule, BullModule.registerQueue({ name: 'notifications' })],
  controllers: [OrdersController],
})
export class OrdersModule {}
