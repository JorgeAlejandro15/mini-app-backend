import { HealthService } from './health.service';

describe('HealthService', () => {
  const clock = { now: () => new Date('2026-01-01T00:00:00.000Z') };

  it('reports unconfigured infrastructure in test environment', () => {
    const config = { value: { qvapay: { configured: false } } };
    const service = new HealthService(config as never, clock);

    const result = service.check();

    expect(result.status).toBe('ok');
    expect(result.timestamp).toBe('2026-01-01T00:00:00.000Z');
    expect(result.uptimeSeconds).toEqual(expect.any(Number));
    expect(result.checks).toEqual({
      redis: { status: 'not_configured' },
      catalogStorage: { status: 'not_configured' },
      payments: { status: 'not_configured' },
    });
  });

  it('reports configured payments when credentials exist', () => {
    const config = { value: { qvapay: { configured: true } } };
    const service = new HealthService(config as never, clock);

    expect(service.check().checks.payments.status).toBe('configured');
  });
});
