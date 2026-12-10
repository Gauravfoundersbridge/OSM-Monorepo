import { Module } from '@nestjs/common';
import { RateCardsController } from './rate-cards.controller';

@Module({ controllers: [RateCardsController] })
export class RateCardsModule {}
