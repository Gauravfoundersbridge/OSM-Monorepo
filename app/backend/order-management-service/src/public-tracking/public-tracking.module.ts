import { Module } from '@nestjs/common';
import { SettingsModule } from '../settings/settings.module';
import { PublicTrackingController } from './public-tracking.controller';
import { PublicTrackingService } from './public-tracking.service';

/** Customer tracking page API (P4, Build Spec 1 §6.5). */
@Module({
  imports: [SettingsModule],
  controllers: [PublicTrackingController],
  providers: [PublicTrackingService],
})
export class PublicTrackingModule {}
