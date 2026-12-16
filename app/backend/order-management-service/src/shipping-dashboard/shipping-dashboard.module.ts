import { Module } from '@nestjs/common';
import { ShippingDashboardController } from './shipping-dashboard.controller';
import { ShippingDashboardService } from './shipping-dashboard.service';

@Module({
  controllers: [ShippingDashboardController],
  providers: [ShippingDashboardService],
})
export class ShippingDashboardModule {}
