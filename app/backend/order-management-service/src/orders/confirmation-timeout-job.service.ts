import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { OrdersService } from './orders.service';

/**
 * Confirmation timeouts (Build Spec 1 §8.8, §10; Phase 9): every 5 minutes in-process, like the
 * SLA and NDR jobs. Off in tests and when `CONFIRMATION_JOB=false`.
 */
@Injectable()
export class ConfirmationTimeoutJobService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ConfirmationTimeoutJobService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(private readonly orders: OrdersService) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test' || process.env.CONFIRMATION_JOB === 'false') return;
    const everyMs = Number(process.env.CONFIRMATION_JOB_INTERVAL_MS ?? 300_000);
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
      const r = await this.orders.runConfirmationTimeouts();
      if (r.confirmed || r.cancelled)
        this.logger.log(
          `Confirmation timeouts: ${r.confirmed} confirmed, ${r.cancelled} cancelled`,
        );
    } catch (error) {
      this.logger.warn(`Confirmation timeouts failed: ${(error as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
