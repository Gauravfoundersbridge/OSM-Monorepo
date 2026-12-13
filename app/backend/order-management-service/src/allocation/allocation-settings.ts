import { Injectable, Logger, Optional } from '@nestjs/common';
import {
  AllocationSettings,
  DEFAULT_ALLOCATION_SETTINGS,
} from '../settings/order-settings.defaults';
import { OrderSettingsService } from '../settings/order-settings.service';

/**
 * Allocation section of the brand's order settings (§8.8), read through the settings service.
 * Falls back to the defaults when settings cannot be read, so allocation never stops on it.
 */
@Injectable()
export class AllocationSettingsReader {
  private readonly logger = new Logger(AllocationSettingsReader.name);

  constructor(@Optional() private readonly settings?: OrderSettingsService) {}

  async read(organisationId: string): Promise<AllocationSettings> {
    try {
      const saved = this.settings ? (await this.settings.get(organisationId)).allocation : null;
      return {
        ...DEFAULT_ALLOCATION_SETTINGS,
        ...(saved ?? {}),
        balancedWeights: {
          ...DEFAULT_ALLOCATION_SETTINGS.balancedWeights,
          ...(saved?.balancedWeights ?? {}),
        },
      };
    } catch (error) {
      this.logger.warn(
        `Allocation settings unreadable, using defaults: ${(error as Error).message}`,
      );
      return DEFAULT_ALLOCATION_SETTINGS;
    }
  }

  /** §8.8 holds `autoHoldOnStockShort` (default on). */
  async autoHoldOnStockShort(organisationId: string): Promise<boolean> {
    try {
      const holds = this.settings ? (await this.settings.get(organisationId)).holds : null;
      return holds?.autoHoldOnStockShort ?? true;
    } catch {
      return true;
    }
  }
}
