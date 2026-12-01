import { Controller, Get, Req } from '@nestjs/common';
import { Request } from 'express';
import { NotificationServiceClient } from '../clients/service-clients';
import { forwardHeaders } from '../clients/forward-headers';
@Controller()
export class DependencyController {
  constructor(private readonly notification: NotificationServiceClient) {}
  @Get('ping-dependency')
  async pingDependency(@Req() request: Request): Promise<unknown> {
    return this.notification.health(forwardHeaders(request.headers));
  }
}
