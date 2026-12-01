import { Logger } from '@nestjs/common';
import { Process, Processor } from '@nestjs/bull';
import { Job } from 'bull';

@Processor('notifications')
export class NotificationsProcessor {
  private readonly logger = new Logger(NotificationsProcessor.name);
  @Process()
  async consume(job: Job<Record<string, unknown>>): Promise<{ consumed: true }> {
    this.logger.log(`Consumed notification job ${String(job.id)}`);
    return { consumed: true };
  }
}
