import { BullModule } from '@nestjs/bull';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CredentialsCipher } from '../couriers/credentials-cipher';
import { OUTBOX_QUEUES } from '../outbox/outbox-routing';
import { WebhookDeliveryJob } from './webhook-delivery.job';
import { WebhookDelivery, WebhookSubscription } from './webhook.entities';
import { WebhooksController } from './webhooks.controller';
import { WebhooksProcessor } from './webhooks.processor';
import { WebhooksService } from './webhooks.service';

/** Outbound webhooks (Phase 10). Consumes `webhooks.events`; owns no outbox behaviour. */
@Module({
  imports: [
    TypeOrmModule.forFeature([WebhookSubscription, WebhookDelivery]),
    BullModule.registerQueue({ name: OUTBOX_QUEUES.webhooks }),
  ],
  controllers: [WebhooksController],
  providers: [WebhooksService, WebhooksProcessor, WebhookDeliveryJob, CredentialsCipher],
  exports: [WebhooksService],
})
export class WebhooksModule {}
