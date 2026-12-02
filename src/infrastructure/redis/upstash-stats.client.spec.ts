import { Clock } from '../../common/clock/clock';
import { AppConfigService } from '../../common/config/app-config.service';
import { loadConfiguration } from '../../common/config/app.config';
import { AppLogger } from '../../common/logging/app-logger.service';
import { UpstashStatsClient } from './upstash-stats.client';

class FakeClock extends Clock {
  now(): Date {
    return new Date('2026-12-01T12:00:00.000Z');
  }
}

const setup = (overrides: Record<string, string> = {}) => {
  const config = {
    value: loadConfiguration({
      NODE_ENV: 'test',
      PERMISSION_SECRET: 'x'.repeat(32),
      UPSTASH_EMAIL: 'dev@example.com',
      UPSTASH_API_KEY: 'read-only-key',
      UPSTASH_DATABASE_ID: 'db-1',
      ...overrides,
    }),
  } as AppConfigService;
  const event = jest.fn();
  const logger = { event } as unknown as AppLogger;
  const client = new UpstashStatsClient(config, new FakeClock(), logger);
  return { client, event };
};

describe('UpstashStatsClient', () => {
  let fetchMock: jest.SpyInstance;

  beforeEach(() => {
    fetchMock = jest.spyOn(globalThis, 'fetch');
  });

  afterEach(() => {
    fetchMock.mockRestore();
  });

  it('reads the monthly command, bandwidth and storage fields', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          total_monthly_requests: 1234,
          total_monthly_bandwidth: 5678,
          current_storage: 90,
          total_monthly_storage: 999,
          daily_net_commands: [],
        }),
        { status: 200 },
      ),
    );
    const { client } = setup();

    const usage = await client.fetch();

    expect(usage).toEqual({
      commandsThisMonth: 1234,
      bandwidthBytesThisMonth: 5678,
      storageBytes: 90,
      checkedAt: '2026-12-01T12:00:00.000Z',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.upstash.com/v2/redis/stats/db-1');
    expect(init.method).toBe('GET');
    expect(init.headers).toMatchObject({
      Authorization: `Basic ${Buffer.from('dev@example.com:read-only-key').toString('base64')}`,
      Accept: 'application/json',
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('accepts numeric strings from the API', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          total_monthly_requests: '10',
          total_monthly_bandwidth: '20',
          current_storage: '30',
        }),
        { status: 200 },
      ),
    );

    await expect(setup().client.fetch()).resolves.toMatchObject({
      commandsThisMonth: 10,
      bandwidthBytesThisMonth: 20,
      storageBytes: 30,
    });
  });

  it('rejects non-2xx responses without logging the key or database id', async () => {
    fetchMock.mockResolvedValue(new Response('nope', { status: 401 }));
    const { client, event } = setup();

    await expect(client.fetch()).rejects.toThrow(/request failed/);

    const fields = (
      event.mock.calls as Array<
        [string, string, Record<string, unknown>, string]
      >
    )[0][2];
    expect(fields).toMatchObject({ httpStatus: 401 });
    const serialized = JSON.stringify(fields);
    expect(serialized).not.toContain('read-only-key');
    expect(serialized).not.toContain('dev@example.com');
    expect(serialized).not.toContain('db-1');
  });

  it('rejects invalid or negative fields', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          total_monthly_requests: -1,
          total_monthly_bandwidth: 0,
          current_storage: 0,
        }),
        { status: 200 },
      ),
    );

    await expect(setup().client.fetch()).rejects.toThrow(/Invalid/);
  });

  it('rejects a timeout', async () => {
    fetchMock.mockRejectedValue(
      Object.assign(new Error('timed out'), { name: 'TimeoutError' }),
    );

    await expect(setup().client.fetch()).rejects.toThrow(/timed out/);
  });
});
