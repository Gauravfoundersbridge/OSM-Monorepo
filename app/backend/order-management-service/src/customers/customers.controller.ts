import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ListResult } from '../common/list';
import { OrganisationId } from '../common/organisation-id.decorator';
import { CustomerDetail, CustomersService, CustomerView } from './customers.service';
import { ListCustomersQuery } from './dto/list-customers.query';

/** Customers (Build Spec 1 §7.5). Phone and email are always masked; reveal is a later task. */
@Controller('customers')
export class CustomersController {
  constructor(private readonly customers: CustomersService) {}

  @Get()
  list(
    @OrganisationId() organisationId: string,
    @Query() query: ListCustomersQuery,
  ): Promise<ListResult<CustomerView>> {
    return this.customers.list(organisationId, query);
  }

  @Get(':id')
  get(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<CustomerDetail> {
    return this.customers.get(organisationId, id);
  }
}
