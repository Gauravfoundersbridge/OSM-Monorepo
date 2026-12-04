import { Controller, Get, Req } from '@nestjs/common';
import { Request } from 'express';
import { AccountingServiceClient } from '../clients/service-clients';
import { forwardHeaders } from '../clients/forward-headers';

@Controller()
export class DependencyController {
  constructor(private readonly dependency: AccountingServiceClient) {}
  @Get('ping-dependency')
  async pingDependency(@Req() request: Request): Promise<Record<string, unknown>> {
    return {
      status: 'ok',
      dependency: await this.dependency.health(forwardHeaders(request.headers)),
    };
  }
}
