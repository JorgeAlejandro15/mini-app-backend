import { AppConfigService } from '../../common/config/app-config.service';
import { loadConfiguration } from '../../common/config/app.config';
import type { Clock } from '../../common/clock/clock';
import { SystemClock } from '../../common/clock/system-clock';
import type { AppLogger } from '../../common/logging/app-logger.service';
import { MemoryKeyValueStore } from '../../infrastructure/redis/memory-key-value-store';
import { MemoryObjectStorage } from '../../infrastructure/storage/memory-object-storage';
import type {
  StorageCapacity,
  StorageCapacityPort,
} from '../../infrastructure/storage/storage-capacity.port';
import { HealthService } from './health.service';

const baseCapacity: StorageCapacity = {
  status: 'ok',
  usedBytes: 0,
  objectCount: 0,
  limitBytes: 10_000_000_000,
  marginBytes: 1_000_000_000,
  usableBytes: 9_000_000_000,
  remainingBytes: 9_000_000_000,
  warningPercent: 85,
  checkedAt: '2026-01-01T00:00:00.000Z',
};

class FakeCapacity implements StorageCapacityPort {
  next: StorageCapacity = baseCapacity;
  readonly assertCanStore = jest.fn(() => Promise.resolve(this.next));
  readonly inspect = jest.fn(() => Promise.resolve(this.next));
}

describe('HealthService', () => {
  const setup = () => {
    const clock: Clock = new SystemClock();
    const store = new MemoryKeyValueStore(clock);
    const storage = new MemoryObjectStorage();
    const capacity = new FakeCapacity();
    const event = jest.fn();
    const logger = { event } as unknown as AppLogger;
    const config = {
      value: loadConfiguration({
        NODE_ENV: 'test',
        PERMISSION_SECRET: 'x'.repeat(32),
        QVAPAY_APP_ID: 'app-id',
        QVAPAY_APP_SECRET: 'app-secret',
      }),
    } as AppConfigService;
    const service = new HealthService(
      config,
      clock,
      store,
      storage,
      capacity,
      logger,
    );
    return { capacity, config, event, service, storage, store };
  };

  it('reporta redis, storage y capacidad ok con drivers en memoria', async () => {
    const { service } = setup();

    const health = await service.check();

    expect(health.checks.redis).toEqual({ status: 'ok', driver: 'memory' });
    expect(health.checks.catalogStorage).toMatchObject({
      status: 'ok',
      driver: 'memory',
    });
    expect(health.checks.catalogStorage.capacity).toMatchObject({
      status: 'ok',
      usedBytes: 0,
      usableBytes: 9_000_000_000,
    });
    expect(health.status).toBe('ok');
  });

  it('marca degraded si el ping de storage falla sin lanzar', async () => {
    const { service, storage } = setup();
    jest.spyOn(storage, 'ping').mockRejectedValue(new Error('R2 down'));

    const health = await service.check();

    expect(health.status).toBe('degraded');
    expect(health.checks.catalogStorage.status).toBe('degraded');
  });

  it('warning de capacidad es visible pero no degrada la app', async () => {
    const { capacity, service } = setup();
    capacity.inspect.mockResolvedValue({
      ...baseCapacity,
      status: 'warning',
      usedBytes: 8_000_000_000,
    });

    const health = await service.check();

    expect(health.checks.catalogStorage.capacity?.status).toBe('warning');
    expect(health.checks.catalogStorage.status).toBe('ok');
    expect(health.status).toBe('ok');
  });

  it('capacidad blocked degrada catalogStorage y la app', async () => {
    const { capacity, service } = setup();
    capacity.inspect.mockResolvedValue({
      ...baseCapacity,
      status: 'blocked',
      usedBytes: 9_000_000_000,
      remainingBytes: 0,
    });

    const health = await service.check();

    expect(health.checks.catalogStorage.capacity?.status).toBe('blocked');
    expect(health.checks.catalogStorage.status).toBe('degraded');
    expect(health.status).toBe('degraded');
  });

  it('capacidad unknown degrada sin lanzar', async () => {
    const { capacity, service } = setup();
    capacity.inspect.mockResolvedValue({
      ...baseCapacity,
      status: 'unknown',
      usedBytes: null,
      remainingBytes: null,
    });

    const health = await service.check();

    expect(health.checks.catalogStorage.status).toBe('degraded');
    expect(health.status).toBe('degraded');
  });

  it('un error de inspect se trata como capacidad unknown', async () => {
    const { capacity, service } = setup();
    capacity.inspect.mockRejectedValue(new Error('ListBucket denied'));

    const health = await service.check();

    expect(health.checks.catalogStorage.capacity).toMatchObject({
      status: 'unknown',
      usedBytes: null,
      remainingBytes: null,
      limitBytes: 10_000_000_000,
      usableBytes: 9_000_000_000,
    });
    expect(health.checks.catalogStorage.status).toBe('degraded');
    expect(health.status).toBe('degraded');
    expect(JSON.stringify(health)).not.toContain('ListBucket');
  });

  it('payments not_configured es informativo y no degrada la app', async () => {
    const { config, service } = setup();
    config.value.qvapay.configured = false;

    const health = await service.check();

    expect(health.checks.payments.status).toBe('not_configured');
    expect(health.status).toBe('ok');
  });

  it('registra health.check sin credenciales ni endpoints', async () => {
    const { event, service } = setup();

    await service.check();

    expect(event).toHaveBeenCalledWith(
      'info',
      'health.check',
      expect.objectContaining({
        status: 'ok',
        redisStatus: 'ok',
        catalogStorageStatus: 'ok',
        capacityStatus: 'ok',
        usedBytes: 0,
      }),
      'HEALTH',
    );
    const calls = event.mock.calls as Array<
      [string, string, Record<string, unknown>, string]
    >;
    const fields = calls[0][2];
    expect(typeof fields.durationMs).toBe('number');
    const serialized = JSON.stringify(fields);
    expect(serialized).not.toContain('bucket');
    expect(serialized).not.toContain('endpoint');
    expect(serialized).not.toContain('accessKey');
    expect(serialized).not.toContain('secret');
  });
});
