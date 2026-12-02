import { Test, TestingModule } from '@nestjs/testing';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { SystemClock } from '../src/common/clock/system-clock';
import { AppConfigService } from '../src/common/config/app-config.service';
import { KEY_VALUE_STORE } from '../src/infrastructure/redis/key-value-store.port';
import { MemoryKeyValueStore } from '../src/infrastructure/redis/memory-key-value-store';
import { QVAPAY_CLIENT } from '../src/infrastructure/qvapay/qvapay-client.port';
import { LOG_WRITER, LogWriter } from '../src/common/logging/log-writer';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { PaymentStore } from '../src/modules/payments/payment.store';
import { PermissionService } from '../src/modules/payments/permission.service';
import { OBJECT_STORAGE } from '../src/infrastructure/storage/object-storage.port';
import { MemoryObjectStorage } from '../src/infrastructure/storage/memory-object-storage';
import {
  STORAGE_CAPACITY,
  type StorageCapacityPort,
} from '../src/infrastructure/storage/storage-capacity.port';
import {
  REDIS_CAPACITY,
  type RedisCapacityPort,
} from '../src/infrastructure/redis/redis-capacity.port';
import { FakeQvaPayClient } from './fakes/fake-qvapay-client';

export interface TestApp {
  app: NestFastifyApplication;
  kv: MemoryKeyValueStore;
  store: PaymentStore;
  qvapay: FakeQvaPayClient;
  storage: MemoryObjectStorage;
  permissionService: PermissionService;
  capacity: StorageCapacityPort;
  redisCapacity: RedisCapacityPort;
  logs: { lines: string[] };
}

export async function createTestApp(): Promise<TestApp> {
  const kv = new MemoryKeyValueStore(new SystemClock());
  const qvapay = new FakeQvaPayClient();
  const logs = { lines: [] as string[] };
  const writer: LogWriter = { write: (line) => logs.lines.push(line) };

  const moduleFixture: TestingModule = await Test.createTestingModule({
    imports: [AppModule],
  })
    .overrideProvider(KEY_VALUE_STORE)
    .useValue(kv)
    .overrideProvider(QVAPAY_CLIENT)
    .useValue(qvapay)
    .overrideProvider(LOG_WRITER)
    .useValue(writer)
    .compile();

  const app = moduleFixture.createNestApplication<NestFastifyApplication>(
    new FastifyAdapter({ bodyLimit: 5 * 1024 * 1024 }),
    { rawBody: true },
  );
  configureApp(app, app.get(AppConfigService));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();

  return {
    app,
    kv,
    store: app.get(PaymentStore),
    qvapay,
    storage: app.get<MemoryObjectStorage>(OBJECT_STORAGE),
    permissionService: app.get(PermissionService),
    capacity: app.get<StorageCapacityPort>(STORAGE_CAPACITY),
    redisCapacity: app.get<RedisCapacityPort>(REDIS_CAPACITY),
    logs,
  };
}
