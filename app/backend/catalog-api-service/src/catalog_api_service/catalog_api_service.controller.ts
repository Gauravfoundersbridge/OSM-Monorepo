import { Controller, Get, Req } from '@nestjs/common';
import { Request } from 'express';
import { InventoryApiServiceClient } from '../clients/service-clients';
import { forwardHeaders } from '../clients/forward-headers';

@Controller()
export class DependencyController {
  constructor(private readonly dependency: InventoryApiServiceClient) {}
  @Get('ping-dependency')
  async pingDependency(@Req() request: Request): Promise<Record<string, unknown>> {
    return {
      status: 'ok',
      dependency: await this.dependency.health(forwardHeaders(request.headers)),
    };
  }
}
