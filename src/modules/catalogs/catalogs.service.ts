import { Inject, Injectable } from '@nestjs/common';
import { Clock } from '../../common/clock/clock';
import { generateSlug } from '../../common/utils/slug';
import { AppConfigService } from '../../common/config/app-config.service';
import { AppError } from '../../common/errors/app-error';
import { AppLogger } from '../../common/logging/app-logger.service';
import { OBJECT_STORAGE } from '../../infrastructure/storage/object-storage.port';
import type {
  ObjectStorage,
  StoredObject,
} from '../../infrastructure/storage/object-storage.port';
import { STORAGE_CAPACITY } from '../../infrastructure/storage/storage-capacity.port';
import type { StorageCapacityPort } from '../../infrastructure/storage/storage-capacity.port';
import {
  PaymentStore,
  PublishedCatalogRecord,
} from '../payments/payment.store';
import { PermissionPayload } from '../payments/permission.types';
import { CatalogNormalizer } from './catalog-normalizer';
import { CatalogDto } from './catalog.dto';
import { PublishedCatalog } from './catalog.types';

const DAY_MS = 86_400_000;
const LOCK_TTL_MS = 30_000;
const SLUG_PATTERN = /^[A-Za-z0-9_-]{22}$/;

export interface PublishResult {
  statusCode: 200 | 201;
  slug: string;
  publicUrl: string;
  expiresAt: string;
}

@Injectable()
export class CatalogsService {
  private readonly normalizer = new CatalogNormalizer();

  constructor(
    private readonly store: PaymentStore,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(STORAGE_CAPACITY) private readonly capacity: StorageCapacityPort,
    private readonly config: AppConfigService,
    private readonly clock: Clock,
    private readonly logger: AppLogger,
  ) {}

  async publish(
    dto: CatalogDto,
    permission: PermissionPayload,
  ): Promise<PublishResult> {
    const started = this.clock.now().getTime();
    const jti = permission.jti;
    const log = (event: string, fields: Record<string, unknown>): void =>
      this.logger.event('info', event, fields, 'CATALOGS');
    log('catalog.publish.start', { jti, productId: permission.productId });

    try {
      const grant = permission.grants.find(
        (candidate) => candidate.type === 'catalog:publish',
      );
      const days = grant?.days;
      if (
        !grant ||
        days === undefined ||
        !Number.isInteger(days) ||
        days <= 0
      ) {
        throw new AppError('PERMISSION_INVALID');
      }

      const normalized = this.normalizer.normalize(dto);
      const catalogHash = this.normalizer.hash(normalized);

      const firstRead = await this.readRecord(jti);
      const replay = this.replay(firstRead, catalogHash);
      if (replay) return replay;

      const lockKey = `permission:${jti}:lock`;
      const lockToken = await this.store.acquireLock(lockKey, LOCK_TTL_MS);
      if (!lockToken) {
        throw new AppError('REQUEST_IN_PROGRESS', { retryAfterSeconds: 2 });
      }

      try {
        const secondRead = await this.readRecord(jti);
        const replayAfterLock = this.replay(secondRead, catalogHash);
        if (replayAfterLock) return replayAfterLock;

        const now = this.clock.now();
        const expiresAt = new Date(now.getTime() + days * DAY_MS).toISOString();
        const slug = generateSlug();
        const base = this.config.value.storage.publicCatalogBaseUrl;
        const publicUrl = `${base.replace(/\/+$/, '')}/${slug}`;
        const wrapper: PublishedCatalog = {
          schemaVersion: 1,
          slug,
          publishedAt: now.toISOString(),
          expiresAt,
          catalog: normalized,
        };
        const body = Buffer.from(JSON.stringify(wrapper), 'utf8');
        const objectKey = `catalogs/${slug}.json`;

        await this.capacity.assertCanStore(body.length);
        await this.storage.put(
          objectKey,
          body,
          'application/json; charset=utf-8',
          { 'expires-at': expiresAt },
        );

        const ttlSeconds = Math.max(
          1,
          Math.floor((Date.parse(grant.expiresAt) - now.getTime()) / 1000),
        );
        let saved: { record: PublishedCatalogRecord; created: boolean };
        try {
          saved = await this.store.savePublishedCatalog(
            jti,
            { slug, publicUrl, expiresAt, catalogHash },
            ttlSeconds,
          );
        } catch (error) {
          await this.storage.delete(objectKey).catch(() => undefined);
          throw error;
        }

        if (!saved.created) {
          await this.storage.delete(objectKey).catch(() => undefined);
          if (saved.record.catalogHash === catalogHash) {
            return this.toResult(saved.record, 200);
          }
          throw new AppError('PERMISSION_ALREADY_USED');
        }

        const result = this.toResult(saved.record, 201);
        log('catalog.publish.success', {
          jti,
          slug,
          expiresAt,
          statusCode: result.statusCode,
          durationMs: this.clock.now().getTime() - started,
        });
        return result;
      } finally {
        await this.store
          .releaseLock(lockKey, lockToken)
          .catch((error: unknown) => {
            this.logger.event(
              'warn',
              'redis.command.failure',
              {
                errorName: error instanceof Error ? error.name : 'UnknownError',
              },
              'REDIS',
            );
          });
      }
    } catch (error) {
      const durationMs = this.clock.now().getTime() - started;
      if (error instanceof AppError) {
        this.logger.event(
          'warn',
          'catalog.publish.failure',
          { jti, errorCode: error.code, durationMs },
          'CATALOGS',
        );
        throw error;
      }
      this.logger.event(
        'warn',
        'catalog.publish.failure',
        { jti, errorCode: 'SERVICE_UNAVAILABLE', durationMs },
        'CATALOGS',
      );
      throw new AppError('SERVICE_UNAVAILABLE', {
        message:
          'No pudimos publicar el catálogo en este momento. Inténtalo de nuevo.',
      });
    }
  }

  async getBySlug(slug: string): Promise<PublishedCatalog> {
    if (!SLUG_PATTERN.test(slug)) {
      throw new AppError('CATALOG_NOT_FOUND');
    }

    let stored: StoredObject | null;
    try {
      stored = await this.storage.get(`catalogs/${slug}.json`);
    } catch {
      this.logger.event(
        'warn',
        'catalog.get.unavailable',
        { slug },
        'CATALOGS',
      );
      throw new AppError('SERVICE_UNAVAILABLE', {
        message:
          'No pudimos leer el catálogo en este momento. Inténtalo de nuevo.',
      });
    }
    if (!stored) {
      this.logger.event('info', 'catalog.get.not_found', { slug }, 'CATALOGS');
      throw new AppError('CATALOG_NOT_FOUND');
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(stored.body.toString('utf8')) as unknown;
    } catch {
      this.logger.event('error', 'catalog.get.invalid', { slug }, 'CATALOGS');
      throw new AppError('CATALOG_NOT_FOUND');
    }
    if (!this.isPublishedCatalog(parsed)) {
      this.logger.event('error', 'catalog.get.invalid', { slug }, 'CATALOGS');
      throw new AppError('CATALOG_NOT_FOUND');
    }
    if (Date.parse(parsed.expiresAt) <= this.clock.now().getTime()) {
      this.logger.event('info', 'catalog.get.expired', { slug }, 'CATALOGS');
      throw new AppError('CATALOG_EXPIRED');
    }

    this.logger.event('info', 'catalog.get.found', { slug }, 'CATALOGS');
    return parsed;
  }

  private isPublishedCatalog(value: unknown): value is PublishedCatalog {
    if (typeof value !== 'object' || value === null) return false;
    const candidate = value as Record<string, unknown>;
    return (
      candidate.schemaVersion === 1 &&
      typeof candidate.slug === 'string' &&
      typeof candidate.publishedAt === 'string' &&
      !Number.isNaN(Date.parse(candidate.publishedAt)) &&
      typeof candidate.expiresAt === 'string' &&
      !Number.isNaN(Date.parse(candidate.expiresAt)) &&
      typeof candidate.catalog === 'object' &&
      candidate.catalog !== null
    );
  }

  private async readRecord(
    jti: string,
  ): Promise<PublishedCatalogRecord | null> {
    try {
      return await this.store.getPublishedCatalog(jti);
    } catch {
      throw new AppError('SERVICE_UNAVAILABLE', {
        message:
          'No pudimos comprobar el permiso en este momento. Inténtalo de nuevo.',
      });
    }
  }

  private replay(
    record: PublishedCatalogRecord | null,
    catalogHash: string,
  ): PublishResult | null {
    if (!record) return null;
    if (record.catalogHash !== catalogHash) {
      throw new AppError('PERMISSION_ALREADY_USED');
    }
    return this.toResult(record, 200);
  }

  private toResult(
    record: PublishedCatalogRecord,
    statusCode: 200 | 201,
  ): PublishResult {
    return {
      statusCode,
      slug: record.slug,
      publicUrl: record.publicUrl,
      expiresAt: record.expiresAt,
    };
  }
}
