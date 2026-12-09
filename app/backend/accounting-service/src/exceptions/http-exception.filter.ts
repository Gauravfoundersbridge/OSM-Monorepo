import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common';
import { Request, Response } from 'express';
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  constructor(private readonly serverName: string) {}
  catch(exception: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const response = context.getResponse<Response>();
    const request = context.getRequest<Request>();
    const statusCode =
      exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
    const body = exception instanceof HttpException ? exception.getResponse() : undefined;
    const details =
      typeof body === 'object' &&
      body !== null &&
      Array.isArray((body as { message?: unknown }).message)
        ? (body as { message: string[] }).message
        : undefined;
    response.status(statusCode).json({
      statusCode,
      serverName: this.serverName,
      timestamp: new Date().toISOString(),
      path: request.url,
      exceptionMessage: exception instanceof Error ? exception.message : 'Unknown exception',
      ...(details ? { errors: details } : {}),
    });
  }
}
