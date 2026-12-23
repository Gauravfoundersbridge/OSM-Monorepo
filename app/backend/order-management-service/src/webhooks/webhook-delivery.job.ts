import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { WebhooksService } from './webhooks.service';

/** Sends due webhook deliveries every 5 s in-process. Off in tests and when `WEBHOOKS_JOB=false`. */
@Injectable()
export class WebhookDeliveryJob implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WebhookDeliveryJob.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(private readonly webhooks: WebhooksService) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test' || process.env.WEBHOOKS_JOB === 'false') return;
    this.timer = setInterval(
      () => void this.tick(),
      Number(process.env.WEBHOOKS_JOB_INTERVAL_MS ?? 5000),
    );
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.webhooks.deliverDue();
    } catch (error) {
      this.logger.warn(`Webhook deliveries failed: ${(error as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
