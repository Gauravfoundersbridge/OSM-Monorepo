import { Controller, Get } from '@nestjs/common';
import { ListResult } from '../common/list';
import { emptyPage } from '../common/empty-page';
import { OrganisationId } from '../common/organisation-id.decorator';

/**
 * Return requests and their lifecycle (Build Spec 1 §7.2). Phase 1 placeholder (P1-17): the list answers with the
 * standard list shape and no rows until this area's tables are built.
 */
@Controller('returns')
export class ReturnsController {
  @Get()
  list(@OrganisationId() organisationId: string): ListResult<never> {
    return emptyPage(organisationId);
  }
}
