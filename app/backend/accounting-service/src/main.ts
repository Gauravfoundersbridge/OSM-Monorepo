import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import * as Sentry from '@sentry/node';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { AppConfig } from './config/config';
import { HttpExceptionFilter } from './exceptions/http-exception.filter';
async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true });
  // CSV imports (B3e) send up to 1 MB of text.
  // Tally masters XML and opening CSVs (B7) can run to several MB; still bounded.
  app.useBodyParser('json', { limit: '25mb' });
  const config = app.get(ConfigService).getOrThrow<AppConfig>('app');
  if (config.sentryDsn) Sentry.init({ dsn: config.sentryDsn });
  app.useLogger(app.get(Logger));
  app.useGlobalFilters(new HttpExceptionFilter(config.serviceName));
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  // The web app reads PDF and CSV file names from Content-Disposition (B3e).
  app.enableCors({ exposedHeaders: ['Content-Disposition', 'X-Record-Count'] });
  if (config.apiDocumentation) {
    const options = new DocumentBuilder()
      .setTitle(`${config.serviceName} API`)
      .setDescription(
        'Books (accounting). Every /books endpoint needs the x-organisation-id header (tenant, until login lands); ' +
          'x-user-id is recorded as the actor. Money is in paise (whole numbers). Docs: docs/accounting/.',
      )
      .setVersion('0.1.0')
      .addGlobalParameters(
        {
          name: 'x-organisation-id',
          in: 'header',
          required: false,
          description: 'Tenant (organisation) UUID; required by /books endpoints',
          schema: { type: 'string', example: '00000000-0000-4000-8000-000000000001' },
        },
        {
          name: 'x-user-id',
          in: 'header',
          required: false,
          description: 'Acting user, recorded on postings (default: system)',
          schema: { type: 'string', example: 'satyam' },
        },
      )
      .build();
    SwaggerModule.setup('api-docs', app, SwaggerModule.createDocument(app, options), {
      swaggerOptions: { persistAuthorization: true, docExpansion: 'none', tagsSorter: 'alpha' },
    });
  }
  await app.listen(config.port, '0.0.0.0');
}
void bootstrap();
