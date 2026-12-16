import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CouriersModule } from '../couriers/couriers.module';
import { RateCard, RateCardSlab, ZoneRuleRow } from './rate-card.entity';
import { RateCardsController } from './rate-cards.controller';
import { RateCardsService } from './rate-cards.service';

/** Versioned courier rate cards (P2-05, Build Spec 1 §8.5). */
@Module({
  imports: [TypeOrmModule.forFeature([RateCard, RateCardSlab, ZoneRuleRow]), CouriersModule],
  controllers: [RateCardsController],
  providers: [RateCardsService],
  exports: [RateCardsService],
})
export class RateCardsModule {}
