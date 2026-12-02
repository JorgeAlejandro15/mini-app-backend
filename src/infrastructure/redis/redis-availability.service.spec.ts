import { Clock } from '../../common/clock/clock';
import { AppConfigService } from '../../common/config/app-config.service';
import { loadConfiguration } from '../../common/config/app.config';
import { AppLogger } from '../../common/logging/app-logger.service';
import { RedisAvailabilityService } from './redis-availability.service';

class FakeClock extends Clock {
  private current = new Date('2026-12-01T12:00:00.000Z');

  now(): Date {
    return this.current;
  }

  advanceSeconds(seconds: number): void {
    this.current = new Date(this.current.getTime() + seconds * 1000);
  }
}

const transient = () =>
  Object.assign(new Error('connection reset'), { code: 'ECONNRESET' });

const setup = () => {
  const clock = new FakeClock();
  const config = {
    value: loadConfiguration({
      NODE_ENV: 'test',
      PERMISSION_SECRET: 'x'.repeat(32),
      REDIS_RETRY_ATTEMPTS: '2',
      REDIS_RETRY_BACKOFF_MS: '150',
      REDIS_CIRCUIT_FAILURES: '3',
      REDIS_CIRCUIT_COOLDOWN_SECONDS: '15',
    }),
  } as AppConfigService;
  const event = jest.fn();
  const logger = { event } as unknown as AppLogger;
  const service = new RedisAvailabilityService(config, clock, logger);
  const wait = jest.fn().mockResolvedValue(undefined);
  return { clock, event, service, wait };
};

describe('RedisAvailabilityService', () => {
  it('retries a transient error and succeeds', async () => {
    const { service, wait } = setup();
    const operation = jest
      .fn()
      .mockRejectedValueOnce(transient())
      .mockResolvedValueOnce('ok');

    await expect(service.run(operation, { wait })).resolves.toBe('ok');

    expect(operation).toHaveBeenCalledTimes(2);
    expect(wait).toHaveBeenCalledTimes(1);
    const [delayMs] = wait.mock.calls[0] as [number];
    expect(delayMs).toBeGreaterThanOrEqual(150);
    expect(delayMs).toBeLessThan(250);
  });

  it('marks a failure after exhausting the attempts', async () => {
    const { service, wait } = setup();
    const operation = jest.fn().mockRejectedValue(transient());

    await expect(service.run(operation, { wait })).rejects.toMatchObject({
      code: 'ECONNRESET',
    });

    expect(operation).toHaveBeenCalledTimes(2);
    expect(wait).toHaveBeenCalledTimes(1);
  });

  it('does not retry or mark a non-transient error', async () => {
    const { service, wait } = setup();
    const operation = jest.fn().mockRejectedValue(new Error('WRONGTYPE'));

    await expect(service.run(operation, { wait })).rejects.toThrow(/WRONGTYPE/);

    expect(operation).toHaveBeenCalledTimes(1);
    expect(wait).not.toHaveBeenCalled();
  });

  it('opens after three final transient failures and recovers after cooldown', async () => {
    const { clock, service, wait } = setup();
    const failing = jest.fn().mockRejectedValue(transient());

    for (let index = 0; index < 3; index += 1) {
      await expect(service.run(failing, { wait })).rejects.toBeTruthy();
    }

    expect(service.canAttempt()).toBe(false);
    expect(service.isOpen()).toBe(true);

    clock.advanceSeconds(15);
    expect(service.canAttempt()).toBe(true);
    expect(service.isOpen()).toBe(false);
  });

  it('closes the circuit after a successful half-open attempt', async () => {
    const { clock, service, wait } = setup();
    const failing = jest.fn().mockRejectedValue(transient());

    for (let index = 0; index < 3; index += 1) {
      await expect(service.run(failing, { wait })).rejects.toBeTruthy();
    }
    clock.advanceSeconds(15);

    await expect(
      service.run(jest.fn().mockResolvedValue('ok'), { wait }),
    ).resolves.toBe('ok');

    expect(service.canAttempt()).toBe(true);
    expect(service.isOpen()).toBe(false);
  });

  it.each([
    [
      'ECONNREFUSED',
      Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }),
    ],
    ['ETIMEDOUT', Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })],
    [
      'MaxRetriesPerRequestError',
      Object.assign(new Error('max retries'), {
        name: 'MaxRetriesPerRequestError',
      }),
    ],
    [
      'command timeout',
      Object.assign(new Error('Command timed out'), { name: 'Error' }),
    ],
    [
      'quota reply',
      Object.assign(new Error('ERR max requests limit exceeded'), {
        name: 'ReplyError',
      }),
    ],
    [
      'OOM reply',
      Object.assign(new Error('OOM command not allowed'), {
        name: 'ReplyError',
      }),
    ],
  ])('classifies %s as transient', (_name, error) => {
    const { service } = setup();
    expect(service.isTransient(error)).toBe(true);
  });

  it('does not classify WRONGTYPE or a programming error as transient', () => {
    const { service } = setup();
    expect(
      service.isTransient(
        Object.assign(new Error('WRONGTYPE Operation against a key'), {
          name: 'ReplyError',
        }),
      ),
    ).toBe(false);
    expect(service.isTransient(new TypeError('bad code'))).toBe(false);
  });
});
