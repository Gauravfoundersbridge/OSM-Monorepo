import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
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
import { OrderPage, OrdersService } from './orders.service';

@Controller('orders')
export class OrdersController {
  constructor(
    private readonly ordersService: OrdersService,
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
