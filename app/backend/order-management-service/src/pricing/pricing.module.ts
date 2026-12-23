import { Module } from '@nestjs/common';
import { BoxPresetsModule } from '../box-presets/box-presets.module';
import { SettingsModule } from '../settings/settings.module';
import { ShippingModule } from '../shipping/shipping.module';
import { PricingController } from './pricing.controller';
import { PricingService } from './pricing.service';

/** Expected values at order time (Phase 9, Build Spec 1 §10; design note 10). */
@Module({
  imports: [BoxPresetsModule, SettingsModule, ShippingModule],
  controllers: [PricingController],
  providers: [PricingService],
  exports: [PricingService],
})
export class PricingModule {}
