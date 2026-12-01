import { Controller, Get, Req } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import { Request } from 'express';
import { Queue } from 'bull';
import { CatalogApiServiceClient, InventoryApiServiceClient } from '../clients/service-clients';
import { forwardHeaders } from '../clients/forward-headers';

@Controller('orders')
export class OrdersController {
  constructor(
    private readonly inventory: InventoryApiServiceClient,
    private readonly catalog: CatalogApiServiceClient,
    @InjectQueue('notifications') private readonly notifications: Queue,
  ) {}
  @Get('ping-chain')
  async pingChain(@Req() request: Request): Promise<Record<string, unknown>> {
    const headers = forwardHeaders(request.headers);
    const inventory = await this.inventory.health(headers);
    const catalog = await this.catalog.health(headers);
    const job = await this.notifications.add('order-ping-chain', {
      message: 'OMS ping-chain notification',
      requestId: headers['x-request-id'] ?? null,
    });
    return { status: 'ok', hops: { inventory, catalog, notificationJobId: job.id } };
  }
  @Get('ping-dependency')
  async pingDependency(@Req() request: Request): Promise<Record<string, unknown>> {
    return {
      status: 'ok',
      inventory: await this.inventory.health(forwardHeaders(request.headers)),
    };
  }
}
