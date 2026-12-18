import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Order } from '../orders/entities/order.entity';
import { CustomersController } from './customers.controller';
import { CustomersService } from './customers.service';
import { CustomerProfileService } from './customer-profile.service';
import { CUSTOMER_V2_ENTITIES } from './entities/customer-v2.entities';
import { CustomerIdentity } from './entities/customer-identity.entity';
import { Customer } from './entities/customer.entity';

/** Customer parties and hashed identities (P1-10). Exports the order → customer link. */
@Module({
  imports: [TypeOrmModule.forFeature([Customer, CustomerIdentity, Order, ...CUSTOMER_V2_ENTITIES])],
  controllers: [CustomersController],
  providers: [CustomersService, CustomerProfileService],
  exports: [CustomersService, CustomerProfileService],
})
export class CustomersModule {}
