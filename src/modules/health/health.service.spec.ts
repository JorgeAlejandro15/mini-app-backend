import { AppConfigService } from '../../common/config/app-config.service';
import { loadConfiguration } from '../../common/config/app.config';
import { MemoryKeyValueStore } from '../../infrastructure/redis/memory-key-value-store';
import { SystemClock } from '../../common/clock/system-clock';
import { HealthService } from './health.service';

describe('HealthService', () => {
  const config = {
    value: loadConfiguration({
      NODE_ENV: 'test',
      PERMISSION_SECRET: 'x'.repeat(32),
      QVAPAY_APP_ID: 'app-id',
      QVAPAY_APP_SECRET: 'app-secret',
    }),
  } as AppConfigService;
  const clock = new SystemClock();

  const setup = () => {
    const store = new MemoryKeyValueStore(clock);
    return { store, service: new HealthService(config, clock, store) };
  };

  it('reports redis ok with the memory driver', async () => {
    const { service } = setup();

    const health = await service.check();

    expect(health.checks.redis).toEqual({ status: 'ok', driver: 'memory' });
    expect(health.checks.payments.status).toBe('configured');
    expect(health.status).toBe('ok');
  });

  it('marks degraded when the redis ping fails', async () => {
    const { store, service } = setup();
    jest.spyOn(store, 'ping').mockRejectedValue(new Error('down'));

    const health = await service.check();

    expect(health.status).toBe('degraded');
    expect(health.checks.redis.status).toBe('degraded');
  });
});
