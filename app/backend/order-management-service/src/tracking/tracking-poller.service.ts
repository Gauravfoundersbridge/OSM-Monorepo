import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { TrackingService } from './tracking.service';

/**
 * Hourly tracking poll (Build Spec 1 §6.5): shipments without a scan in 6 hours are polled through
 * their courier adapter, then delayed/stuck flags are recomputed. Off in tests and when
 * `TRACKING_POLL=false`. Runs in-process until the cron-scheduler owns `integrations.sync`.
 */
@Injectable()
export class TrackingPollerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TrackingPollerService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(private readonly tracking: TrackingService) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test' || process.env.TRACKING_POLL === 'false') return;
    const everyMs = Number(process.env.TRACKING_POLL_INTERVAL_MS ?? 3_600_000);
    // First run shortly after start so flags are fresh after a restart.
    setTimeout(() => void this.tick(), 30_000).unref();
    this.timer = setInterval(() => void this.tick(), everyMs);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const result = await this.tracking.pollDue();
      this.logger.log(
        `Tracking poll: ${result.polled} polled, ${result.flagsUpdated} flags updated`,
      );
    } catch (error) {
      this.logger.error(`Tracking poll failed: ${String(error)}`);
    } finally {
      this.running = false;
    }
  }
}
