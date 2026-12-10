import { Controller, Get } from '@nestjs/common';
import { ListResult } from '../common/list';
import { emptyPage } from '../common/empty-page';
import { OrganisationId } from '../common/organisation-id.decorator';

/**
 * Courier tracking events mapped to platform status (Build Spec 1 §6.5). Phase 1 placeholder (P1-17): the list answers with the
 * standard list shape and no rows until this area's tables are built.
 */
@Controller('tracking')
export class TrackingController {
  @Get()
  list(@OrganisationId() organisationId: string): ListResult<never> {
    return emptyPage(organisationId);
  }
}
