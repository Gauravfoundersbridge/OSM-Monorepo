import { PermissionArea } from '../auth-scopes/require-permission.decorator';
import { Body, Controller, Get, Put } from '@nestjs/common';
import { OrganisationId } from '../common/organisation-id.decorator';
import { TrackingPageSettings } from '../shipments/entities/tracking.entity';
import { UpdateTrackingPageSettingsDto } from './dto/tracking-page-settings.dto';
import { TrackingPageSettingsService } from './tracking-page-settings.service';

/** GET/PUT /v1/settings/tracking-page (P4). */
@PermissionArea('oms.settings.read', 'oms.settings.manage')
@Controller('settings/tracking-page')
export class TrackingPageSettingsController {
  constructor(private readonly settings: TrackingPageSettingsService) {}

  @Get()
  get(@OrganisationId() organisationId: string): Promise<TrackingPageSettings> {
    return this.settings.get(organisationId);
  }

  @Put()
  update(
    @OrganisationId() organisationId: string,
    @Body() dto: UpdateTrackingPageSettingsDto,
  ): Promise<TrackingPageSettings> {
    return this.settings.update(organisationId, dto);
  }
}
