import { Controller, Get, Req } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import { Request } from 'express';
import { Queue } from 'bull';
import {
  AccountingServiceClient,
  WarehouseManagementServiceClient,
} from '../clients/service-clients';
import { forwardHeaders } from '../clients/forward-headers';

@Controller('orders')
export class OrdersController {
  constructor(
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
}
