import { Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { HttpModule } from '@nestjs/axios';
import { LoggerModule } from 'nestjs-pino';
import { appConfig, AppConfig } from './config/config';
import { HealthModule } from './health/health.module';
import { ServiceModule } from './order_management_service/order_management_service.module';
import { ClientsModule } from './clients/clients.module';
import { ServiceAuthGuard } from './clients/service-auth.guard';
import { AuthScopesModule } from './auth-scopes/auth-scopes.module';
import { PermissionGuard } from './auth-scopes/permission.guard';
import { AuditInterceptor } from './clients/audit.interceptor';
import { BullModule } from '@nestjs/bull';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OutboxModule } from './outbox/outbox.module';
import { OmsModulesModule } from './oms-modules.module';
import { MasterDataModule } from './master-data/master-data.module';
import { CustomersModule } from './customers/customers.module';

@Module({
  imports: [
    AuthScopesModule,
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
    OmsModulesModule,
    OutboxModule,
    MasterDataModule,
    CustomersModule,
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
          autoLoadEntities: true,
          synchronize: false,
          retryAttempts: 1,
        };
      },
    }),
  ],
  providers: [
    { provide: APP_GUARD, useClass: ServiceAuthGuard },
    // §14 permissions, after authentication (log-only unless OMS_PERMISSIONS=enforce).
    { provide: APP_GUARD, useExisting: PermissionGuard },
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
  ],
})
export class AppModule {}
