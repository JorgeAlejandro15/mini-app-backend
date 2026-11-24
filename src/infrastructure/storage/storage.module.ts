import {
  Global,
  Inject,
  Injectable,
  Module,
  OnApplicationShutdown,
} from '@nestjs/common';
import { S3Client } from '@aws-sdk/client-s3';
import { AppConfigService } from '../../common/config/app-config.service';
import { AppError } from '../../common/errors/app-error';
import { AppLogger } from '../../common/logging/app-logger.service';
import type { ObjectStorage } from './object-storage.port';
import { OBJECT_STORAGE } from './object-storage.port';
import { MemoryObjectStorage } from './memory-object-storage';
import { R2ObjectStorage } from './r2-object-storage';
import { StorageCapacityService } from './storage-capacity.service';
import { STORAGE_CAPACITY } from './storage-capacity.port';

@Injectable()
class StorageLifecycle implements OnApplicationShutdown {
  constructor(
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
  ) {}

  onApplicationShutdown(): Promise<void> {
    return this.storage.close();
  }
}

@Global()
@Module({
  providers: [
    {
      provide: OBJECT_STORAGE,
      inject: [AppConfigService, AppLogger],
      useFactory: (
        config: AppConfigService,
        logger: AppLogger,
      ): ObjectStorage => {
        const settings = config.value.storage;
        const driver = settings.driver;

        const fromR2 = (): ObjectStorage => {
          const { accountId, accessKeyId, secretAccessKey, bucket, endpoint } =
            settings;
          if (!accountId || !accessKeyId || !secretAccessKey || !bucket) {
            throw new AppError('SERVICE_UNAVAILABLE', {
              message:
                'El driver r2 requiere R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY y R2_BUCKET.',
            });
          }
          const client = new S3Client({
            region: 'auto',
            endpoint,
            forcePathStyle: true,
            credentials: { accessKeyId, secretAccessKey },
          });
          return new R2ObjectStorage(client, bucket);
        };

        if (driver === 'r2') {
          logger.event('info', 'storage.driver', { driver: 'r2' });
          return fromR2();
        }

        if (driver === 'memory') {
          if (config.value.nodeEnv === 'production') {
            throw new AppError('SERVICE_UNAVAILABLE', {
              message:
                'CATALOG_STORAGE_DRIVER no puede ser memory en producción.',
            });
          }
          logger.event('warn', 'storage.driver', { driver: 'memory' });
          return new MemoryObjectStorage();
        }

        if (
          settings.accountId &&
          settings.accessKeyId &&
          settings.secretAccessKey &&
          settings.bucket
        ) {
          logger.event('info', 'storage.driver', { driver: 'r2' });
          return fromR2();
        }

        if (config.value.nodeEnv === 'production') {
          throw new AppError('SERVICE_UNAVAILABLE', {
            message:
              'El driver de almacenamiento no puede ser memory en producción.',
          });
        }
        logger.event('warn', 'storage.driver', { driver: 'memory' });
        return new MemoryObjectStorage();
      },
    },
    StorageCapacityService,
    { provide: STORAGE_CAPACITY, useExisting: StorageCapacityService },
    StorageLifecycle,
  ],
  exports: [OBJECT_STORAGE, STORAGE_CAPACITY],
})
export class StorageModule {}
