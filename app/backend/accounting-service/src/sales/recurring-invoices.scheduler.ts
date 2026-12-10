import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { AppConfig } from '../config/config';
import { RecurringInvoicesService } from './recurring-invoices.service';

/**
 * Makes due recurring invoices every day at 00:45 India time (after recurring journals).
 * Safe with several replicas: each schedule is locked with SKIP LOCKED and a run date can
 * make only one invoice (unique index). Turn off with BOOKS_SCHEDULER_ENABLED=false.
 * Only active when the app registers ScheduleModule (AppModule), never in tests.
 */
@Injectable()
export class RecurringInvoicesScheduler {
  private readonly logger = new Logger(RecurringInvoicesScheduler.name);

  constructor(
    private readonly recurring: RecurringInvoicesService,
    private readonly config: ConfigService,
  ) {}

  @Cron('0 45 0 * * *', { name: 'books-recurring-invoices', timeZone: 'Asia/Kolkata' })
  async run(): Promise<void> {
    if (!this.config.get<AppConfig>('app')?.booksSchedulerEnabled) return;
    const summary = await this.recurring.runDueAll();
    if (summary.profiles || summary.failed)
      this.logger.log(
        `Recurring invoices: ${summary.profiles} schedules, ${summary.posted} posted, ${summary.drafts} drafts, ${summary.failed} failed`,
      );
  }
}
