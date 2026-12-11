import { Module } from '@nestjs/common';
import { ShipmentsModule } from '../shipments/shipments.module';
import { ShippingModule } from '../shipping/shipping.module';
import { ManifestsController } from './manifests.controller';
import { ManifestsService } from './manifests.service';

/** Manifests (P3, Build Spec 1 §6.4). */
@Module({
  imports: [ShipmentsModule, ShippingModule],
  controllers: [ManifestsController],
  providers: [ManifestsService],
  exports: [ManifestsService],
})
export class ManifestsModule {}
