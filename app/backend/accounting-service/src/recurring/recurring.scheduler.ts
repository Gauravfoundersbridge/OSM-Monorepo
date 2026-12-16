import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { AppConfig } from '../config/config';
import { RecurringService } from './recurring.service';

/**
 * Creates due recurring journals every day at 00:30 India time. Safe with several
 * replicas: each profile is locked with SKIP LOCKED and a run date can produce only one
 * journal (unique index). Turn off with BOOKS_SCHEDULER_ENABLED=false.
 * Only active when the app registers ScheduleModule (AppModule), never in tests.
 */
@Injectable()
export class RecurringScheduler {
  private readonly logger = new Logger(RecurringScheduler.name);

  constructor(
    private readonly recurring: RecurringService,
    private readonly config: ConfigService,
  ) {}

  @Cron('0 30 0 * * *', { name: 'books-recurring-journals', timeZone: 'Asia/Kolkata' })
  async run(): Promise<void> {
    if (!this.config.get<AppConfig>('app')?.booksSchedulerEnabled) return;
    const summary = await this.recurring.runDueAll();
    if (summary.profiles || summary.failed)
      this.logger.log(
        `Recurring journals: ${summary.profiles} profiles, ${summary.posted} posted, ${summary.drafts} drafts, ${summary.failed} failed`,
      );
  }
}
