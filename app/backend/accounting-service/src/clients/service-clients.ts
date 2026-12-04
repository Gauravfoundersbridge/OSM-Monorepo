import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import { HealthResponse } from '@oms/shared-types';
import { AppConfig } from '../config/config';

abstract class BaseServiceClient {
  constructor(
    protected readonly http: HttpService,
    protected readonly config: ConfigService,
  ) {}
  protected async getHealth(url: string, headers: Record<string, string>): Promise<HealthResponse> {
    const response = await firstValueFrom(
      this.http.get<HealthResponse>(`${url}/health`, { headers }),
    );
    return response.data;
  }
}
@Injectable()
export class OrderManagementServiceClient extends BaseServiceClient {
  constructor(http: HttpService, config: ConfigService) {
    super(http, config);
  }
  health(headers: Record<string, string>): Promise<HealthResponse> {
    return this.getHealth(
      this.config.getOrThrow<AppConfig>('app').orderManagementServiceUrl,
      headers,
    );
  }
}
@Injectable()
export class WarehouseManagementServiceClient extends BaseServiceClient {
  constructor(http: HttpService, config: ConfigService) {
    super(http, config);
  }
  health(headers: Record<string, string>): Promise<HealthResponse> {
    return this.getHealth(
      this.config.getOrThrow<AppConfig>('app').warehouseManagementServiceUrl,
      headers,
    );
  }
}
@Injectable()
export class ReconciliationServiceClient extends BaseServiceClient {
  constructor(http: HttpService, config: ConfigService) {
    super(http, config);
  }
  health(headers: Record<string, string>): Promise<HealthResponse> {
    return this.getHealth(
      this.config.getOrThrow<AppConfig>('app').reconciliationServiceUrl,
      headers,
    );
    return this.getHealth(this.config.getOrThrow<AppConfig>('app').analyticsServiceUrl, headers);
  }
}
@Injectable()
export class AnalyticsServiceClient extends BaseServiceClient {
  constructor(http: HttpService, config: ConfigService) {
    super(http, config);
  }
  health(headers: Record<string, string>): Promise<HealthResponse> {
    return this.getHealth(this.config.getOrThrow<AppConfig>('app').analyticsServiceUrl, headers);
  }
}
@Injectable()
export class AccountingServiceClient extends BaseServiceClient {
  constructor(http: HttpService, config: ConfigService) {
    super(http, config);
  }
  health(headers: Record<string, string>): Promise<HealthResponse> {
    return this.getHealth(this.config.getOrThrow<AppConfig>('app').accountingServiceUrl, headers);
  }
}
@Injectable()
export class NotificationServiceClient extends BaseServiceClient {
  constructor(http: HttpService, config: ConfigService) {
    super(http, config);
  }
  health(headers: Record<string, string>): Promise<HealthResponse> {
    return this.getHealth(this.config.getOrThrow<AppConfig>('app').notificationServiceUrl, headers);
  }
}
@Injectable()
export class CronSchedulerClient extends BaseServiceClient {
  constructor(http: HttpService, config: ConfigService) {
    super(http, config);
  }
  health(headers: Record<string, string>): Promise<HealthResponse> {
    return this.getHealth(this.config.getOrThrow<AppConfig>('app').cronSchedulerUrl, headers);
  }
}
@Injectable()
export class LogTracerClient extends BaseServiceClient {
  constructor(http: HttpService, config: ConfigService) {
    super(http, config);
  }
  health(headers: Record<string, string>): Promise<HealthResponse> {
    return this.getHealth(this.config.getOrThrow<AppConfig>('app').logApiServiceUrl, headers);
  }
}
@Injectable()
export class AuthClient extends BaseServiceClient {
  constructor(http: HttpService, config: ConfigService) {
    super(http, config);
  }
  async health(headers: Record<string, string>): Promise<HealthResponse> {
    return this.getHealth(this.config.getOrThrow<AppConfig>('app').authApiServiceUrl, headers);
  }
  async verify(headers: Record<string, string>): Promise<boolean> {
    const url = this.config.getOrThrow<AppConfig>('app').authApiServiceUrl;
    const response = await firstValueFrom(
      this.http.get<{ valid: boolean }>(`${url}/auth/verify`, { headers }),
    );
    return response.data.valid;
  }
}
