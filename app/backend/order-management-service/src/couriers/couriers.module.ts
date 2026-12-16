import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Location } from '../master-data/entities/location.entity';
import { RateCard } from '../rate-cards/rate-card.entity';
import { CourierAccount } from './courier-account.entity';
import { CourierAccountsService } from './courier-accounts.service';
import { CouriersController } from './couriers.controller';
import { CredentialsCipher } from './credentials-cipher';

/** Courier accounts and the provider catalogue (P2-04, Build Spec 1 §8.4). */
@Module({
  imports: [TypeOrmModule.forFeature([CourierAccount, RateCard, Location])],
  controllers: [CouriersController],
  providers: [CourierAccountsService, CredentialsCipher],
  exports: [CourierAccountsService],
})
export class CouriersModule {}
