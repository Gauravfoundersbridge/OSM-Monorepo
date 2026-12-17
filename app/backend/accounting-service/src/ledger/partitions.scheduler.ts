import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { DataSource } from 'typeorm';
import { AppConfig } from '../config/config';

/** Months ahead whose journal-line partitions are kept ready. */
export const PARTITION_MONTHS_AHEAD = 12;

/**
 * Makes the journal-line partitions of the next 12 months every day at 00:20 India time
 * (B8d, ADR-B022). A journal makes its month's partition itself if it is missing; this
 * keeps that rare, as making one briefly locks journal_lines. Safe with several replicas
 * (the database function takes a lock and does nothing when the partition exists). Turn off
 * with BOOKS_SCHEDULER_ENABLED=false. Only active when the app registers ScheduleModule.
 */
@Injectable()
export class PartitionsScheduler {
  private readonly logger = new Logger(PartitionsScheduler.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly config: ConfigService,
  ) {}

  @Cron('0 20 0 * * *', { name: 'books-journal-partitions', timeZone: 'Asia/Kolkata' })
  async run(): Promise<void> {
    if (!this.config.get<AppConfig>('app')?.booksSchedulerEnabled) return;
    await this.ensureAhead();
  }

  /** Makes any missing partition from this month to PARTITION_MONTHS_AHEAD months ahead. */
  async ensureAhead(): Promise<void> {
    try {
      await this.dataSource.query(
        `SELECT books.ensure_journal_partition((date_trunc('month', now()) + n * interval '1 month')::date)
           FROM generate_series(0, $1) n`,
        [PARTITION_MONTHS_AHEAD],
      );
    } catch (error) {
      this.logger.error(`Journal partitions: ${(error as Error).message}`);
    }
  }
}
