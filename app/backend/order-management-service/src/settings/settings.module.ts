import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TrackingPageSettings } from '../shipments/entities/tracking.entity';
import { SettingsController } from './settings.controller';
import { TrackingPageSettingsController } from './tracking-page-settings.controller';
import { TrackingPageSettingsService } from './tracking-page-settings.service';

@Module({
  imports: [TypeOrmModule.forFeature([TrackingPageSettings])],
  controllers: [TrackingPageSettingsController, SettingsController],
  providers: [TrackingPageSettingsService],
  exports: [TrackingPageSettingsService],
})
export class SettingsModule {}
