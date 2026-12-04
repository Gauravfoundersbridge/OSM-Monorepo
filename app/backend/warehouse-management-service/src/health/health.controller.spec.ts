import { HealthController } from './health.controller';

describe('HealthController', () => {
  it('returns the service health payload', () => {
    const response = new HealthController().getHealth();
    expect(response.status).toBe('ok');
    expect(response.service).toBe('warehouse-management-service');
  });
});
