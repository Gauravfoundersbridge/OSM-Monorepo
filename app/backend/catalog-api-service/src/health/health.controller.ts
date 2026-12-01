import { Controller, Get } from '@nestjs/common';
import { HealthResponse } from '@oms/shared-types';
@Controller('health')
export class HealthController {
  @Get()
  getHealth(): HealthResponse {
    return { status: 'ok', service: 'catalog-api-service', timestamp: new Date().toISOString() };
  }
}
