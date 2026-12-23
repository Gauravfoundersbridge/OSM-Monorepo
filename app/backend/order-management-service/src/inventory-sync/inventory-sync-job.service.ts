import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InventorySyncService } from './inventory-sync.service';

/**
 * Inventory push timers (Build Spec 1 §10): a change pass every 30 seconds (pushes only listings
 * whose sellable quantity moved, so each SKU × channel is debounced to 30 s) and a full push every
 * hour. Off in tests and when `INVENTORY_PUSH_JOB=false`.
 */
@Injectable()
export class InventorySyncJobService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(InventorySyncJobService.name);
  private timers: NodeJS.Timeout[] = [];
  private running = false;

  constructor(private readonly inventory: InventorySyncService) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test' || process.env.INVENTORY_PUSH_JOB === 'false') return;
    const change = setInterval(
      () => void this.tick('change'),
      Number(process.env.INVENTORY_PUSH_DEBOUNCE_MS ?? 30_000),
    );
    const hourly = setInterval(() => void this.tick('hourly'), 3_600_000);
    change.unref?.();
    hourly.unref?.();
    this.timers = [change, hourly];
  }

  onModuleDestroy(): void {
    this.timers.forEach(clearInterval);
  }

  async tick(trigger: 'change' | 'hourly'): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const r = await this.inventory.runAll(trigger);
      if (r.pushed || r.failed)
        this.logger.log(`Inventory push (${trigger}): ${r.pushed} pushed, ${r.failed} failed`);
    } catch (error) {
      this.logger.warn(`Inventory push failed: ${(error as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
