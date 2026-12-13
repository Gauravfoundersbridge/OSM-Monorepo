import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CourierAccount } from '../couriers/courier-account.entity';
import { Location } from '../master-data/entities/location.entity';
import { RateCardsModule } from '../rate-cards/rate-cards.module';
import { SettingsModule } from '../settings/settings.module';
import { LocationCutoff, SlaBreach, SlaDefinition } from './entities/sla.entities';
import { SlaConfigService } from './sla-config.service';
import { SlaController, SlaDefinitionsController, LocationSlaController } from './sla.controller';
import { SlaJobService } from './sla-job.service';
import { SlaRecomputeService } from './sla-recompute.service';
import { SlaService } from './sla.service';

/**
 * SLA (Phase 5, Build Spec 1 §8.8 SLA, §10, §15): definitions, location calendar and cut-offs,
 * order SLA stamping (`SlaService.stampOrder`), the 5-minute breach job, breaches desk and summary.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([SlaDefinition, LocationCutoff, SlaBreach, Location, CourierAccount]),
    SettingsModule,
    RateCardsModule,
  ],
  controllers: [SlaDefinitionsController, LocationSlaController, SlaController],
  providers: [SlaService, SlaConfigService, SlaJobService, SlaRecomputeService],
  exports: [SlaService, SlaJobService],
})
export class SlaModule {}
