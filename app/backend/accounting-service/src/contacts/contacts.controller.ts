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
import { ApiTags } from '@nestjs/swagger';
import { ActorId, OrganisationId } from '../common/organisation-id.decorator';
import { Contact, Item } from './contacts.entities';
import {
  CreateContactDto,
  CreateItemDto,
  ListContactsQuery,
  ListItemsQuery,
  UpdateContactDto,
  UpdateItemDto,
} from './contacts.dto';
import { ContactPage, ContactsService } from './contacts.service';
import { ItemPage, ItemsService } from './items.service';

@ApiTags('Books · Contacts')
@Controller('books/contacts')
export class ContactsController {
  constructor(private readonly contacts: ContactsService) {}

  /** Customers and/or vendors with filters; `externalRef=oms.customerId:c_1` finds a linked one. */
  @Get()
  list(@OrganisationId() org: string, @Query() query: ListContactsQuery): Promise<ContactPage> {
    return this.contacts.list(org, query);
  }

  @Get(':id')
  get(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string): Promise<Contact> {
    return this.contacts.get(org, id);
  }

  @Post()
  create(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Body() dto: CreateContactDto,
  ): Promise<Contact> {
    return this.contacts.create(org, dto, actor);
  }

  /** Partial update; send the `version` you read (409 if someone changed it meanwhile). */
  @Patch(':id')
  update(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateContactDto,
  ): Promise<Contact> {
    return this.contacts.update(org, id, dto);
  }

  /** Only for contacts without transactions; others are deactivated with PATCH isActive=false. */
  @Delete(':id')
  @HttpCode(204)
  remove(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.contacts.remove(org, id);
  }
}

@ApiTags('Books · Items')
@Controller('books/items')
export class ItemsController {
  constructor(private readonly items: ItemsService) {}

  @Get()
  list(@OrganisationId() org: string, @Query() query: ListItemsQuery): Promise<ItemPage> {
    return this.items.list(org, query);
  }

  @Get(':id')
  get(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string): Promise<Item> {
    return this.items.get(org, id);
  }

  @Post()
  create(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Body() dto: CreateItemDto,
  ): Promise<Item> {
    return this.items.create(org, dto, actor);
  }

  @Patch(':id')
  update(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateItemDto,
  ): Promise<Item> {
    return this.items.update(org, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@OrganisationId() org: string, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.items.remove(org, id);
  }
}
