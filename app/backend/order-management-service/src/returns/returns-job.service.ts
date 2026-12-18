import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { ReturnsService } from './returns.service';

/**
 * Return follow-up pass (design note 08): returns moved by courier scans (reverse shipment
 * delivered → received) get their refund started, and refunds that waited for receipt run.
 * Every 2 minutes in-process, like the NDR job. Off in tests and when `RETURNS_JOB=false`.
 */
@Injectable()
export class ReturnsJobService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReturnsJobService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly returns: ReturnsService,
    private readonly dataSource: DataSource,
  ) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test' || process.env.RETURNS_JOB === 'false') return;
    const everyMs = Number(process.env.RETURNS_JOB_INTERVAL_MS ?? 120_000);
    this.timer = setInterval(() => void this.tick(), everyMs);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    let done = 0;
    try {
      const due = await this.dataSource.query<{ id: string; organisation_id: string }[]>(
        `SELECT r.id, r.organisation_id FROM returns r LEFT JOIN refunds f ON f.id = r.refund_id
          WHERE r.source <> 'marketplace'
            AND ((r.refund_id IS NULL AND r.status IN ('received', 'qc_passed', 'picked_up', 'in_transit')
                  AND r.refund_proposal_paise > 0)
              OR (f.status = 'approved')
              OR (f.status = 'completed' AND r.status IN ('received', 'qc_passed', 'qc_failed')))
          ORDER BY r.updated_at LIMIT 100`,
      );
      for (const r of due) {
        await this.returns
          .afterReceipt(r.organisation_id, r.id)
          .then(() => done++)
          .catch((error: Error) => this.logger.warn(`Return ${r.id}: ${error.message}`));
      }
    } catch (error) {
      this.logger.warn(`Returns follow-up failed: ${(error as Error).message}`);
    } finally {
      this.running = false;
    }
    return done;
  }
}
