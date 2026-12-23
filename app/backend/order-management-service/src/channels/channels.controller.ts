import { PermissionArea } from '../auth-scopes/require-permission.decorator';
import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request } from 'express';
import { Actor } from '../common/actor.decorator';
import { OrganisationId } from '../common/organisation-id.decorator';
import type { ChangeActor } from '../orders/status/order-status';
import { ChannelsService } from './channels.service';
import { CreateConnectionDto, SyncDto, UpdateConnectionDto, UploadDto } from './dto/channels.dto';

const ID = ':id([0-9a-fA-F-]{36})';

/**
 * Channel connections (Build Spec 1 §8.1, §11 `/channels*`). Credentials are write-only.
 * `channels/listings` and `channels/inventory` live on their own controllers (UUID-shaped `:id`
 * keeps them apart).
 */
@PermissionArea('oms.orders.read', 'oms.channels.manage')
@Controller('channels')
export class ChannelsController {
  constructor(private readonly channels: ChannelsService) {}

  @Get()
  list(@OrganisationId() org: string) {
    return this.channels.list(org);
  }

  @Post()
  create(
    @OrganisationId() org: string,
    @Body() dto: CreateConnectionDto,
    @Actor() actor: ChangeActor,
  ) {
    return this.channels.create(org, dto, actor);
  }

  @Get(ID)
  get(@OrganisationId() org: string, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.channels.get(org, id);
  }

  @Patch(ID)
  update(
    @OrganisationId() org: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateConnectionDto,
  ) {
    return this.channels.update(org, id, dto);
  }

  @Delete(ID)
  disconnect(@OrganisationId() org: string, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.channels.setStatus(org, id, 'disconnected');
  }

  @Post(`${ID}/pause`)
  @HttpCode(200)
  pause(@OrganisationId() org: string, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.channels.setStatus(org, id, 'paused');
  }

  @Post(`${ID}/resume`)
  @HttpCode(200)
  resume(@OrganisationId() org: string, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.channels.setStatus(org, id, 'active');
  }

  @Post(`${ID}/disconnect`)
  @HttpCode(200)
  disconnectPost(@OrganisationId() org: string, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.channels.setStatus(org, id, 'disconnected');
  }

  @Post(`${ID}/test`)
  @HttpCode(200)
  test(@OrganisationId() org: string, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.channels.test(org, id);
  }

  @Post(`${ID}/sync`)
  @HttpCode(200)
  sync(
    @OrganisationId() org: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: SyncDto,
  ) {
    return this.channels.sync(org, id, dto?.since);
  }

  @Post(`${ID}/listings/sync`)
  @HttpCode(200)
  syncListings(@OrganisationId() org: string, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.channels.syncListings(org, id);
  }

  @Get(`${ID}/runs`)
  runs(@OrganisationId() org: string, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.channels.syncRuns(org, id);
  }

  /** Portal export: JSON `{ csv }` or a multipart `file`. */
  @Post(`${ID}/upload`)
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  upload(
    @OrganisationId() org: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @UploadedFile() file: { buffer: Buffer } | undefined,
    @Body() dto: Partial<UploadDto>,
  ) {
    const csv = file ? file.buffer.toString('utf8') : (dto?.csv ?? '');
    return this.channels.upload(org, id, csv);
  }
}

/** Channel push webhooks (no login; signature checked): `/v1/channels/webhooks/:provider/:id`. */
@Controller('channels/webhooks')
export class ChannelWebhooksController {
  constructor(private readonly channels: ChannelsService) {}

  @Post(':provider/:connectionId')
  @HttpCode(200)
  receive(
    @Param('provider') provider: string,
    @Param('connectionId') connectionId: string,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Req() req: RawBodyRequest<Request>,
    @Body() body: unknown,
  ) {
    const raw = req.rawBody ?? Buffer.from(JSON.stringify(body ?? {}));
    return this.channels.webhook(provider, connectionId, headers, raw, body);
  }
}
