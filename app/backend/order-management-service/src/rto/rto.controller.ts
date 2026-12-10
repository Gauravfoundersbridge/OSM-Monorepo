import { Controller, Get } from '@nestjs/common';
import { ListResult } from '../common/list';
import { emptyPage } from '../common/empty-page';
import { OrganisationId } from '../common/organisation-id.decorator';

/**
 * RTO shipments in transit and received (Build Spec 1 §7.3). Phase 1 placeholder (P1-17): the list answers with the
 * standard list shape and no rows until this area's tables are built.
 */
@Controller('returns/rto')
export class RtoController {
  @Get()
  list(@OrganisationId() organisationId: string): ListResult<never> {
    return emptyPage(organisationId);
  }
}
