import { Controller, Get } from '@nestjs/common';
import { ListResult } from '../common/list';
import { emptyPage } from '../common/empty-page';
import { OrganisationId } from '../common/organisation-id.decorator';

/**
 * Per channel per SKU inventory push state (Build Spec 1 §8.3). Phase 1 placeholder (P1-17): the list answers with the
 * standard list shape and no rows until this area's tables are built. `/v1/inventory-sync` is the Build Spec 1 §11 API path, kept as an alias.
 */
@Controller(['channels/inventory', 'inventory-sync'])
export class InventorySyncController {
  @Get()
  list(@OrganisationId() organisationId: string): ListResult<never> {
    return emptyPage(organisationId);
  }
}
