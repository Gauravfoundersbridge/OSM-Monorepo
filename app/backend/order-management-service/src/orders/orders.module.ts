import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bull';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrdersController } from './orders.controller';
import { ClientsModule } from '../clients/clients.module';
import { Order } from './entities/order.entity';
import { OrderLine } from './entities/order-line.entity';
@Module({
  imports: [
    ClientsModule,
    BullModule.registerQueue({ name: 'notifications' }),
    TypeOrmModule.forFeature([Order, OrderLine]),
  ],
  controllers: [OrdersController],
})
export class OrdersModule {}
