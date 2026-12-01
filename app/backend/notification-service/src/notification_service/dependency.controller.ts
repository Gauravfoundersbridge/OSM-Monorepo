import { Controller, Get, Req } from '@nestjs/common';
import { Request } from 'express';
import { LogTracerClient } from '../clients/service-clients';
import { forwardHeaders } from '../clients/forward-headers';
@Controller()
export class DependencyController {
  constructor(private readonly logs: LogTracerClient) {}
  @Get('ping-dependency')
  async pingDependency(@Req() request: Request): Promise<unknown> {
    return this.logs.health(forwardHeaders(request.headers));
  }
}
