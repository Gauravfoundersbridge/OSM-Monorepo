import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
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
import { OrganisationId } from '../common/organisation-id.decorator';
import { CancelOrderDto, CreateOrderDto } from './dto/create-order.dto';
import { ListOrdersQuery } from './dto/list-orders.query';
import { Order } from './entities/order.entity';
import { OrderPage, OrderStats, OrdersService } from './orders.service';
import { ImportSummary, OrderImportService } from './import/order-import.service';
import { ORDER_CSV_TEMPLATE } from './import/order-csv';

/** The parts of a multer upload this controller reads. */
interface UploadedCsv {
  originalname: string;
  size: number;
  buffer: Buffer;
}

const MAX_CSV_BYTES = 2 * 1024 * 1024;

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
  @Post()
  async create(
    @OrganisationId() organisationId: string,
    @Body() dto: CreateOrderDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Order> {
    const { order, duplicate } = await this.ordersService.create(organisationId, dto);
    response.status(duplicate ? 200 : 201);
    return order;
  }

  @Get()
  list(
    @OrganisationId() organisationId: string,
    @Query() query: ListOrdersQuery,
  ): Promise<OrderPage> {
    return this.ordersService.list(organisationId, query);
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

  /** multipart/form-data with the CSV in field `file`. Always 200 with a per-order report. */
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

  @Get(':id')
  findOne(
    @OrganisationId() organisationId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<Order> {
    return this.ordersService.findOne(organisationId, id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(
    @OrganisationId() organisationId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: CancelOrderDto,
  ): Promise<Order> {
    return this.ordersService.cancel(organisationId, id, dto.reason);
  }
}
