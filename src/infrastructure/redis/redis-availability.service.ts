import { Injectable } from '@nestjs/common';
import { Clock } from '../../common/clock/clock';
import { AppConfigService } from '../../common/config/app-config.service';
import { AppLogger } from '../../common/logging/app-logger.service';
import { isTransientRedisError } from './redis-errors';
import {
  RedisAvailability,
  RedisRunOptions,
} from './redis-availability.port';

const defaultWait = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

@Injectable()
export class RedisAvailabilityService implements RedisAvailability {
  private readonly retryAttempts: number;
  private readonly retryBackoffMs: number;
  private readonly circuitFailures: number;
  private readonly circuitCooldownMs: number;
  private failures = 0;
  private openedAt: number | null = null;

  constructor(
    config: AppConfigService,
    private readonly clock: Clock,
    private readonly logger: AppLogger,
  ) {
    const settings = config.value.redis.availability;
    this.retryAttempts = settings.retryAttempts;
    this.retryBackoffMs = settings.retryBackoffMs;
    this.circuitFailures = settings.circuitFailures;
    this.circuitCooldownMs = settings.circuitCooldownSeconds * 1000;
  }

  canAttempt(): boolean {
    if (this.openedAt === null) return true;
    return (
      this.clock.now().getTime() - this.openedAt >= this.circuitCooldownMs
    );
  }

  isOpen(): boolean {
    return this.openedAt !== null && !this.canAttempt();
  }

  isTransient(error: unknown): boolean {
    return isTransientRedisError(error);
  }

  async run<T>(
    operation: () => Promise<T>,
    options: RedisRunOptions = {},
  ): Promise<T> {
    const attempts = Math.max(
      1,
      Math.floor(options.attempts ?? this.retryAttempts),
    );
    const wait = options.wait ?? defaultWait;
    let lastError: unknown;

    for (let attempt = 0; attempt < attempts; attempt += 1) {
      try {
        const result = await operation();
        this.markSuccess();
        return result;
      } catch (error) {
        lastError = error;
        if (!isTransientRedisError(error)) throw error;
        if (attempt < attempts - 1) {
          const delayMs =
            this.retryBackoffMs * 2 ** attempt +
            Math.floor(Math.random() * 100);
          this.logger.event(
            'warn',
            'redis.retry',
            {
              attempt: attempt + 1,
              attempts,
              delayMs,
              errorName: error instanceof Error ? error.name : 'UnknownError',
            },
            'REDIS',
          );
          await wait(delayMs);
          continue;
        }
        this.markFailure();
        throw error;
      }
    }

    throw lastError;
  }

  markFailure(): void {
    this.failures += 1;
    if (this.failures >= this.circuitFailures) {
      this.openedAt = this.clock.now().getTime();
      this.logger.event(
        'warn',
        'redis.circuit.open',
        { failures: this.failures },
        'REDIS',
      );
    }
  }

  markSuccess(): void {
    if (this.failures > 0 || this.openedAt !== null) {
      this.logger.event('info', 'redis.circuit.closed', {}, 'REDIS');
    }
    this.failures = 0;
    this.openedAt = null;
  }
}
