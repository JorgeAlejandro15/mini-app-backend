import {
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { Clock } from '../../common/clock/clock';
import { AppConfigService } from '../../common/config/app-config.service';
import {
  DELIVERY_MAX_OBJECTS,
  DELIVERY_PREFIX,
} from '../../common/constants/limits';
import { AppError } from '../../common/errors/app-error';
import { AppLogger } from '../../common/logging/app-logger.service';
import { KEY_VALUE_STORE } from '../../infrastructure/redis/key-value-store.port';
import type { KeyValueStore } from '../../infrastructure/redis/key-value-store.port';
import {
  REDIS_AVAILABILITY,
  type RedisAvailability,
} from '../../infrastructure/redis/redis-availability.port';
import { OBJECT_STORAGE } from '../../infrastructure/storage/object-storage.port';
import type {
  ObjectStorage,
  StorageUsage,
  StoredObject,
} from '../../infrastructure/storage/object-storage.port';
import { DeliveryReceipt, OpenedDelivery } from './delivery.types';

const ID_PATTERN = /^[A-Za-z0-9_-]{22}$/;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const USED_KEY_PREFIX = 'delivery:used:';
const RETRY_AFTER_QUOTA_SECONDS = 600;
const RETRY_AFTER_UNAVAILABLE_SECONDS = 300;

@Injectable()
export class DeliveriesService {
  constructor(
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(KEY_VALUE_STORE) private readonly store: KeyValueStore,
    @Inject(REDIS_AVAILABILITY)
    private readonly availability: RedisAvailability,
    private readonly config: AppConfigService,
    private readonly clock: Clock,
    private readonly logger: AppLogger,
  ) {}

  async create(body: Buffer): Promise<DeliveryReceipt> {
    const started = this.clock.now().getTime();
    if (!Buffer.isBuffer(body) || body.length === 0) {
      throw new AppError('BAD_REQUEST', {
        message: 'El archivo está vacío. Genera el documento de nuevo.',
      });
    }

    const settings = this.config.value.delivery;
    if (body.length > settings.maxBytes) {
      throw new AppError('PAYLOAD_TOO_LARGE', {
        message:
          'El archivo supera el tamaño máximo de 5 MB. Reduce las fotos o el contenido.',
      });
    }

    await this.assertQuota(body.length);

    const id = randomBytes(16).toString('base64url');
    const token = this.tokenFor(id);
    const expiresAt = new Date(
      this.clock.now().getTime() + settings.ttlSeconds * 1000,
    ).toISOString();
    const objectKey = `${DELIVERY_PREFIX}${id}`;

    try {
      await this.storage.put(objectKey, body, 'application/octet-stream', {
        'expires-at': expiresAt,
      });
    } catch (error) {
      this.logger.event(
        'error',
        'delivery.create.failure',
        {
          errorName: error instanceof Error ? error.name : 'UnknownError',
          bytes: body.length,
          durationMs: this.clock.now().getTime() - started,
        },
        'DELIVERIES',
      );
      throw new AppError('SERVICE_UNAVAILABLE', {
        message: 'No pudimos preparar la descarga. Inténtalo de nuevo.',
      });
    }

    this.logger.event(
      'info',
      'delivery.create.success',
      {
        bytes: body.length,
        expiresAt,
        durationMs: this.clock.now().getTime() - started,
      },
      'DELIVERIES',
    );

    return { id, token, expiresAt };
  }

  async open(id: string, token: string | undefined): Promise<OpenedDelivery> {
    const started = this.clock.now().getTime();
    const invalidToken =
      !ID_PATTERN.test(id) ||
      typeof token !== 'string' ||
      !TOKEN_PATTERN.test(token) ||
      !this.matches(id, token);
    if (invalidToken) {
      this.logger.event(
        'warn',
        'delivery.open.failure',
        { errorCode: 'DELIVERY_NOT_FOUND' },
        'DELIVERIES',
      );
      throw new AppError('DELIVERY_NOT_FOUND');
    }

    const usedKey = `${USED_KEY_PREFIX}${id}`;
    const claim = randomUUID();
    let degraded = false;

    if (this.availability.canAttempt()) {
      try {
        const claimed = await this.availability.run(() =>
          this.store.setIfAbsent(
            usedKey,
            claim,
            this.config.value.delivery.ttlSeconds,
          ),
        );
        if (claimed !== null && claimed !== claim) {
          this.logger.event(
            'warn',
            'delivery.open.failure',
            { errorCode: 'DELIVERY_EXPIRED' },
            'DELIVERIES',
          );
          throw new AppError('DELIVERY_EXPIRED');
        }
      } catch (error) {
        if (error instanceof AppError) throw error;
        if (!this.availability.isTransient(error)) {
          this.logger.event(
            'error',
            'delivery.open.failure',
            {
              errorName: error instanceof Error ? error.name : 'UnknownError',
              errorCode: 'SERVICE_UNAVAILABLE',
            },
            'DELIVERIES',
          );
          throw new AppError('SERVICE_UNAVAILABLE', {
            message:
              'No pudimos validar el enlace de descarga. Inténtalo de nuevo.',
          });
        }
        degraded = true;
        this.logger.event(
          'warn',
          'delivery.open.degraded',
          { reason: 'redis_unavailable' },
          'DELIVERIES',
        );
      }
    } else {
      degraded = true;
      this.logger.event(
        'warn',
        'delivery.open.degraded',
        { reason: 'circuit_open' },
        'DELIVERIES',
      );
    }

    const objectKey = `${DELIVERY_PREFIX}${id}`;
    let stored: StoredObject | null;
    try {
      stored = await this.storage.get(objectKey);
    } catch (error) {
      await this.releaseClaim(usedKey, claim);
      this.logger.event(
        'error',
        'delivery.open.failure',
        {
          errorName: error instanceof Error ? error.name : 'UnknownError',
          errorCode: 'SERVICE_UNAVAILABLE',
        },
        'DELIVERIES',
      );
      throw new AppError('SERVICE_UNAVAILABLE', {
        message: 'No pudimos leer el archivo. Inténtalo de nuevo.',
      });
    }

    if (!stored) {
      await this.releaseClaim(usedKey, claim);
      this.logger.event(
        'warn',
        'delivery.open.failure',
        { errorCode: 'DELIVERY_NOT_FOUND' },
        'DELIVERIES',
      );
      throw new AppError('DELIVERY_NOT_FOUND');
    }

    const expiresAt = stored.metadata?.['expires-at'];
    const expiresAtMs =
      typeof expiresAt === 'string' ? Date.parse(expiresAt) : Number.NaN;
    if (
      !Number.isFinite(expiresAtMs) ||
      expiresAtMs <= this.clock.now().getTime()
    ) {
      await this.deleteQuietly(objectKey);
      this.logger.event(
        'warn',
        'delivery.open.failure',
        { errorCode: 'DELIVERY_EXPIRED' },
        'DELIVERIES',
      );
      throw new AppError('DELIVERY_EXPIRED');
    }

    await this.deleteQuietly(objectKey);
    this.logger.event(
      'info',
      'delivery.open.success',
      {
        bytes: stored.body.length,
        durationMs: this.clock.now().getTime() - started,
        degraded,
      },
      'DELIVERIES',
    );
    return { body: stored.body };
  }

  private async assertQuota(additionalBytes: number): Promise<void> {
    const settings = this.config.value.delivery;
    let usage: StorageUsage;
    try {
      usage = await this.storage.usage(DELIVERY_PREFIX);
      if (
        !Number.isSafeInteger(usage.bytes) ||
        usage.bytes < 0 ||
        !Number.isSafeInteger(usage.objectCount) ||
        usage.objectCount < 0
      ) {
        throw new Error('invalid delivery usage');
      }
    } catch (error) {
      this.logger.event(
        'error',
        'delivery.create.failure',
        {
          errorName: error instanceof Error ? error.name : 'UnknownError',
          errorCode: 'STORAGE_CAPACITY_UNAVAILABLE',
        },
        'DELIVERIES',
      );
      throw new AppError('STORAGE_CAPACITY_UNAVAILABLE', {
        message:
          'No pudimos comprobar el espacio temporal de entrega. Inténtalo de nuevo en unos minutos.',
        retryAfterSeconds: RETRY_AFTER_UNAVAILABLE_SECONDS,
      });
    }

    if (
      usage.bytes + additionalBytes > settings.quotaBytes ||
      usage.objectCount >= DELIVERY_MAX_OBJECTS
    ) {
      this.logger.event(
        'warn',
        'delivery.create.failure',
        {
          errorCode: 'STORAGE_CAPACITY_EXCEEDED',
          bytes: additionalBytes,
          usedBytes: usage.bytes,
          objectCount: usage.objectCount,
          quotaBytes: settings.quotaBytes,
        },
        'DELIVERIES',
      );
      throw new AppError('STORAGE_CAPACITY_EXCEEDED', {
        message:
          'No hay espacio temporal para entregar el archivo. Inténtalo de nuevo en unos minutos.',
        retryAfterSeconds: RETRY_AFTER_QUOTA_SECONDS,
      });
    }
  }

  private tokenFor(id: string): string {
    return createHmac('sha256', this.config.value.permission.secret)
      .update(`delivery:${id}`)
      .digest('base64url');
  }

  private matches(id: string, token: string): boolean {
    const expected = Buffer.from(this.tokenFor(id), 'utf8');
    const received = Buffer.from(token, 'utf8');
    return (
      expected.length === received.length && timingSafeEqual(expected, received)
    );
  }

  private async releaseClaim(usedKey: string, claim: string): Promise<void> {
    try {
      await this.store.deleteIfValue(usedKey, claim);
    } catch {
      this.logger.event(
        'warn',
        'delivery.used.release_failure',
        {},
        'DELIVERIES',
      );
    }
  }

  private async deleteQuietly(objectKey: string): Promise<void> {
    try {
      await this.storage.delete(objectKey);
    } catch {
      this.logger.event('warn', 'delivery.delete.failure', {}, 'DELIVERIES');
    }
  }
}
