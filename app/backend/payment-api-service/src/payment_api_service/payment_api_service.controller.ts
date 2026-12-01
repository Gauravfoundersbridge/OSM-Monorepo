import { Controller, Get, Req } from '@nestjs/common';
import { Request } from 'express';
import { OrderApiServiceClient } from '../clients/service-clients';
import { forwardHeaders } from '../clients/forward-headers';

@Controller()
export class DependencyController {
  constructor(private readonly dependency: OrderApiServiceClient) {}
  @Get('ping-dependency')
  async pingDependency(@Req() request: Request): Promise<Record<string, unknown>> {
    return {
      status: 'ok',
      dependency: await this.dependency.health(forwardHeaders(request.headers)),
    };
  }
}
