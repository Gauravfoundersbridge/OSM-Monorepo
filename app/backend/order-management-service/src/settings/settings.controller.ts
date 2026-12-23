import { PermissionArea } from '../auth-scopes/require-permission.decorator';
import { Body, Controller, Get, Headers, Param, Patch } from '@nestjs/common';
import { Actor } from '../common/actor.decorator';
import { OrganisationId } from '../common/organisation-id.decorator';
import { readIfMatch } from '../couriers/if-match';
import type { ChangeActor } from '../orders/status/order-status';
import { OrderSettingsService, OrderSettingsView } from './order-settings.service';

/**
 * Order settings (Build Spec 1 §8.8). `GET` returns every section (saved `allocation` and `sla`
 * merged over the defaults) with the version to send back as If-Match on `PATCH /settings/:section`.
 * `/v1/oms/settings` is the §11 API path, kept as an alias.
 */
@PermissionArea('oms.settings.read', 'oms.settings.manage')
@Controller(['settings', 'oms/settings'])
export class SettingsController {
  constructor(private readonly settings: OrderSettingsService) {}

  @Get()
  get(@OrganisationId() organisationId: string): Promise<OrderSettingsView> {
    return this.settings.view(organisationId);
  }

  @Patch(':section')
  patch(
    @OrganisationId() organisationId: string,
    @Param('section') section: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body() body: Record<string, unknown>,
    @Actor() actor: ChangeActor,
  ): Promise<OrderSettingsView> {
    const bodyVersion = typeof body?.version === 'number' ? body.version : undefined;
    const version = readIfMatch(ifMatch, bodyVersion, true) as number;
    return this.settings.patch(organisationId, section, body, version, actor.by ?? null);
  }
}
