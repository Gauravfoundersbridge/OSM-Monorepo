import { Controller, Get } from '@nestjs/common';
import { OrganisationId } from '../common/organisation-id.decorator';
import { DEFAULT_ORDER_SETTINGS, OrderSettings } from './order-settings.defaults';

/**
 * Order settings (Build Spec 1 §8.8). Phase 1 placeholder (P1-17): every tenant gets the
 * defaults until settings are stored. `/v1/oms/settings` is the §11 API path, kept as an alias.
 */
@Controller(['settings', 'oms/settings'])
export class SettingsController {
  @Get()
  get(@OrganisationId() organisationId: string): OrderSettings & { organisationId: string } {
    return { organisationId, ...DEFAULT_ORDER_SETTINGS };
  }
}
