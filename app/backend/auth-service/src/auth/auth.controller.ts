import { Controller, Get, Headers, Post, Req } from '@nestjs/common';
import { Request } from 'express';
import { LogTracerClient } from '../clients/service-clients';
import { forwardHeaders } from '../clients/forward-headers';

@Controller('auth')
export class AuthController {
  constructor(private readonly logs: LogTracerClient) {}
  @Get('verify')
  verify(@Headers('authorization') authorization?: string): { valid: boolean } {
    return { valid: authorization === 'Bearer development-placeholder-token' };
  }
  @Post('issue')
  issue(): { token: string; placeholder: true } {
    return { token: 'development-placeholder-token', placeholder: true };
  }
  @Get('ping-dependency')
  async pingDependency(@Req() request: Request): Promise<unknown> {
    return this.logs.health(forwardHeaders(request.headers));
  }
}
