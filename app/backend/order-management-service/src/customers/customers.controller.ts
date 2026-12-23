import { PermissionArea, RequirePermission } from '../auth-scopes/require-permission.decorator';
import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ListResult } from '../common/list';
import { Desk, DeskActor } from '../common/desk-actor.decorator';
import { OrganisationId } from '../common/organisation-id.decorator';
import { CustomerProfileService } from './customer-profile.service';
import { CustomerDetail, CustomersService, CustomerView } from './customers.service';
import {
  BlockCustomerDto,
  CreditAdjustmentDto,
  MergeListQueryDto,
  MergeRequestDto,
  PatchCustomerDto,
  RevealDto,
  UnblockCustomerDto,
} from './dto/customer-v2.dto';
import { ListCustomersQuery } from './dto/list-customers.query';

/**
 * Customers (Build Spec 1 §7.5; design note 08). Phone and email are always masked; `reveal`
 * returns one value and is audited. Merge is maker-checker (requester ≠ approver).
 */
@PermissionArea('oms.customers.read', 'oms.customers.edit')
@Controller('customers')
export class CustomersController {
  constructor(
    private readonly customers: CustomersService,
    private readonly profiles: CustomerProfileService,
  ) {}

  @Get()
  list(
    @OrganisationId() organisationId: string,
    @Query() query: ListCustomersQuery,
  ): Promise<ListResult<CustomerView>> {
    return this.customers.list(organisationId, query);
  }

  @RequirePermission('oms.customers.merge')
  @Get('merge-requests')
  mergeRequests(@OrganisationId() organisationId: string, @Query() query: MergeListQueryDto) {
    return this.profiles.mergeRequests(organisationId, query.status ?? 'pending');
  }

  @RequirePermission('oms.customers.merge')
  @Post('merge-requests/:requestId/approve')
  approveMerge(
    @OrganisationId() organisationId: string,
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @Desk() actor: DeskActor,
  ) {
    return this.profiles.decideMerge(organisationId, requestId, true, actor);
  }

  @RequirePermission('oms.customers.merge')
  @Post('merge-requests/:requestId/reject')
  rejectMerge(
    @OrganisationId() organisationId: string,
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @Desk() actor: DeskActor,
  ) {
    return this.profiles.decideMerge(organisationId, requestId, false, actor);
  }

  @Get(':id')
  get(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<CustomerDetail> {
    return this.customers.get(organisationId, id);
  }

  @Patch(':id')
  async patch(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PatchCustomerDto,
    @Headers('if-match') ifMatch: string | undefined,
    @Desk() actor: DeskActor,
  ) {
    const version =
      ifMatch !== undefined && ifMatch !== '' ? Number(ifMatch.replace(/"/g, '')) : null;
    await this.profiles.patch(
      organisationId,
      id,
      dto,
      Number.isFinite(version) ? version : null,
      actor,
    );
    return this.customers.get(organisationId, id);
  }

  @RequirePermission('oms.customers.block')
  @Post(':id/block')
  async block(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: BlockCustomerDto,
    @Desk() actor: DeskActor,
  ) {
    await this.profiles.block(organisationId, id, dto.scope, dto.reason, actor);
    return this.customers.get(organisationId, id);
  }

  @RequirePermission('oms.customers.block')
  @Post(':id/unblock')
  async unblock(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UnblockCustomerDto,
    @Desk() actor: DeskActor,
  ) {
    await this.profiles.unblock(organisationId, id, dto.reason, actor);
    return this.customers.get(organisationId, id);
  }

  @RequirePermission('oms.customers.reveal_pii')
  @Post(':id/reveal')
  reveal(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RevealDto,
    @Desk() actor: DeskActor,
  ) {
    return this.profiles.reveal(organisationId, id, dto.field, dto.reason, actor);
  }

  @Get(':id/orders')
  orders(@OrganisationId() organisationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.profiles.orders(organisationId, id);
  }

  @Get(':id/returns')
  returns(@OrganisationId() organisationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.profiles.returns(organisationId, id);
  }

  @Get(':id/rto')
  rto(@OrganisationId() organisationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.profiles.rto(organisationId, id);
  }

  @Get(':id/addresses')
  addresses(@OrganisationId() organisationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.profiles.addresses(organisationId, id);
  }

  @Get(':id/credit')
  credit(@OrganisationId() organisationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.profiles.credit(organisationId, id);
  }

  @Post(':id/credit-adjustments')
  adjustCredit(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreditAdjustmentDto,
    @Desk() actor: DeskActor,
  ) {
    return this.profiles.adjustCredit(organisationId, id, dto.amountPaise, dto.note, actor);
  }

  @Get(':id/timeline')
  timeline(@OrganisationId() organisationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.profiles.timeline(organisationId, id);
  }

  @RequirePermission('oms.customers.merge')
  @Post(':id/merge-requests')
  requestMerge(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MergeRequestDto,
    @Desk() actor: DeskActor,
  ) {
    return this.profiles.requestMerge(organisationId, id, dto.mergeId, dto.reason, actor);
  }
}
