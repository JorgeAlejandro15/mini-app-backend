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
import { REDIS_AVAILABILITY } from './redis-availability.port';
import { RedisAvailabilityService } from './redis-availability.service';
import { REDIS_CAPACITY } from './redis-capacity.port';
import { RedisCapacityService } from './redis-capacity.service';
import { UPSTASH_STATS } from './upstash-stats.port';
import { UpstashStatsClient } from './upstash-stats.client';

type RedisClientWithEvents = RedisClient & {
  connect: () => Promise<unknown>;
  on: (event: string, listener: (...args: unknown[]) => void) => void;
};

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
            connectTimeout: 3000,
            commandTimeout: config.value.redis.availability.commandTimeoutMs,
            retryStrategy: (times: number) =>
              Math.min(times * 100, 2000) + Math.floor(Math.random() * 100),
          }) as unknown as RedisClientWithEvents;

          client.on('ready', () => {
            logger.event(
              'info',
              'redis.connection',
              { state: 'ready' },
              'REDIS',
            );
          });
          client.on('close', () => {
            logger.event(
              'warn',
              'redis.connection',
              { state: 'close' },
              'REDIS',
            );
          });
          client.on('reconnecting', (delay: unknown) => {
            logger.event(
              'warn',
              'redis.connection',
              {
                state: 'reconnecting',
                delayMs: typeof delay === 'number' ? delay : undefined,
              },
              'REDIS',
            );
          });
          client.on('error', (error: unknown) => {
            logger.event(
              'error',
              'redis.connection',
              {
                state: 'error',
                errorName: error instanceof Error ? error.name : 'UnknownError',
              },
              'REDIS',
            );
          });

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
    { provide: UPSTASH_STATS, useClass: UpstashStatsClient },
    { provide: REDIS_AVAILABILITY, useClass: RedisAvailabilityService },
    { provide: REDIS_CAPACITY, useClass: RedisCapacityService },
    RedisLifecycle,
  ],
  exports: [KEY_VALUE_STORE, REDIS_AVAILABILITY, REDIS_CAPACITY],
})
export class RedisModule {}
