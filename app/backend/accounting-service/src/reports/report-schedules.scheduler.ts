import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { AppConfig } from '../config/config';
import { ReportLibraryService } from './report-library.service';

/**
 * Sends due scheduled reports every day at 07:10 India time (before the working day).
 * Safe with several replicas: each schedule is locked with SKIP LOCKED. Turn off with
 * BOOKS_SCHEDULER_ENABLED=false. Only active when the app registers ScheduleModule.
 */
@Injectable()
export class ReportSchedulesScheduler {
  private readonly logger = new Logger(ReportSchedulesScheduler.name);

  constructor(
    private readonly library: ReportLibraryService,
    private readonly config: ConfigService,
  ) {}

  @Cron('0 10 7 * * *', { name: 'books-report-schedules', timeZone: 'Asia/Kolkata' })
  async run(): Promise<void> {
    if (!this.config.get<AppConfig>('app')?.booksSchedulerEnabled) return;
    const summary = await this.library.runDueAll();
    if (summary.sent || summary.failed)
      this.logger.log(
        `Scheduled reports: ${summary.sent} sent or queued, ${summary.failed} failed`,
      );
  }
}
