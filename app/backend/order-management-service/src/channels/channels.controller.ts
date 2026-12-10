import { Controller, Get } from '@nestjs/common';
import { ListResult } from '../common/list';
import { emptyPage } from '../common/empty-page';
import { OrganisationId } from '../common/organisation-id.decorator';

/**
 * Channel connections (Build Spec 1 §8.1). Phase 1 placeholder (P1-17): the list answers with the
 * standard list shape and no rows until this area's tables are built.
 */
@Controller('channels')
export class ChannelsController {
  @Get()
  list(@OrganisationId() organisationId: string): ListResult<never> {
    return emptyPage(organisationId);
  }
}
