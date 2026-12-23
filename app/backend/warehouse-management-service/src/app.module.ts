import { Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { HttpModule } from '@nestjs/axios';
import { LoggerModule } from 'nestjs-pino';
import { appConfig, AppConfig } from './config/config';
import { HealthModule } from './health/health.module';
import { ServiceModule } from './warehouse_management_service/warehouse_management_service.module';
import { ClientsModule } from './clients/clients.module';
import { ServiceAuthGuard } from './clients/service-auth.guard';
import { AuditInterceptor } from './clients/audit.interceptor';
import { BullModule } from '@nestjs/bull';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AccessModule } from './access/access.module';
import { WmsAccessGuard } from './access/wms-access.guard';
import { CostStripInterceptor } from './access/cost-strip.interceptor';
import { AuditModule } from './audit/audit.module';
import { FilesModule } from './files/files.module';
import { OutboxModule } from './outbox/outbox.module';
import { SystemModule } from './system/system.module';
import { SetupModule } from './setup/setup.module';
import { InboundModule } from './inbound/inbound.module';
import { OutboundModule } from './outbound/outbound.module';
import { InventoryModule } from './inventory/inventory.module';
import { FloorModule } from './floor/floor.module';
import { ReturnsModule } from './returns/returns.module';
import { CountsModule } from './counts/counts.module';
import { TransfersModule } from './transfers/transfers.module';
import { KittingModule } from './kitting/kitting.module';
import { UsersModule } from './users/users.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, load: [appConfig] }),
    LoggerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const settings = config.getOrThrow<AppConfig>('app');
        return {
          pinoHttp: {
            name: settings.serviceName,
            ...(settings.logPretty
              ? { transport: { target: 'pino-pretty', options: { colorize: true } } }
              : {}),
          },
        };
      },
    }),
    HttpModule,
    ClientsModule,
    HealthModule,
    ServiceModule,
    BullModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const settings = config.getOrThrow<AppConfig>('app');
        return {
          prefix: settings.redisQueuePrefix,
          redis: {
            host: settings.redisHost,
            port: settings.redisPort,
            ...(settings.redisEnableSsl ? { tls: {} } : {}),
          },
        };
      },
    }),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const settings = config.getOrThrow<AppConfig>('app');
        return {
          type: 'postgres' as const,
          host: settings.postgresHost,
          port: settings.postgresPort,
          username: settings.postgresUser,
          password: settings.postgresPassword,
          database: settings.postgresDatabase,
          // Every WMS entity declares schema 'wms'; migrations own the DDL.
          autoLoadEntities: true,
          synchronize: false,
          retryAttempts: 1,
        };
      },
    }),
    AccessModule,
    AuditModule,
    OutboxModule,
    FilesModule,
    SystemModule,
    SetupModule,
    InventoryModule,
    InboundModule,
    OutboundModule,
    FloorModule,
    ReturnsModule,
    CountsModule,
    TransfersModule,
    KittingModule,
    UsersModule,
  ],
  providers: [
    // Order matters: platform auth first, then WMS permission + location scope.
    { provide: APP_GUARD, useClass: ServiceAuthGuard },
    { provide: APP_GUARD, useClass: WmsAccessGuard },
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
    { provide: APP_INTERCEPTOR, useClass: CostStripInterceptor },
  ],
})
export class AppModule {}
