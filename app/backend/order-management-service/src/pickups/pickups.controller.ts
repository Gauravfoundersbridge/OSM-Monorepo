import { Controller, Get } from '@nestjs/common';
import { ListResult } from '../common/list';
import { emptyPage } from '../common/empty-page';
import { OrganisationId } from '../common/organisation-id.decorator';

/**
 * Scheduled pickups per location, courier and day (Build Spec 1 §6.4). Phase 1 placeholder (P1-17): the list answers with the
 * standard list shape and no rows until this area's tables are built. `/v1/pickups` is the Build Spec 1 §11 API path, kept as an alias.
 */
@Controller(['shipments/pickups', 'pickups'])
export class PickupsController {
  @Get()
  list(@OrganisationId() organisationId: string): ListResult<never> {
    return emptyPage(organisationId);
  }
}
