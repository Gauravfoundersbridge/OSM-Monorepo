import { InjectQueue } from '@nestjs/bull';
import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Queue } from 'bull';

@Injectable()
export class SchedulerTasks {
  private readonly logger = new Logger(SchedulerTasks.name);
  constructor(@InjectQueue('notifications') private readonly notifications: Queue) {}
  @Cron(CronExpression.EVERY_MINUTE)
  async enqueueScheduledNotification(): Promise<void> {
    const job = await this.notifications.add('scheduled-notification', {
      createdAt: new Date().toISOString(),
    });
    this.logger.log(`Enqueued scheduled notification ${String(job.id)}`);
  }
}
