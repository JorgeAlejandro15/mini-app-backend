import { Inject, Injectable } from '@nestjs/common';
import { KEY_VALUE_STORE } from '../../infrastructure/redis/key-value-store.port';
import type { KeyValueStore } from '../../infrastructure/redis/key-value-store.port';
import {
  OBJECT_STORAGE,
  type ObjectStorage,
} from '../../infrastructure/storage/object-storage.port';
import {
  STORAGE_CAPACITY,
  type StorageCapacity,
  type StorageCapacityPort,
} from '../../infrastructure/storage/storage-capacity.port';
import {
  REDIS_CAPACITY,
  type RedisCapacity,
  type RedisCapacityPort,
} from '../../infrastructure/redis/redis-capacity.port';
import {
  REDIS_AVAILABILITY,
  type RedisAvailability,
} from '../../infrastructure/redis/redis-availability.port';
import * as ConfigNS from '../../common/config/app-config.service';
import * as ClockNS from '../../common/clock/clock';
import { AppLogger } from '../../common/logging/app-logger.service';

const PING_TIMEOUT_MS = 2000;

export interface HealthCheck {
  status: 'ok' | 'degraded' | 'not_configured' | 'configured';
  driver?: string;
  capacity?: StorageCapacity | RedisCapacity;
}

export interface HealthResponse {
  status: 'ok' | 'degraded';
  timestamp: string;
  uptimeSeconds: number;
  checks: {
    redis: HealthCheck;
    catalogStorage: HealthCheck;
    payments: HealthCheck;
  };
}

export interface LivenessResponse {
  status: 'ok';
  uptimeSeconds: number;
}

@Injectable()
export class HealthService {
  constructor(
    private readonly config: ConfigNS.AppConfigService,
    private readonly clock: ClockNS.Clock,
    @Inject(KEY_VALUE_STORE) private readonly store: KeyValueStore,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(STORAGE_CAPACITY) private readonly capacity: StorageCapacityPort,
    @Inject(REDIS_CAPACITY)
    private readonly redisCapacity: RedisCapacityPort,
    @Inject(REDIS_AVAILABILITY)
    private readonly redisAvailability: RedisAvailability,
    private readonly logger: AppLogger,
  ) {}

  live(): LivenessResponse {
    return {
      status: 'ok',
      uptimeSeconds: Math.floor(process.uptime()),
    };
  }

  async check(): Promise<HealthResponse> {
    const startedAt = Date.now();
    const [redisOk, storageOk, capacity, redisCapacity] = await Promise.all([
      this.pingWithTimeout(() => this.store.ping()),
      this.pingWithTimeout(() => this.storage.ping()),
      this.inspectCapacity(),
      this.inspectRedisCapacity(),
    ]);

    if (redisOk) this.redisAvailability.markSuccess();
    else this.redisAvailability.markFailure();

    const capacityDegraded =
      capacity.status === 'blocked' || capacity.status === 'unknown';
    const redisCapacityDegraded =
      redisCapacity !== null &&
      (redisCapacity.status === 'blocked' ||
        redisCapacity.status === 'unknown');
    const redisStatus = redisOk && !redisCapacityDegraded ? 'ok' : 'degraded';
    const catalogStorageOk = storageOk && !capacityDegraded;
    const status = redisStatus === 'ok' && catalogStorageOk ? 'ok' : 'degraded';
    const paymentsStatus = this.config.value.qvapay.configured
      ? 'configured'
      : 'not_configured';

    this.logger.event(
      'info',
      'health.check',
      {
        status,
        redisStatus,
        redisCapacityStatus: redisCapacity?.status ?? 'disabled',
        redisUsedCommands: redisCapacity?.usedCommands ?? null,
        catalogStorageStatus: catalogStorageOk ? 'ok' : 'degraded',
        capacityStatus: capacity.status,
        usedBytes: capacity.usedBytes,
        durationMs: Date.now() - startedAt,
        paymentsStatus,
      },
      'HEALTH',
    );

    return {
      status,
      timestamp: this.clock.now().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
      checks: {
        redis: {
          status: redisStatus,
          driver: this.redisDriver(),
          ...(redisCapacity ? { capacity: redisCapacity } : {}),
        },
        catalogStorage: {
          status: catalogStorageOk ? 'ok' : 'degraded',
          driver: this.storageDriver(),
          capacity,
        },
        payments: { status: paymentsStatus },
      },
    };
  }

  private redisDriver(): 'memory' | 'redis' {
    return this.config.value.redis.url ? 'redis' : 'memory';
  }

  private storageDriver(): 'memory' | 'r2' {
    const settings = this.config.value.storage;
    if (settings.driver === 'r2') return 'r2';
    if (settings.driver === 'memory') return 'memory';
    return settings.accountId &&
      settings.accessKeyId &&
      settings.secretAccessKey &&
      settings.bucket
      ? 'r2'
      : 'memory';
  }

  private async inspectRedisCapacity(): Promise<RedisCapacity | null> {
    if (!this.redisCapacity.enabled) return null;
    try {
      return await this.redisCapacity.inspect();
    } catch {
      const quota = this.config.value.redis.quota;
      return {
        status: 'unknown',
        usedCommands: null,
        limitCommands: quota.freeTierCommands,
        marginCommands: quota.safetyMarginCommands,
        usableCommands: quota.freeTierCommands - quota.safetyMarginCommands,
        remainingCommands: null,
        reserveCommands: quota.orderCommandReserve,
        warningPercent: quota.warningPercent,
        bandwidthBytes: null,
        storageBytes: null,
        checkedAt: null,
      };
    }
  }

  private async inspectCapacity(): Promise<StorageCapacity> {
    try {
      return await this.capacity.inspect();
    } catch {
      const quota = this.config.value.storage.quota;
      return {
        status: 'unknown',
        usedBytes: null,
        objectCount: null,
        limitBytes: quota.storageBytes,
        marginBytes: quota.marginBytes,
        usableBytes: quota.storageBytes - quota.marginBytes,
        remainingBytes: null,
        warningPercent: quota.warningPercent,
        checkedAt: this.clock.now().toISOString(),
      };
    }
  }

  private async pingWithTimeout(ping: () => Promise<void>): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        ping(),
        new Promise<void>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new Error('timeout')),
            PING_TIMEOUT_MS,
          );
        }),
      ]);
      return true;
    } catch {
      return false;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
