import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import * as Sentry from '@sentry/node';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { AppConfig } from './config/config';
import { HttpExceptionFilter } from './exceptions/http-exception.filter';
async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { bufferLogs: true, rawBody: true });
  const config = app.get(ConfigService).getOrThrow<AppConfig>('app');
  if (config.sentryDsn) Sentry.init({ dsn: config.sentryDsn });
  app.useLogger(app.get(Logger));
  app.useGlobalFilters(new HttpExceptionFilter(config.serviceName));
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  // Build Spec 1 §11: every business route is under /v1; /health stays at the root for probes.
  app.setGlobalPrefix('v1', { exclude: ['health'] });
  app.enableCors();
  if (config.apiDocumentation) {
    const options = new DocumentBuilder()
      .setTitle(`${config.serviceName} API`)
      .setVersion('0.1.0')
      .build();
    SwaggerModule.setup('api-docs', app, SwaggerModule.createDocument(app, options));
  }
  await app.listen(config.port, '0.0.0.0');
}
void bootstrap();
