import { PermissionArea, RequirePermission } from '../auth-scopes/require-permission.decorator';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { InjectQueue } from '@nestjs/bull';
import { Request, Response } from 'express';
import { Queue } from 'bull';
import {
  AccountingServiceClient,
  WarehouseManagementServiceClient,
} from '../clients/service-clients';
import { forwardHeaders } from '../clients/forward-headers';
import { claimsFromRequest } from '../auth-scopes/claims';
import { Actor } from '../common/actor.decorator';
import { ChangeActor } from './status/order-status';
import { OrganisationId } from '../common/organisation-id.decorator';
import { CreateOrderDto } from './dto/create-order.dto';
import {
  BulkTransitionDto,
  ORDER_TRANSITION_ACTIONS,
  OrderTransitionAction,
  TransitionOrderDto,
} from './dto/transition-order.dto';
import { ListOrdersQuery } from './dto/list-orders.query';
import { Order } from './entities/order.entity';
import {
  BulkTransitionResult,
  OrderDetail,
  OrderPage,
  OrderReasons,
  OrderStats,
  OrdersService,
} from './orders.service';
import { ImportSummary, OrderImportService } from './import/order-import.service';
import { ORDER_CSV_TEMPLATE, orderImportTemplateXlsx } from './import/order-csv';
import { XLSX_CONTENT_TYPE } from '../common/xlsx/xlsx';

/** The parts of a multer upload this controller reads. */
interface UploadedCsv {
  originalname: string;
  size: number;
  buffer: Buffer;
}

const MAX_CSV_BYTES = 2 * 1024 * 1024;

/**
 * `:id` only matches a UUID-shaped segment, so fixed paths on other order controllers
 * (`/orders/exceptions`, …) are not swallowed by this one; ParseUUIDPipe still validates.
 */
const ID = ':id([0-9a-fA-F-]{36})';

const ORDER_TRANSITION_ACTIONS_ENUM = Object.fromEntries(
  ORDER_TRANSITION_ACTIONS.map((action) => [action, action]),
) as Record<OrderTransitionAction, OrderTransitionAction>;

@PermissionArea('oms.orders.read', 'oms.orders.edit')
@Controller('orders')
export class OrdersController {
  constructor(
    private readonly ordersService: OrdersService,
    private readonly importService: OrderImportService,
    private readonly warehouse: WarehouseManagementServiceClient,
    private readonly accounting: AccountingServiceClient,
    @InjectQueue('notifications') private readonly notifications: Queue,
  ) {}

  @Get('ping-chain')
  async pingChain(@Req() request: Request): Promise<Record<string, unknown>> {
    const headers = forwardHeaders(request.headers);
    const warehouse = await this.warehouse.health(headers);
    const accounting = await this.accounting.health(headers);
    const job = await this.notifications.add('order-ping-chain', {
      message: 'OMS ping-chain notification',
      requestId: headers['x-request-id'] ?? null,
    });
    return { status: 'ok', hops: { warehouse, accounting, notificationJobId: job.id } };
  }

  @Get('ping-dependency')
  async pingDependency(@Req() request: Request): Promise<Record<string, unknown>> {
    return {
      status: 'ok',
      warehouse: await this.warehouse.health(forwardHeaders(request.headers)),
    };
  }

  /** 201 for a new order; 200 with the existing order when the channel order id repeats. */
  @RequirePermission('oms.orders.create')
  @Post()
  async create(
    @OrganisationId() organisationId: string,
    @Body() dto: CreateOrderDto,
    @Res({ passthrough: true }) response: Response,
    @Actor() actor: ChangeActor,
  ): Promise<Order> {
    const { order, duplicate } = await this.ordersService.create(organisationId, dto, actor);
    response.status(duplicate ? 200 : 201);
    return order;
  }

  @Get()
  list(
    @OrganisationId() organisationId: string,
    @Query() query: ListOrdersQuery,
    @Req() request: Request,
  ): Promise<OrderPage> {
    // §14 scopes: an executive scoped to locations / channels sees only those orders.
    return this.ordersService.list(organisationId, query, claimsFromRequest(request));
  }

  @Get('stats')
  stats(@OrganisationId() organisationId: string): Promise<OrderStats> {
    return this.ordersService.stats(organisationId);
  }

  @Get('import/template')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="orders-import-template.csv"')
  importTemplate(): string {
    return ORDER_CSV_TEMPLATE;
  }

  /** Excel version of the import template (client approved .xlsx, 11 Dec 2026). */
  @Get('import/template.xlsx')
  @Header('Content-Type', XLSX_CONTENT_TYPE)
  @Header('Content-Disposition', 'attachment; filename="orders-import-template.xlsx"')
  importTemplateXlsx(): StreamableFile {
    return new StreamableFile(orderImportTemplateXlsx());
  }

  /** multipart/form-data with the CSV in field `file`. Always 200 with a per-order report. */
  @RequirePermission('oms.orders.create')
  @Post('import')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_CSV_BYTES, files: 1 } }))
  async importCsv(
    @OrganisationId() organisationId: string,
    @UploadedFile() file: UploadedCsv | undefined,
  ): Promise<ImportSummary> {
    if (!file) throw new BadRequestException('Attach the CSV file in the "file" field');
    if (!/\.csv$/i.test(file.originalname)) throw new BadRequestException('File must be a .csv');
    return this.importService.importCsv(organisationId, file.buffer.toString('utf8'));
  }

  /** Bulk transitions (§5.1). Declared before the `:id` routes. */
  // Restricted to transition actions; allocation bulk actions live in AllocationController.
  @Post(`bulk/:action(${ORDER_TRANSITION_ACTIONS.join('|')})`)
  @HttpCode(200)
  bulk(
    @OrganisationId() organisationId: string,
    @Param('action', new ParseEnumPipe(ORDER_TRANSITION_ACTIONS_ENUM))
    action: OrderTransitionAction,
    @Body() dto: BulkTransitionDto,
    @Actor() actor: ChangeActor,
  ): Promise<BulkTransitionResult> {
    return this.ordersService.bulkTransition(organisationId, action, dto, actor);
  }

  @Get('reasons')
  reasons(): OrderReasons {
    return this.ordersService.reasons();
  }

  @Get(ID)
  findOne(
    @OrganisationId() organisationId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<OrderDetail> {
    return this.ordersService.findOne(organisationId, id);
  }

  @RequirePermission('oms.orders.confirm')
  @Post(`${ID}/confirm`)
  @HttpCode(200)
  confirm(
    @OrganisationId() organisationId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: TransitionOrderDto,
    @Actor() actor: ChangeActor,
  ): Promise<OrderDetail> {
    return this.ordersService.transition(organisationId, id, 'confirm', dto, actor);
  }

  @RequirePermission('oms.orders.hold')
  @Post(`${ID}/hold`)
  @HttpCode(200)
  hold(
    @OrganisationId() organisationId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: TransitionOrderDto,
    @Actor() actor: ChangeActor,
  ): Promise<OrderDetail> {
    return this.ordersService.transition(organisationId, id, 'hold', dto, actor);
  }

  @RequirePermission('oms.orders.release')
  @Post(`${ID}/release`)
  @HttpCode(200)
  release(
    @OrganisationId() organisationId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: TransitionOrderDto,
    @Actor() actor: ChangeActor,
  ): Promise<OrderDetail> {
    return this.ordersService.transition(organisationId, id, 'release', dto, actor);
  }

  @RequirePermission('oms.orders.cancel')
  @Post(`${ID}/cancel`)
  @HttpCode(200)
  cancel(
    @OrganisationId() organisationId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: TransitionOrderDto,
    @Actor() actor: ChangeActor,
  ): Promise<OrderDetail> {
    return this.ordersService.transition(organisationId, id, 'cancel', dto, actor);
  }

  @Post(`${ID}/complete`)
  @HttpCode(200)
  complete(
    @OrganisationId() organisationId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: TransitionOrderDto,
    @Actor() actor: ChangeActor,
  ): Promise<OrderDetail> {
    return this.ordersService.transition(organisationId, id, 'complete', dto, actor);
  }
}
