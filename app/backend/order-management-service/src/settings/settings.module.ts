import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TrackingPageSettings } from '../shipments/entities/tracking.entity';
import { OrderSettingsRow } from './order-settings.entity';
import { OrderSettingsService } from './order-settings.service';
import { SettingsController } from './settings.controller';
import { TrackingPageSettingsController } from './tracking-page-settings.controller';
import { TrackingPageSettingsService } from './tracking-page-settings.service';

@Module({
  imports: [TypeOrmModule.forFeature([TrackingPageSettings, OrderSettingsRow])],
  controllers: [TrackingPageSettingsController, SettingsController],
  providers: [TrackingPageSettingsService, OrderSettingsService],
  exports: [TrackingPageSettingsService, OrderSettingsService],
})
export class SettingsModule {}
