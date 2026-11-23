import {
  Global,
  Inject,
  Injectable,
  Module,
  OnApplicationShutdown,
} from '@nestjs/common';
import { Redis } from 'ioredis';
import { AppConfigService } from '../../common/config/app-config.service';
import { Clock } from '../../common/clock/clock';
import { AppError } from '../../common/errors/app-error';
import { AppLogger } from '../../common/logging/app-logger.service';
import { KEY_VALUE_STORE } from './key-value-store.port';
import type { KeyValueStore } from './key-value-store.port';
import { MemoryKeyValueStore } from './memory-key-value-store';
import { RedisKeyValueStore } from './redis-key-value-store';
import type { RedisClient } from './redis-key-value-store';

@Injectable()
class RedisLifecycle implements OnApplicationShutdown {
  constructor(@Inject(KEY_VALUE_STORE) private readonly store: KeyValueStore) {}

  async onApplicationShutdown(): Promise<void> {
    await this.store.close();
  }
}

@Global()
@Module({
  providers: [
    {
      provide: KEY_VALUE_STORE,
      inject: [AppConfigService, AppLogger, Clock],
      useFactory: (
        config: AppConfigService,
        logger: AppLogger,
        clock: Clock,
      ): KeyValueStore => {
        const settings = config.value.redis;
        if (settings.url) {
          const client = new Redis(settings.url, {
            enableOfflineQueue: false,
            maxRetriesPerRequest: 2,
            lazyConnect: true,
          }) as unknown as RedisClient & { connect: () => Promise<unknown> };
          const store = new RedisKeyValueStore(client, settings.keyPrefix);
          void store.connect().catch((error: unknown) => {
            logger.event('error', 'redis.command.failure', {
              operation: 'connect',
              errorName: error instanceof Error ? error.name : 'UnknownError',
            });
          });
          logger.event('info', 'redis.driver', { driver: 'redis' });
          return store;
        }

        if (config.value.nodeEnv === 'production') {
          throw new AppError('SERVICE_UNAVAILABLE', {
            message: 'REDIS_URL es obligatorio en producción.',
          });
        }

        logger.event('warn', 'redis.driver', { driver: 'memory' });
        return new MemoryKeyValueStore(clock);
      },
    },
    RedisLifecycle,
  ],
  exports: [KEY_VALUE_STORE],
})
export class RedisModule {}
