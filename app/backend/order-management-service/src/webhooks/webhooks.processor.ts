import { Process, Processor } from '@nestjs/bull';
import type { OmsEventEnvelope } from '@oms/shared-types';
import { Job } from 'bull';
import { OUTBOX_QUEUES } from '../outbox/outbox-routing';
import { WebhooksService } from './webhooks.service';

/** Every outbox event lands on `webhooks.events` (outbox-routing); jobs are named by event type. */
@Processor(OUTBOX_QUEUES.webhooks)
export class WebhooksProcessor {
  constructor(private readonly webhooks: WebhooksService) {}

  @Process('*')
  async handle(job: Job<OmsEventEnvelope>): Promise<void> {
    await this.webhooks.fanOut(job.data);
  }
}
