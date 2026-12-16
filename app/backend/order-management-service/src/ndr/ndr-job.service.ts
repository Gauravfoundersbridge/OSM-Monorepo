import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { NdrService } from './ndr.service';

/**
 * NDR automation pass (Build Spec 1 §7.1 automation; design note 07): every 5 minutes in-process,
 * like the SLA job. Off in tests and when `NDR_JOB=false`.
 */
@Injectable()
export class NdrJobService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NdrJobService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(private readonly ndr: NdrService) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test' || process.env.NDR_JOB === 'false') return;
    const everyMs = Number(process.env.NDR_JOB_INTERVAL_MS ?? 300_000);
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
      const result = await this.ndr.runAutomation();
      if (result.autoRto || result.assignedToDesk)
        this.logger.log(
          `NDR automation: ${result.autoRto} to RTO, ${result.assignedToDesk} to the desk`,
        );
    } catch (error) {
      this.logger.warn(`NDR automation failed: ${(error as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
