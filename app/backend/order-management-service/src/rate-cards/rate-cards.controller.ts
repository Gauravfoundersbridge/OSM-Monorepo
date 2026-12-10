import { Controller, Get } from '@nestjs/common';
import { ListResult } from '../common/list';
import { emptyPage } from '../common/empty-page';
import { OrganisationId } from '../common/organisation-id.decorator';

/**
 * Versioned courier rate cards (Build Spec 1 §8.5). Phase 1 placeholder (P1-17): the list answers with the
 * standard list shape and no rows until this area's tables are built. `/v1/rate-cards` is the Build Spec 1 §11 API path, kept as an alias.
 */
@Controller(['couriers/rate-cards', 'rate-cards'])
export class RateCardsController {
  @Get()
  list(@OrganisationId() organisationId: string): ListResult<never> {
    return emptyPage(organisationId);
  }
}
