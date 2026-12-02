import { Clock } from '../../common/clock/clock';
import { AppConfigService } from '../../common/config/app-config.service';
import { loadConfiguration } from '../../common/config/app.config';
import { AppLogger } from '../../common/logging/app-logger.service';
import type { KeyValueStore } from './key-value-store.port';
import type { RedisAvailability } from './redis-availability.port';
import { RedisCapacityService } from './redis-capacity.service';
import type { UpstashStatsPort, UpstashUsage } from './upstash-stats.port';

class FakeClock extends Clock {
  private current = new Date('2026-12-01T12:00:00.000Z');

  now(): Date {
    return this.current;
  }

  advanceSeconds(seconds: number): void {
    this.current = new Date(this.current.getTime() + seconds * 1000);
  }
}

const setup = (overrides: Record<string, string> = {}, withUpstash = true) => {
  const clock = new FakeClock();
  const config = {
    value: loadConfiguration({
      NODE_ENV: 'test',
      PERMISSION_SECRET: 'x'.repeat(32),
      ...(withUpstash
        ? {
            UPSTASH_EMAIL: 'dev@example.com',
            UPSTASH_API_KEY: 'read-only-key',
            UPSTASH_DATABASE_ID: 'db-1',
          }
        : {}),
      ...overrides,
    }),
  } as AppConfigService;
  const ping = jest.fn().mockResolvedValue(undefined);
  const store = { ping } as unknown as KeyValueStore;
  const fetch = jest.fn();
  const stats: UpstashStatsPort = { fetch };
  const availabilityMock = {
    canAttempt: jest.fn(() => true),
    run: jest.fn(),
    markFailure: jest.fn(),
    markSuccess: jest.fn(),
    isOpen: jest.fn(() => false),
    isTransient: jest.fn(() => true),
  };
  const availability = availabilityMock as unknown as RedisAvailability;
  const event = jest.fn();
  const logger = { event } as unknown as AppLogger;
  const service = new RedisCapacityService(
    store,
    stats,
    availability,
    config,
    clock,
    logger,
  );

  const usage = (
    commands: number,
    checkedAt = clock.now().toISOString(),
  ): UpstashUsage => ({
    commandsThisMonth: commands,
    bandwidthBytesThisMonth: 1000,
    storageBytes: 2000,
    checkedAt,
  });

  return {
    availability,
    availabilityMock,
    clock,
    event,
    fetch,
    ping,
    service,
    usage,
  };
};

describe('RedisCapacityService', () => {
  it('is disabled without Upstash credentials and never pings', async () => {
    const { service, fetch, ping } = setup({}, false);

    expect(service.enabled).toBe(false);
    await expect(service.assertCanRun(60)).resolves.toMatchObject({
      status: 'ok',
    });
    expect(await service.inspect()).toMatchObject({ status: 'ok' });
    expect(ping).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('reports ok and checks ping plus usage before allowing a sale', async () => {
    const { service, fetch, ping, availabilityMock, usage } = setup();
    fetch.mockResolvedValue(usage(100));

    const capacity = await service.assertCanRun(60);

    expect(capacity).toMatchObject({
      status: 'ok',
      usedCommands: 100,
      usableCommands: 450_000,
      remainingCommands: 449_900,
      reserveCommands: 60,
    });
    expect(ping).toHaveBeenCalledTimes(1);
    expect(availabilityMock.markSuccess).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('reports warning at 85% of usable commands', async () => {
    const { service, fetch, usage } = setup();
    fetch.mockResolvedValue(usage(382_500));

    expect(await service.inspect()).toMatchObject({
      status: 'warning',
      usedCommands: 382_500,
    });
  });

  it('blocks when used plus reserve exceeds usable commands', async () => {
    const { service, fetch, usage } = setup();
    fetch.mockResolvedValue(usage(449_941));

    await expect(service.assertCanRun(60)).rejects.toMatchObject({
      code: 'REDIS_CAPACITY_EXCEEDED',
      retryAfterSeconds: 3600,
    });
    expect(await service.inspect()).toMatchObject({ status: 'blocked' });
  });

  it('fails closed when the stats API fails and does not open the command circuit', async () => {
    const { service, fetch, availabilityMock } = setup();
    fetch.mockRejectedValue(new Error('upstash down'));

    expect(await service.inspect()).toMatchObject({
      status: 'unknown',
      usedCommands: null,
    });
    await expect(service.assertCanRun(60)).rejects.toMatchObject({
      code: 'REDIS_CAPACITY_UNAVAILABLE',
      retryAfterSeconds: 300,
    });
    expect(availabilityMock.markFailure).not.toHaveBeenCalled();
  });

  it('uses the positive cache and single-flight for concurrent inspections', async () => {
    const { service, fetch, usage } = setup();
    let resolveFetch!: (value: UpstashUsage) => void;
    fetch.mockReturnValue(
      new Promise<UpstashUsage>((resolve) => {
        resolveFetch = resolve;
      }),
    );

    const first = service.inspect();
    const second = service.inspect();
    resolveFetch(usage(100));

    await expect(first).resolves.toMatchObject({ usedCommands: 100 });
    await expect(second).resolves.toMatchObject({ usedCommands: 100 });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('uses the negative cache instead of hammering the API', async () => {
    const { service, fetch } = setup();
    fetch.mockRejectedValue(new Error('upstash down'));

    await service.inspect();
    await service.inspect();
    await expect(service.assertCanRun(60)).rejects.toBeTruthy();

    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('resets the usage only when the UTC month changes', async () => {
    const { service, fetch, clock, usage } = setup({
      REDIS_STATS_CACHE_SECONDS: '10',
    });
    fetch.mockResolvedValueOnce(usage(400_000));
    await service.inspect();

    clock.advanceSeconds(31 * 86_400);
    fetch.mockResolvedValueOnce(usage(1_000));
    await expect(service.inspect()).resolves.toMatchObject({
      usedCommands: 1_000,
    });
  });

  it('ignores a lower reading within the same UTC month', async () => {
    const { service, fetch, clock, usage } = setup({
      REDIS_STATS_CACHE_SECONDS: '10',
    });
    fetch.mockResolvedValueOnce(usage(400_000));
    await service.inspect();

    clock.advanceSeconds(10);
    fetch.mockResolvedValueOnce(usage(1_000));
    await expect(service.inspect()).resolves.toMatchObject({
      usedCommands: 400_000,
    });
  });

  it('fails closed when ping fails and marks the circuit failure', async () => {
    const { service, fetch, ping, availabilityMock } = setup();
    ping.mockRejectedValue(
      Object.assign(new Error('reset'), { code: 'ECONNRESET' }),
    );

    await expect(service.assertCanRun(60)).rejects.toMatchObject({
      code: 'REDIS_CAPACITY_UNAVAILABLE',
    });
    expect(availabilityMock.markFailure).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('fails fast when the circuit is open', async () => {
    const { service, fetch, ping, availabilityMock } = setup();
    availabilityMock.canAttempt.mockReturnValue(false);

    await expect(service.assertCanRun(60)).rejects.toMatchObject({
      code: 'REDIS_CAPACITY_UNAVAILABLE',
    });
    expect(ping).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects an invalid reserve', async () => {
    const { service } = setup();
    await expect(service.assertCanRun(-1)).rejects.toBeInstanceOf(RangeError);
  });
});
