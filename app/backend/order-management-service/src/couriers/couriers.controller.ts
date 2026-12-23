import { PermissionArea } from '../auth-scopes/require-permission.decorator';
import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { Actor } from '../common/actor.decorator';
import { ListResult } from '../common/list';
import { OrganisationId } from '../common/organisation-id.decorator';
import type { ChangeActor } from '../orders/status/order-status';
import { CourierAccountsService, CourierAccountView } from './courier-accounts.service';
import {
  CreateCourierAccountDto,
  ListCourierAccountsQuery,
  RegisterLocationDto,
  SetCredentialsDto,
  UpdateCourierAccountDto,
} from './dto/courier-account.dto';
import { readIfMatch } from './if-match';
import { CourierProvider } from './providers';

/**
 * `:id` only matches a UUID, so `/v1/couriers/rate-cards` (and other nested aliases) never fall
 * into these routes whatever order the modules register in.
 */
const ID = ':id([0-9a-fA-F-]{36})';

/**
 * Courier accounts (P2-04, Build Spec 1 §8.4, §11). `/v1/courier-accounts` is the §11 path;
 * `/v1/couriers` stays as the P1-17 alias the web app already calls. Static paths
 * (`providers`) are declared before `:id`.
 */
@PermissionArea('oms.couriers.read', 'oms.couriers.manage')
@Controller(['couriers', 'courier-accounts'])
export class CouriersController {
  constructor(private readonly accounts: CourierAccountsService) {}

  @Get()
  list(
    @OrganisationId() organisationId: string,
    @Query() query: ListCourierAccountsQuery,
  ): Promise<ListResult<CourierAccountView>> {
    return this.accounts.list(organisationId, query);
  }

  /** Provider catalogue: modes, services and the credential fields each one needs. */
  @Get('providers')
  providers(@OrganisationId() organisationId: string): readonly CourierProvider[] {
    // The catalogue is the same for every tenant; the header is still required like other routes.
    void organisationId;
    return this.accounts.providers();
  }

  @Post()
  create(
    @OrganisationId() organisationId: string,
    @Body() dto: CreateCourierAccountDto,
    @Actor() actor: ChangeActor,
  ): Promise<CourierAccountView> {
    return this.accounts.create(organisationId, dto, actor);
  }

  @Get(ID)
  get(
    @OrganisationId() organisationId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<CourierAccountView> {
    return this.accounts.get(organisationId, id);
  }

  @Patch(ID)
  update(
    @OrganisationId() organisationId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body() dto: UpdateCourierAccountDto,
    @Actor() actor: ChangeActor,
  ): Promise<CourierAccountView> {
    const version = readIfMatch(ifMatch, dto.version, true) as number;
    return this.accounts.update(organisationId, id, dto, version, actor);
  }

  /** Values are encrypted at rest and never returned; the answer is only the status. */
  @Put(`${ID}/credentials`)
  setCredentials(
    @OrganisationId() organisationId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: SetCredentialsDto,
    @Actor() actor: ChangeActor,
  ) {
    return this.accounts.setCredentials(organisationId, id, dto.values, actor);
  }

  @Post(`${ID}/test`)
  @HttpCode(200)
  test(
    @OrganisationId() organisationId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Actor() actor: ChangeActor,
  ) {
    return this.accounts.test(organisationId, id, actor);
  }

  @Post(`${ID}/register-location`)
  @HttpCode(200)
  registerLocation(
    @OrganisationId() organisationId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: RegisterLocationDto,
    @Actor() actor: ChangeActor,
  ): Promise<CourierAccountView> {
    return this.accounts.registerLocation(organisationId, id, dto, actor);
  }
}
