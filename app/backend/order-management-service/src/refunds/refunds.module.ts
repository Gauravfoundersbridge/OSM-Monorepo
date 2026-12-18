import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CUSTOMER_V2_ENTITIES } from '../customers/entities/customer-v2.entities';
import { RETURN_ENTITIES } from '../returns/returns.entities';
import { SettingsModule } from '../settings/settings.module';
import { PaymentGatewayRegistry } from './payment-gateway';
import { OrderRefundsController, RefundsController } from './refunds.controller';
import { REFUND_ENTITIES } from './refunds.entities';
import { RefundsService } from './refunds.service';

/** Refunds (Phase 7, Build Spec 1 §7.4; design note 08). Returns and orders import it. */
@Module({
  imports: [
    TypeOrmModule.forFeature([...REFUND_ENTITIES, ...RETURN_ENTITIES, ...CUSTOMER_V2_ENTITIES]),
    SettingsModule,
  ],
  controllers: [RefundsController, OrderRefundsController],
  providers: [RefundsService, PaymentGatewayRegistry],
  exports: [RefundsService],
})
export class RefundsModule {}
