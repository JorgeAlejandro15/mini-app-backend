import { Clock } from '../../common/clock/clock';
import { AppConfigService } from '../../common/config/app-config.service';
import { loadConfiguration } from '../../common/config/app.config';
import { AppLogger } from '../../common/logging/app-logger.service';
import { CATALOG_MAX_BYTES } from '../../common/constants/limits';
import type { ObjectStorage, StorageUsage } from './object-storage.port';
import { StorageCapacityService } from './storage-capacity.service';

class FakeClock extends Clock {
  private current: Date;

  constructor() {
    super();
    this.current = new Date('2026-01-01T00:00:00.000Z');
  }

  now(): Date {
    return this.current;
  }

  advanceSeconds(seconds: number): void {
    this.current = new Date(this.current.getTime() + seconds * 1000);
  }
}

const createStorage = () => {
  const usage = jest.fn();
  const storage = {
    put: jest.fn(),
    get: jest.fn(),
    delete: jest.fn(),
    usage,
    ping: jest.fn(),
    close: jest.fn(),
  } as unknown as ObjectStorage & { usage: jest.Mock };
  return { storage, usage };
};

describe('StorageCapacityService', () => {
  const config = {
    value: loadConfiguration({
      NODE_ENV: 'test',
      PERMISSION_SECRET: 'x'.repeat(32),
    }),
  } as AppConfigService;
  const logger = { event: jest.fn() } as unknown as AppLogger;
  const setup = () => {
    const clock = new FakeClock();
    const { storage, usage } = createStorage();
    usage.mockResolvedValue({
      bytes: 0,
      objectCount: 0,
    } satisfies StorageUsage);
    const service = new StorageCapacityService(storage, config, clock, logger);
    return { storage, service, clock, usage };
  };

  it('marca warning al 85% de los 9 GB usables', async () => {
    const { service, usage } = setup();
    usage.mockResolvedValue({ bytes: 7_650_000_000, objectCount: 1 });
    const capacity = await service.inspect();
    expect(capacity).toMatchObject({
      status: 'warning',
      usedBytes: 7_650_000_000,
      usableBytes: 9_000_000_000,
      remainingBytes: 1_350_000_000,
    });
  });

  it('marca blocked cuando ya no cabe un catálogo máximo', async () => {
    const { service, usage } = setup();
    usage.mockResolvedValue({ bytes: 8_999_999_999, objectCount: 1 });
    await expect(service.inspect()).resolves.toMatchObject({
      status: 'blocked',
      usedBytes: 8_999_999_999,
      remainingBytes: 1,
    });
  });

  it('bloquea cuando el catálogo adicional no cabe', async () => {
    const { service, usage } = setup();
    usage.mockResolvedValue({ bytes: 8_999_999_999, objectCount: 1 });
    await expect(service.assertCanStore(5 * 1024 * 1024)).rejects.toMatchObject(
      { code: 'STORAGE_CAPACITY_EXCEEDED' },
    );
  });

  it('permite exactamente el borde usable y bloquea tras llenar el hueco', async () => {
    const { service, usage } = setup();
    usage.mockResolvedValueOnce({
      bytes: 9_000_000_000 - 5 * 1024 * 1024,
      objectCount: 1,
    });
    await expect(
      service.assertCanStore(5 * 1024 * 1024),
    ).resolves.toMatchObject({ status: 'warning' });

    usage.mockResolvedValueOnce({
      bytes: 9_000_000_000,
      objectCount: 2,
    });
    await expect(service.assertCanStore(1)).rejects.toMatchObject({
      code: 'STORAGE_CAPACITY_EXCEEDED',
    });
    expect(usage).toHaveBeenCalledTimes(2);
  });

  it('falla cerrado si la medición falla', async () => {
    const { service, usage } = setup();
    usage.mockRejectedValue(new Error('list denied'));
    await expect(service.assertCanStore(1)).rejects.toMatchObject({
      code: 'STORAGE_CAPACITY_UNAVAILABLE',
    });
    await expect(service.inspect()).resolves.toMatchObject({
      status: 'unknown',
      usedBytes: null,
      remainingBytes: null,
    });
  });

  it('deduplica mediciones concurrentes y cachea solo health', async () => {
    const { service, clock, usage } = setup();
    usage.mockResolvedValue({ bytes: 100, objectCount: 1 });
    await Promise.all([service.inspect(), service.inspect()]);
    expect(usage).toHaveBeenCalledTimes(1);
    await service.inspect();
    expect(usage).toHaveBeenCalledTimes(1);
    clock.advanceSeconds(61);
    await service.inspect();
    expect(usage).toHaveBeenCalledTimes(2);
  });

  it('la guardia de pago no confía en la caché de health', async () => {
    const { service, usage } = setup();
    await service.inspect();
    usage.mockResolvedValue({ bytes: 8_999_999_999, objectCount: 1 });
    await expect(service.assertCanStore(5 * 1024 * 1024)).rejects.toMatchObject(
      { code: 'STORAGE_CAPACITY_EXCEEDED' },
    );
    expect(usage).toHaveBeenCalledTimes(2);
  });

  it('exige un entero seguro no negativo como adicional', async () => {
    const { service } = setup();
    await expect(service.assertCanStore(-1)).rejects.toThrow(RangeError);
    await expect(service.assertCanStore(1.5)).rejects.toThrow(RangeError);
  });

  it('para el health usa CATALOG_MAX_BYTES como referencia', async () => {
    const { service, usage } = setup();
    usage.mockResolvedValue({
      bytes: 9_000_000_000 - CATALOG_MAX_BYTES + 1,
      objectCount: 1,
    });
    await expect(service.inspect()).resolves.toMatchObject({
      status: 'blocked',
    });
  });
});
