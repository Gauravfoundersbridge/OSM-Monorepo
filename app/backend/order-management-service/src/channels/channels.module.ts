import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CredentialsCipher } from '../couriers/credentials-cipher';
import { OrdersModule } from '../orders/orders.module';
import { CHANNEL_ENTITIES } from './channel.entities';
import { ChannelsJobService } from './channels-job.service';
import { ChannelsController, ChannelWebhooksController } from './channels.controller';
import { ChannelsService } from './channels.service';

/**
 * Channels (Phase 10, Build Spec 1 §8.1, §13; design note 11). Imports orders (ingestion goes
 * through `OrdersService.create`); listings and inventory sync import this module.
 */
@Module({
  imports: [TypeOrmModule.forFeature(CHANNEL_ENTITIES), OrdersModule],
  controllers: [ChannelWebhooksController, ChannelsController],
  providers: [ChannelsService, ChannelsJobService, CredentialsCipher],
  exports: [ChannelsService, TypeOrmModule],
})
export class ChannelsModule {}
