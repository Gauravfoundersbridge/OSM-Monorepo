import { Body, Controller, Get, Logger, Post, Req } from '@nestjs/common';
import { Request } from 'express';
import { AuthClient } from '../clients/service-clients';
import { forwardHeaders } from '../clients/forward-headers';

@Controller('logs')
export class LogsController {
  private readonly logger = new Logger(LogsController.name);
  constructor(private readonly auth: AuthClient) {}
  @Post()
  ingest(@Body() entry: Record<string, unknown>): { accepted: true } {
    this.logger.log(JSON.stringify(entry));
    return { accepted: true };
  }
  @Get('ping-dependency')
  async pingDependency(@Req() request: Request): Promise<unknown> {
    return this.auth.health(forwardHeaders(request.headers));
  }
}
