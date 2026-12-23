import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ChannelsService } from './channels.service';

/**
 * Channel automation every 5 minutes in-process (like the NDR and SLA jobs): ship write-back with
 * the AWB, and pull sync for connections with `settings.autoSyncMinutes`. Off in tests and when
 * `CHANNEL_JOB=false`.
 */
@Injectable()
export class ChannelsJobService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ChannelsJobService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(private readonly channels: ChannelsService) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test' || process.env.CHANNEL_JOB === 'false') return;
    this.timer = setInterval(
      () => void this.tick(),
      Number(process.env.CHANNEL_JOB_INTERVAL_MS ?? 300_000),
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
      const wb = await this.channels.runWriteBack();
      const synced = await this.channels.runAutoSync();
      if (wb.done || wb.failed || synced)
        this.logger.log(`Channels: ${wb.done} written back, ${wb.failed} failed, ${synced} synced`);
    } catch (error) {
      this.logger.warn(`Channel job failed: ${(error as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
