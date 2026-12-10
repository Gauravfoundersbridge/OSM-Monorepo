import { Controller, Get } from '@nestjs/common';
import { ListResult } from '../common/list';
import { emptyPage } from '../common/empty-page';
import { OrganisationId } from '../common/organisation-id.decorator';

/**
 * Ordered courier allocation rules (Build Spec 1 §8.7). Phase 1 placeholder (P1-17): the list answers with the
 * standard list shape and no rows until this area's tables are built. `/v1/allocation-rules` is the Build Spec 1 §11 API path, kept as an alias.
 */
@Controller(['couriers/rules', 'allocation-rules'])
export class AllocationRulesController {
  @Get()
  list(@OrganisationId() organisationId: string): ListResult<never> {
    return emptyPage(organisationId);
  }
}
