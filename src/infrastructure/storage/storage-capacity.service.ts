import { Inject, Injectable } from '@nestjs/common';
import { CATALOG_MAX_BYTES } from '../../common/constants/limits';
import { AppConfigService } from '../../common/config/app-config.service';
import { Clock } from '../../common/clock/clock';
import { AppError } from '../../common/errors/app-error';
import { AppLogger } from '../../common/logging/app-logger.service';
import { OBJECT_STORAGE, type ObjectStorage } from './object-storage.port';
import {
  type StorageCapacity,
  type StorageCapacityPort,
  type StorageCapacityStatus,
} from './storage-capacity.port';

const CACHE_TTL_MS = 60_000;
const RETRY_AFTER_BLOCKED_SECONDS = 3600;
const RETRY_AFTER_UNAVAILABLE_SECONDS = 300;

interface RawMeasurement {
  usedBytes: number;
  objectCount: number;
  checkedAt: string;
}

interface CachedMeasurement {
  usedBytes: number | null;
  objectCount: number | null;
  checkedAt: string;
}

const isSafeNonNegativeInt = (value: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

@Injectable()
export class StorageCapacityService implements StorageCapacityPort {
  private readonly limitBytes: number;
  private readonly marginBytes: number;
  private readonly usableBytes: number;
  private readonly warningPercent: number;
  private measurement: CachedMeasurement | null = null;
  private inFlight: Promise<CachedMeasurement> | null = null;

  constructor(
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    private readonly config: AppConfigService,
    private readonly clock: Clock,
    private readonly logger: AppLogger,
  ) {
    const quota = config.value.storage.quota;
    this.limitBytes = quota.storageBytes;
    this.marginBytes = quota.marginBytes;
    this.usableBytes = quota.storageBytes - quota.marginBytes;
    this.warningPercent = quota.warningPercent;
  }

  async inspect(): Promise<StorageCapacity> {
    const cached = this.measurement;
    if (cached && this.isFresh(cached)) {
      return this.toCapacity(cached, CATALOG_MAX_BYTES);
    }
    try {
      return this.toCapacity(await this.measure(), CATALOG_MAX_BYTES);
    } catch (error) {
      this.logFailure(error);
      return this.toCapacity(
        this.measurement as CachedMeasurement,
        CATALOG_MAX_BYTES,
      );
    }
  }

  async assertCanStore(additionalBytes: number): Promise<StorageCapacity> {
    if (!isSafeNonNegativeInt(additionalBytes)) {
      throw new RangeError(
        'additionalBytes must be a non-negative safe integer',
      );
    }
    try {
      const measurement = await this.measure();
      const capacity = this.toCapacity(measurement, additionalBytes);
      if (
        capacity.usedBytes !== null &&
        capacity.usedBytes + additionalBytes > this.usableBytes
      ) {
        this.logger.event(
          'warn',
          'storage.capacity.blocked',
          {
            usedBytes: capacity.usedBytes,
            objectCount: capacity.objectCount,
            additionalBytes,
            status: capacity.status,
            retryAfterSeconds: RETRY_AFTER_BLOCKED_SECONDS,
          },
          'STORAGE',
        );
        throw new AppError('STORAGE_CAPACITY_EXCEEDED', {
          retryAfterSeconds: RETRY_AFTER_BLOCKED_SECONDS,
        });
      }
      return capacity;
    } catch (error) {
      if (error instanceof AppError) throw error;
      this.logFailure(error);
      throw new AppError('STORAGE_CAPACITY_UNAVAILABLE', {
        retryAfterSeconds: RETRY_AFTER_UNAVAILABLE_SECONDS,
      });
    }
  }

  private isFresh(measurement: CachedMeasurement): boolean {
    return (
      this.clock.now().getTime() - Date.parse(measurement.checkedAt) <
      CACHE_TTL_MS
    );
  }

  private async measure(): Promise<CachedMeasurement> {
    if (this.inFlight) return this.inFlight;
    this.inFlight = this.performMeasure().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  private async performMeasure(): Promise<CachedMeasurement> {
    try {
      const usage = await this.storage.usage();
      if (
        !isSafeNonNegativeInt(usage.bytes) ||
        !isSafeNonNegativeInt(usage.objectCount)
      ) {
        throw new Error('storage usage is not a valid non-negative integer');
      }
      const measurement: RawMeasurement = {
        usedBytes: usage.bytes,
        objectCount: usage.objectCount,
        checkedAt: this.clock.now().toISOString(),
      };
      this.measurement = measurement;
      return measurement;
    } catch (error) {
      this.measurement = {
        usedBytes: null,
        objectCount: null,
        checkedAt: this.clock.now().toISOString(),
      };
      throw error;
    }
  }

  private toCapacity(
    measurement: CachedMeasurement,
    referenceBytes: number,
  ): StorageCapacity {
    const usedBytes = measurement.usedBytes;
    const remainingBytes =
      usedBytes === null ? null : Math.max(0, this.usableBytes - usedBytes);
    let status: StorageCapacityStatus = 'ok';
    if (usedBytes === null) status = 'unknown';
    else if (usedBytes + referenceBytes > this.usableBytes) status = 'blocked';
    else if (usedBytes * 100 >= this.usableBytes * this.warningPercent)
      status = 'warning';
    return {
      status,
      usedBytes,
      objectCount: measurement.objectCount,
      limitBytes: this.limitBytes,
      marginBytes: this.marginBytes,
      usableBytes: this.usableBytes,
      remainingBytes,
      warningPercent: this.warningPercent,
      checkedAt: measurement.checkedAt,
    };
  }

  private logFailure(error: unknown): void {
    this.logger.event(
      'error',
      'storage.capacity.measure_failure',
      {
        errorName: error instanceof Error ? error.name : 'UnknownError',
        errorCode: error instanceof AppError ? error.code : undefined,
      },
      'STORAGE',
    );
  }
}
