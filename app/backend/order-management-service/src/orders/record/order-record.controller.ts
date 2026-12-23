import { PermissionArea, RequirePermission } from '../../auth-scopes/require-permission.decorator';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpException,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { Actor } from '../../common/actor.decorator';
import { ListResult } from '../../common/list';
import { OrganisationId } from '../../common/organisation-id.decorator';
import { Order } from '../entities/order.entity';
import { ChangeActor } from '../status/order-status';
import {
  CreateNoteDto,
  ListExceptionsQuery,
  ReplaceLinesDto,
  ShippingAddressDto,
  TagsDto,
  UpdateOrderDto,
} from './dto/order-record.dto';
import { NoteView, OrderRecordService, TimelineItem } from './order-record.service';

/**
 * Order record extras (P1-08 tags, notes, timeline; P1-19 edits and the Exceptions view).
 * Registered before OrdersController so `GET /orders/exceptions` is not taken for an `:id`.
 */
@PermissionArea('oms.orders.read', 'oms.orders.edit')
@Controller('orders')
export class OrderRecordController {
  constructor(private readonly record: OrderRecordService) {}

  @Get('exceptions')
  listExceptions(
    @OrganisationId() organisationId: string,
    @Query() query: ListExceptionsQuery,
  ): Promise<ListResult<Order>> {
    return this.record.listExceptions(organisationId, query);
  }

  @RequirePermission('oms.orders.note')
  @Post(':id/tags')
  addTags(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TagsDto,
    @Actor() actor: ChangeActor,
  ): Promise<{ tags: string[] }> {
    return this.record.addTags(organisationId, id, dto.tags, actor, dto.version);
  }

  @RequirePermission('oms.orders.note')
  @Delete(':id/tags')
  removeTags(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TagsDto,
    @Actor() actor: ChangeActor,
  ): Promise<{ tags: string[] }> {
    return this.record.removeTags(organisationId, id, dto.tags, actor, dto.version);
  }

  @RequirePermission('oms.orders.note')
  @Get(':id/notes')
  listNotes(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ items: NoteView[] }> {
    return this.record.listNotes(organisationId, id);
  }

  @RequirePermission('oms.orders.note')
  @Post(':id/notes')
  addNote(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateNoteDto,
    @Actor() actor: ChangeActor,
  ): Promise<NoteView> {
    return this.record.addNote(organisationId, id, dto, actor);
  }

  @Get(':id/timeline')
  timeline(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ items: TimelineItem[] }> {
    return this.record.timeline(organisationId, id);
  }

  @Patch(':id')
  update(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateOrderDto,
    @Headers('if-match') ifMatch: string | undefined,
    @Actor() actor: ChangeActor,
  ): Promise<Order> {
    return this.record.updateHeader(
      organisationId,
      id,
      dto,
      requireVersion(ifMatch, dto.version),
      actor,
    );
  }

  @Put(':id/lines')
  replaceLines(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReplaceLinesDto,
    @Headers('if-match') ifMatch: string | undefined,
    @Actor() actor: ChangeActor,
  ): Promise<Order> {
    return this.record.replaceLines(
      organisationId,
      id,
      dto,
      requireVersion(ifMatch, dto.version),
      actor,
    );
  }

  @Put(':id/shipping-address')
  updateShippingAddress(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ShippingAddressDto,
    @Headers('if-match') ifMatch: string | undefined,
    @Actor() actor: ChangeActor,
  ): Promise<Order> {
    return this.record.updateShippingAddress(
      organisationId,
      id,
      dto,
      requireVersion(ifMatch, dto.version),
      actor,
    );
  }
}

/**
 * The version the client last saw (§11 `If-Match`), from the header (`3`, `"3"` or `W/"3"`)
 * or `body.version`. Missing → 428 Precondition Required; header and body disagreeing → 400.
 */
export function requireVersion(ifMatch: string | undefined, bodyVersion?: number): number {
  let header: number | undefined;
  if (ifMatch !== undefined && ifMatch.trim() !== '') {
    const match = /^(?:W\/)?"?(\d{1,9})"?$/.exec(ifMatch.trim());
    if (!match) throw new BadRequestException('If-Match must be the order version, e.g. "3".');
    header = Number(match[1]);
  }
  if (header !== undefined && bodyVersion !== undefined && header !== bodyVersion)
    throw new BadRequestException('If-Match and body.version disagree; send one version.');
  const version = header ?? bodyVersion;
  if (version === undefined)
    throw new HttpException(
      'Send the order version you are editing (If-Match header or body.version), so changes made by others are not overwritten.',
      HttpStatus.PRECONDITION_REQUIRED,
    );
  return version;
}
