import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { RtoService } from './rto.service';

/**
 * RTO pass (design note 08): opens cases for RTO shipments that have none (backfill) and drafts
 * lost-in-RTO claims. Hourly in-process; off in tests and when `RTO_JOB=false`.
 */
@Injectable()
export class RtoJobService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RtoJobService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(private readonly rto: RtoService) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test' || process.env.RTO_JOB === 'false') return;
    const everyMs = Number(process.env.RTO_JOB_INTERVAL_MS ?? 3_600_000);
    setTimeout(() => void this.tick(), 15_000).unref?.();
    this.timer = setInterval(() => void this.tick(), everyMs);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.rto.backfill();
      const claims = await this.rto.runClaims();
      if (claims) this.logger.log(`RTO: ${claims} lost-in-RTO claim draft(s)`);
    } catch (error) {
      this.logger.warn(`RTO pass failed: ${(error as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
