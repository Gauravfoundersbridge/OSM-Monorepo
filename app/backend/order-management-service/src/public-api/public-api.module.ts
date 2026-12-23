import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Order } from '../orders/entities/order.entity';
import { OrdersModule } from '../orders/orders.module';
import { ApiKey } from './api-key.entity';
import { ApiKeyGuard } from './api-key.guard';
import { ApiKeysController } from './api-keys.controller';
import { ApiKeysService } from './api-keys.service';
import { PublicOrdersController } from './public-orders.controller';

/** Public API + brand API keys (Phase 10, Build Spec 1 §11). */
@Module({
  imports: [TypeOrmModule.forFeature([ApiKey, Order]), OrdersModule],
  controllers: [ApiKeysController, PublicOrdersController],
  providers: [ApiKeysService, ApiKeyGuard],
  exports: [ApiKeysService],
})
export class PublicApiModule {}
