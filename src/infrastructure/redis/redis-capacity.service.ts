import { Inject, Injectable } from '@nestjs/common';
import { Clock } from '../../common/clock/clock';
import { AppConfigService } from '../../common/config/app-config.service';
import { AppError } from '../../common/errors/app-error';
import { AppLogger } from '../../common/logging/app-logger.service';
import { KEY_VALUE_STORE } from './key-value-store.port';
import type { KeyValueStore } from './key-value-store.port';
import { REDIS_AVAILABILITY } from './redis-availability.port';
import type { RedisAvailability } from './redis-availability.port';
import { REDIS_CAPACITY } from './redis-capacity.port';
import type {
  RedisCapacity,
  RedisCapacityPort,
} from './redis-capacity.port';
import { UPSTASH_STATS } from './upstash-stats.port';
import type { UpstashStatsPort } from './upstash-stats.port';

const RETRY_AFTER_BLOCKED_SECONDS = 3600;
const RETRY_AFTER_UNAVAILABLE_SECONDS = 300;

interface Measurement {
  commands: number;
  bandwidthBytes: number;
  storageBytes: number;
  checkedAt: string;
}

const isSafeNonNegativeInt = (value: number): value is number =>
  Number.isSafeInteger(value) && value >= 0;

@Injectable()
export class RedisCapacityService implements RedisCapacityPort {
  private readonly limitCommands: number;
  private readonly marginCommands: number;
  private readonly usableCommands: number;
  private readonly warningPercent: number;
  private readonly reserveCommands: number;
  private readonly statsCacheSeconds: number;
  private readonly commandTimeoutMs: number;
  private readonly capacityEnabled: boolean;
  private lastSuccess: Measurement | null = null;
  private lastUsed: number | null = null;
  private periodKey: string | null = null;
  private failedAt: number | null = null;
  private inFlight: Promise<Measurement> | null = null;

  constructor(
    @Inject(KEY_VALUE_STORE) private readonly store: KeyValueStore,
    @Inject(UPSTASH_STATS) private readonly stats: UpstashStatsPort,
    @Inject(REDIS_AVAILABILITY)
    private readonly availability: RedisAvailability,
    config: AppConfigService,
    private readonly clock: Clock,
    private readonly logger: AppLogger,
  ) {
    const quota = config.value.redis.quota;
    this.limitCommands = quota.freeTierCommands;
    this.marginCommands = quota.safetyMarginCommands;
    this.usableCommands = quota.freeTierCommands - quota.safetyMarginCommands;
    this.warningPercent = quota.warningPercent;
    this.reserveCommands = quota.orderCommandReserve;
    this.statsCacheSeconds = quota.statsCacheSeconds;
    this.commandTimeoutMs = config.value.redis.availability.commandTimeoutMs;
    this.capacityEnabled = quota.enabled;

    if (!quota.enabled && config.value.nodeEnv !== 'production') {
      this.logger.event(
        'warn',
        'redis.capacity.disabled',
        { reason: 'missing_upstash_credentials' },
        'REDIS',
      );
    }
  }

  get enabled(): boolean {
    return this.capacityEnabled;
  }

  async inspect(): Promise<RedisCapacity> {
    if (!this.enabled) return this.syntheticCapacity();
    if (this.lastSuccess && this.isFreshMeasurement()) {
      return this.toCapacity(this.lastSuccess);
    }
    if (this.hasFreshFailure()) return this.unknownCapacity();
    try {
      return this.toCapacity(await this.measure());
    } catch {
      return this.unknownCapacity();
    }
  }

  async assertCanRun(reserve: number): Promise<RedisCapacity> {
    if (!isSafeNonNegativeInt(reserve)) {
      throw new RangeError('reserve must be a non-negative safe integer');
    }
    if (!this.enabled) return this.syntheticCapacity();

    if (!this.availability.canAttempt()) {
      this.logUnavailable('circuit_open');
      throw new AppError('REDIS_CAPACITY_UNAVAILABLE', {
        retryAfterSeconds: RETRY_AFTER_UNAVAILABLE_SECONDS,
      });
    }

    try {
      await this.ping();
      this.availability.markSuccess();
    } catch (error) {
      this.availability.markFailure();
      this.logUnavailable('ping_failure', error);
      throw new AppError('REDIS_CAPACITY_UNAVAILABLE', {
        retryAfterSeconds: RETRY_AFTER_UNAVAILABLE_SECONDS,
      });
    }

    let measurement: Measurement;
    try {
      measurement = await this.measure();
    } catch (error) {
      this.logUnavailable('stats_failure', error);
      throw new AppError('REDIS_CAPACITY_UNAVAILABLE', {
        retryAfterSeconds: RETRY_AFTER_UNAVAILABLE_SECONDS,
      });
    }

    const capacity = this.toCapacity(measurement, reserve);
    if (measurement.commands + reserve > this.usableCommands) {
      this.logger.event(
        'warn',
        'redis.capacity.blocked',
        {
          usedCommands: measurement.commands,
          reserveCommands: reserve,
          usableCommands: this.usableCommands,
          retryAfterSeconds: RETRY_AFTER_BLOCKED_SECONDS,
        },
        'REDIS',
      );
      throw new AppError('REDIS_CAPACITY_EXCEEDED', {
        retryAfterSeconds: RETRY_AFTER_BLOCKED_SECONDS,
      });
    }
    return capacity;
  }

  private isFresh(checkedAt: string): boolean {
    const timestamp = Date.parse(checkedAt);
    if (!Number.isFinite(timestamp)) return false;
    return (
      this.clock.now().getTime() - timestamp < this.statsCacheSeconds * 1000
    );
  }

  private isFreshMeasurement(): boolean {
    return (
      this.lastSuccess !== null &&
      this.periodKey === this.currentPeriodKey() &&
      this.isFresh(this.lastSuccess.checkedAt)
    );
  }

  private hasFreshFailure(): boolean {
    return (
      this.failedAt !== null &&
      this.clock.now().getTime() - this.failedAt <
        this.statsCacheSeconds * 1000
    );
  }

  private async measure(): Promise<Measurement> {
    if (this.isFreshMeasurement()) return this.lastSuccess as Measurement;
    if (this.hasFreshFailure()) {
      throw new Error('Upstash stats temporarily unavailable');
    }
    if (this.inFlight) return this.inFlight;
    this.inFlight = this.performMeasure().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  private async performMeasure(): Promise<Measurement> {
    try {
      const usage = await this.stats.fetch();
      const periodKey = this.currentPeriodKey();
      const used =
        this.periodKey === periodKey && this.lastUsed !== null
          ? Math.max(this.lastUsed, usage.commandsThisMonth)
          : usage.commandsThisMonth;

      this.lastUsed = used;
      this.periodKey = periodKey;
      const measurement: Measurement = {
        commands: used,
        bandwidthBytes: usage.bandwidthBytesThisMonth,
        storageBytes: usage.storageBytes,
        checkedAt: usage.checkedAt,
      };
      this.lastSuccess = measurement;
      this.failedAt = null;
      return measurement;
    } catch (error) {
      this.failedAt = this.clock.now().getTime();
      this.logger.event(
        'error',
        'redis.capacity.measure_failure',
        {
          errorName: error instanceof Error ? error.name : 'UnknownError',
          errorCode: error instanceof AppError ? error.code : undefined,
        },
        'REDIS',
      );
      throw error;
    }
  }

  private currentPeriodKey(): string {
    const now = this.clock.now();
    return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  }

  private toCapacity(
    measurement: Measurement,
    reserve = this.reserveCommands,
  ): RedisCapacity {
    const used = measurement.commands;
    const remaining = Math.max(0, this.usableCommands - used);
    let status: RedisCapacity['status'] = 'ok';
    if (used + reserve > this.usableCommands) status = 'blocked';
    else if (used * 100 >= this.usableCommands * this.warningPercent) {
      status = 'warning';
    }
    return {
      status,
      usedCommands: used,
      limitCommands: this.limitCommands,
      marginCommands: this.marginCommands,
      usableCommands: this.usableCommands,
      remainingCommands: remaining,
      reserveCommands: reserve,
      warningPercent: this.warningPercent,
      bandwidthBytes: measurement.bandwidthBytes,
      storageBytes: measurement.storageBytes,
      checkedAt: measurement.checkedAt,
    };
  }

  private unknownCapacity(): RedisCapacity {
    const last = this.lastSuccess;
    return {
      status: 'unknown',
      usedCommands: last?.commands ?? null,
      limitCommands: this.limitCommands,
      marginCommands: this.marginCommands,
      usableCommands: this.usableCommands,
      remainingCommands:
        last === null
          ? null
          : Math.max(0, this.usableCommands - last.commands),
      reserveCommands: this.reserveCommands,
      warningPercent: this.warningPercent,
      bandwidthBytes: last?.bandwidthBytes ?? null,
      storageBytes: last?.storageBytes ?? null,
      checkedAt: last?.checkedAt ?? null,
    };
  }

  private syntheticCapacity(): RedisCapacity {
    return {
      status: 'ok',
      usedCommands: null,
      limitCommands: this.limitCommands,
      marginCommands: this.marginCommands,
      usableCommands: this.usableCommands,
      remainingCommands: null,
      reserveCommands: this.reserveCommands,
      warningPercent: this.warningPercent,
      bandwidthBytes: null,
      storageBytes: null,
      checkedAt: null,
    };
  }

  private async ping(): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        this.store.ping(),
        new Promise<void>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new Error('redis ping timeout')),
            this.commandTimeoutMs,
          );
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private logUnavailable(reason: string, error?: unknown): void {
    this.logger.event(
      'warn',
      'redis.capacity.unavailable',
      {
        reason,
        errorName: error instanceof Error ? error.name : undefined,
      },
      'REDIS',
    );
  }
}
