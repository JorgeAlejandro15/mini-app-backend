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
import type {
  RedisCapacity,
  RedisCapacityPort,
} from '../../infrastructure/redis/redis-capacity.port';
import type { RedisAvailability } from '../../infrastructure/redis/redis-availability.port';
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

const baseRedisCapacity: RedisCapacity = {
  status: 'ok',
  usedCommands: 100,
  limitCommands: 500_000,
  marginCommands: 50_000,
  usableCommands: 450_000,
  remainingCommands: 449_900,
  reserveCommands: 60,
  warningPercent: 85,
  bandwidthBytes: 1_000,
  storageBytes: 2_000,
  checkedAt: '2026-01-01T00:00:00.000Z',
};

class FakeRedisCapacity implements RedisCapacityPort {
  enabled = false;
  next: RedisCapacity = baseRedisCapacity;
  readonly assertCanRun = jest.fn(() => Promise.resolve(this.next));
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
    const redisCapacity = new FakeRedisCapacity();
    const redisAvailabilityMock = {
      canAttempt: jest.fn().mockReturnValue(true),
      run: jest.fn(),
      markFailure: jest.fn(),
      markSuccess: jest.fn(),
      isOpen: jest.fn().mockReturnValue(false),
      isTransient: jest.fn().mockReturnValue(true),
    };
    const redisAvailability =
      redisAvailabilityMock as unknown as RedisAvailability;
    const service = new HealthService(
      config,
      clock,
      store,
      storage,
      capacity,
      redisCapacity,
      redisAvailability,
      logger,
    );
    return {
      capacity,
      config,
      event,
      redisAvailability: redisAvailabilityMock,
      redisCapacity,
      service,
      storage,
      store,
    };
  };

  it('oculta driver y capacidad en la respuesta pública de salud', async () => {
    const { service } = setup();

    const health = await service.check();

    expect(health.checks.redis).toEqual({ status: 'ok' });
    expect(health.checks.catalogStorage).toEqual({ status: 'ok' });
    expect(JSON.stringify(health)).not.toMatch(
      /driver|capacity|usedBytes|limitCommands|usedCommands/,
    );
    expect(health.status).toBe('ok');
  });

  it('mantiene el estado degradado cuando falla Redis o R2', async () => {
    const { service, store } = setup();
    jest.spyOn(store, 'ping').mockRejectedValue(new Error('Redis down'));

    const health = await service.check();

    expect(health.status).toBe('degraded');
    expect(health.checks.redis.status).toBe('degraded');
    expect(Object.keys(health.checks.redis)).toEqual(['status']);
  });

  it('marca degraded si el ping de storage falla sin lanzar', async () => {
    const { service, storage } = setup();
    jest.spyOn(storage, 'ping').mockRejectedValue(new Error('R2 down'));

    const health = await service.check();

    expect(health.status).toBe('degraded');
    expect(health.checks.catalogStorage.status).toBe('degraded');
  });

  it('warning de capacidad solo se registra en el log y no degrada la app', async () => {
    const { capacity, service, event } = setup();
    capacity.inspect.mockResolvedValue({
      ...baseCapacity,
      status: 'warning',
      usedBytes: 8_000_000_000,
    });

    const health = await service.check();

    expect(event).toHaveBeenCalledWith(
      'info',
      'health.check',
      expect.objectContaining({ capacityStatus: 'warning' }),
      'HEALTH',
    );
    expect(health.checks.catalogStorage).toEqual({ status: 'ok' });
    expect(health.status).toBe('ok');
  });

  it('capacidad blocked degrada catalogStorage y la app', async () => {
    const { capacity, service, event } = setup();
    capacity.inspect.mockResolvedValue({
      ...baseCapacity,
      status: 'blocked',
      usedBytes: 9_000_000_000,
      remainingBytes: 0,
    });

    const health = await service.check();

    expect(event).toHaveBeenCalledWith(
      'info',
      'health.check',
      expect.objectContaining({ capacityStatus: 'blocked' }),
      'HEALTH',
    );
    expect(health.checks.catalogStorage).toEqual({ status: 'degraded' });
    expect(health.status).toBe('degraded');
  });

  it('capacidad unknown degrada sin lanzar', async () => {
    const { capacity, service, event } = setup();
    capacity.inspect.mockResolvedValue({
      ...baseCapacity,
      status: 'unknown',
      usedBytes: null,
      remainingBytes: null,
    });

    const health = await service.check();

    expect(event).toHaveBeenCalledWith(
      'info',
      'health.check',
      expect.objectContaining({ capacityStatus: 'unknown' }),
      'HEALTH',
    );
    expect(health.checks.catalogStorage).toEqual({ status: 'degraded' });
    expect(health.status).toBe('degraded');
  });

  it('un error de inspect se trata como capacidad unknown sin filtrar el detalle', async () => {
    const { capacity, service, event } = setup();
    capacity.inspect.mockRejectedValue(new Error('ListBucket denied'));

    const health = await service.check();

    expect(event).toHaveBeenCalledWith(
      'info',
      'health.check',
      expect.objectContaining({ capacityStatus: 'unknown' }),
      'HEALTH',
    );
    expect(health.checks.catalogStorage).toEqual({ status: 'degraded' });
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

  it('registra redisCapacityStatus disabled cuando el gate está desactivado', async () => {
    const { service, event } = setup();

    const health = await service.check();

    expect(event).toHaveBeenCalledWith(
      'info',
      'health.check',
      expect.objectContaining({ redisCapacityStatus: 'disabled' }),
      'HEALTH',
    );
    expect(health.checks.redis).toEqual({ status: 'ok' });
  });

  it('inspecciona Redis cuando el gate está activo sin exponer capacidad', async () => {
    const { redisCapacity, service, event } = setup();
    redisCapacity.enabled = true;

    const health = await service.check();

    expect(event).toHaveBeenCalledWith(
      'info',
      'health.check',
      expect.objectContaining({ redisCapacityStatus: 'ok' }),
      'HEALTH',
    );
    expect(health.checks.redis).toEqual({ status: 'ok' });
    expect(health.status).toBe('ok');
  });

  it('warning de Redis solo se registra en el log y no degrada', async () => {
    const { redisCapacity, service, event } = setup();
    redisCapacity.enabled = true;
    redisCapacity.next = {
      ...baseRedisCapacity,
      status: 'warning',
      usedCommands: 400_000,
    };

    const health = await service.check();

    expect(event).toHaveBeenCalledWith(
      'info',
      'health.check',
      expect.objectContaining({ redisCapacityStatus: 'warning' }),
      'HEALTH',
    );
    expect(health.checks.redis).toEqual({ status: 'ok' });
    expect(health.status).toBe('ok');
  });

  it('blocked de Redis degrada redis y la app', async () => {
    const { redisCapacity, service, event } = setup();
    redisCapacity.enabled = true;
    redisCapacity.next = {
      ...baseRedisCapacity,
      status: 'blocked',
      usedCommands: 449_950,
      remainingCommands: 50,
    };

    const health = await service.check();

    expect(event).toHaveBeenCalledWith(
      'info',
      'health.check',
      expect.objectContaining({ redisCapacityStatus: 'blocked' }),
      'HEALTH',
    );
    expect(health.checks.redis).toEqual({ status: 'degraded' });
    expect(health.status).toBe('degraded');
  });

  it('unknown de Redis degrada sin lanzar y no filtra secretos', async () => {
    const { redisCapacity, service, event } = setup();
    redisCapacity.enabled = true;
    redisCapacity.inspect.mockRejectedValue(new Error('upstash down'));

    const health = await service.check();

    expect(event).toHaveBeenCalledWith(
      'info',
      'health.check',
      expect.objectContaining({ redisCapacityStatus: 'unknown' }),
      'HEALTH',
    );
    expect(health.checks.redis).toEqual({ status: 'degraded' });
    expect(health.status).toBe('degraded');
    expect(JSON.stringify(health)).not.toContain('upstash down');
  });

  it('marca éxito o fallo del circuito según el ping de health', async () => {
    const ok = setup();
    await ok.service.check();
    expect(ok.redisAvailability.markSuccess).toHaveBeenCalledTimes(1);
    expect(ok.redisAvailability.markFailure).not.toHaveBeenCalled();

    const failed = setup();
    jest.spyOn(failed.store, 'ping').mockRejectedValue(new Error('down'));
    await failed.service.check();
    expect(failed.redisAvailability.markFailure).toHaveBeenCalledTimes(1);
    expect(failed.redisAvailability.markSuccess).not.toHaveBeenCalled();
  });

  it('live no consulta dependencias externas ni escribe logs', () => {
    const {
      service,
      store,
      storage,
      capacity,
      redisCapacity,
      redisAvailability,
      event,
    } = setup();
    const storePing = jest.spyOn(store, 'ping');
    const storagePing = jest.spyOn(storage, 'ping');

    const result = service.live();

    expect(result.status).toBe('ok');
    expect(typeof result.uptimeSeconds).toBe('number');
    expect(result.uptimeSeconds).toBeGreaterThanOrEqual(0);
    expect(storePing).not.toHaveBeenCalled();
    expect(storagePing).not.toHaveBeenCalled();
    expect(capacity.inspect).not.toHaveBeenCalled();
    expect(redisCapacity.inspect).not.toHaveBeenCalled();
    expect(redisAvailability.canAttempt).not.toHaveBeenCalled();
    expect(redisAvailability.run).not.toHaveBeenCalled();
    expect(event).not.toHaveBeenCalled();
  });
});
