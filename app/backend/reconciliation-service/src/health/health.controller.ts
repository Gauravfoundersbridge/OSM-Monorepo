import { Controller, Get } from '@nestjs/common';
import { HealthResponse } from '@oms/shared-types';
@Controller('health')
export class HealthController {
  @Get()
  getHealth(): HealthResponse {
    return { status: 'ok', service: 'reconciliation-service', timestamp: new Date().toISOString() };
  }
}
