import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { PermissionArea } from '../auth-scopes/require-permission.decorator';
import { OrganisationId } from '../common/organisation-id.decorator';
import { CreateWebhookDto, UpdateWebhookDto } from './dto';
import { WebhooksService } from './webhooks.service';

/** `:id` is UUID-shaped only, so `webhooks/deliveries` and courier `webhooks/in/...` never match it. */
const ID = ':id([0-9a-fA-F-]{36})';

/** Outbound webhook subscriptions and delivery log (Phase 10, §11 / §12). */
@Controller('webhooks')
@PermissionArea('oms.webhooks.manage', 'oms.webhooks.manage')
export class WebhooksController {
  constructor(private readonly webhooks: WebhooksService) {}

  @Get()
  list(@OrganisationId() org: string) {
    return this.webhooks.list(org);
  }

  /** The signing secret is in this response only. */
  @Post()
  create(@OrganisationId() org: string, @Body() dto: CreateWebhookDto) {
    return this.webhooks.create(org, dto, null);
  }

  /** Every delivery of the organisation (newest first); `?subscriptionId=&status=`. */
  @Get('deliveries')
  allDeliveries(
    @OrganisationId() org: string,
    @Query('subscriptionId') subscriptionId?: string,
    @Query('status') status?: string,
    @Query('limit') limit?: string,
  ) {
    return this.webhooks.listDeliveries(org, {
      subscriptionId,
      status,
      limit: limit ? Number(limit) || 50 : 50,
    });
  }

  @Post('deliveries/:deliveryId/retry')
  @HttpCode(200)
  retry(
    @OrganisationId() org: string,
    @Param('deliveryId', new ParseUUIDPipe()) deliveryId: string,
  ) {
    return this.webhooks.retry(org, deliveryId);
  }

  @Get(ID)
  get(@OrganisationId() org: string, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.webhooks.get(org, id);
  }

  @Patch(ID)
  update(
    @OrganisationId() org: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateWebhookDto,
  ) {
    return this.webhooks.update(org, id, dto);
  }

  @Delete(ID)
  @HttpCode(200)
  remove(@OrganisationId() org: string, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.webhooks.remove(org, id);
  }

  @Post(`${ID}/test`)
  @HttpCode(200)
  test(@OrganisationId() org: string, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.webhooks.test(org, id);
  }

  @Get(`${ID}/deliveries`)
  deliveries(
    @OrganisationId() org: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query('status') status?: string,
    @Query('limit') limit?: string,
  ) {
    return this.webhooks.listDeliveries(org, {
      subscriptionId: id,
      requireSubscription: true,
      status,
      limit: limit ? Number(limit) || 50 : 50,
    });
  }
}
