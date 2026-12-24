import { Test, TestingModule } from '@nestjs/testing';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { AppConfigService } from '../src/common/config/app-config.service';
import type { HealthResponse } from '../src/modules/health/health.service';
import type { ErrorResponse } from '../src/common/errors/error-response.factory';
import { createTestApp } from './test-app';
import {
  REDIS_CAPACITY,
  type RedisCapacityPort,
} from '../src/infrastructure/redis/redis-capacity.port';

describe('Health (e2e)', () => {
  let app: NestFastifyApplication;

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter({ bodyLimit: 5 * 1024 * 1024 }),
    );
    configureApp(app, app.get(AppConfigService));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  it('GET /api/health responde 200', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/health')
      .expect(200);
    const body = res.body as HealthResponse;
    expect(body.status).toBe('ok');
    expect(body.checks.redis).toEqual({ status: 'ok' });
    expect(body.checks.catalogStorage).toEqual({ status: 'ok' });
    expect(['configured', 'not_configured']).toContain(
      body.checks.payments.status,
    );
    expect(res.headers['cache-control']).toBe('no-store');

    const serialized = JSON.stringify(body);
    expect(serialized).not.toMatch(/driver|capacity|limitCommands|quota/);
    for (const forbidden of ['bucket', 'endpoint', 'accessKey', 'secret']) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  it('GET /api/health/live responde 200 sin ejecutar el health pesado', async () => {
    const redisCapacity = app.get<RedisCapacityPort>(REDIS_CAPACITY);
    jest.spyOn(redisCapacity, 'enabled', 'get').mockReturnValue(true);
    const inspect = jest.spyOn(redisCapacity, 'inspect');

    const res = await request(app.getHttpServer())
      .get('/api/health/live')
      .expect(200);
    const body = res.body as { status: string; uptimeSeconds: number };

    expect(body.status).toBe('ok');
    expect(typeof body.uptimeSeconds).toBe('number');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(inspect).not.toHaveBeenCalled();
  });

  it('GET /api/health/live aplica el bucket health y responde 429 al agotarlo', async () => {
    const testApp = await createTestApp({ THROTTLE_HEALTH_LIMIT: '2' });
    try {
      await request(testApp.app.getHttpServer())
        .get('/api/health/live')
        .expect(200);
      await request(testApp.app.getHttpServer())
        .get('/api/health/live')
        .expect(200);
      const blocked = await request(testApp.app.getHttpServer())
        .get('/api/health/live')
        .expect(429);
      expect((blocked.body as ErrorResponse).code).toBe('RATE_LIMITED');
      expect(blocked.headers['retry-after']).toBe('60');
    } finally {
      await testApp.app.close();
    }
  });

  it('/api/health y /api/health/live usan el bucket health sin usar otros buckets', async () => {
    const testApp = await createTestApp({
      THROTTLE_LIMIT: '1',
      THROTTLE_CREATE_LIMIT: '1',
      THROTTLE_VERIFY_LIMIT: '1',
      THROTTLE_PUBLISH_LIMIT: '1',
      THROTTLE_DELIVERY_LIMIT: '1',
      THROTTLE_HEALTH_LIMIT: '2',
    });
    try {
      await request(testApp.app.getHttpServer()).get('/api/health').expect(200);
      await request(testApp.app.getHttpServer()).get('/api/health').expect(200);
      const blockedCheck = await request(testApp.app.getHttpServer())
        .get('/api/health')
        .expect(429);
      expect((blockedCheck.body as ErrorResponse).code).toBe('RATE_LIMITED');

      await request(testApp.app.getHttpServer())
        .get('/api/health/live')
        .expect(200);
      await request(testApp.app.getHttpServer())
        .get('/api/health/live')
        .expect(200);
      const blockedLive = await request(testApp.app.getHttpServer())
        .get('/api/health/live')
        .expect(429);
      expect((blockedLive.body as ErrorResponse).code).toBe('RATE_LIMITED');
    } finally {
      await testApp.app.close();
    }
  });

  it('GET /api/health no expone la capacidad de Redis aunque el gate esté activo', async () => {
    const redisCapacity = app.get<RedisCapacityPort>(REDIS_CAPACITY);
    jest.spyOn(redisCapacity, 'enabled', 'get').mockReturnValue(true);
    jest.spyOn(redisCapacity, 'inspect').mockResolvedValue({
      status: 'warning',
      usedCommands: 400_000,
      limitCommands: 500_000,
      marginCommands: 50_000,
      usableCommands: 450_000,
      remainingCommands: 50_000,
      reserveCommands: 60,
      warningPercent: 85,
      bandwidthBytes: 1_000,
      storageBytes: 2_000,
      checkedAt: '2026-01-01T00:00:00.000Z',
    });

    const res = await request(app.getHttpServer())
      .get('/api/health')
      .expect(200);
    const body = res.body as HealthResponse;

    expect(body.checks.redis).toEqual({ status: 'ok' });
    expect(JSON.stringify(body)).not.toMatch(/driver|capacity|usedCommands/);
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('devuelve un x-request-id UUID v4 distinto por petición', async () => {
    const first = await request(app.getHttpServer())
      .get('/api/health')
      .expect(200);
    const second = await request(app.getHttpServer())
      .get('/api/health')
      .expect(200);
    const uuidV4 =
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

    expect(first.headers['x-request-id']).toMatch(uuidV4);
    expect(second.headers['x-request-id']).toMatch(uuidV4);
    expect(first.headers['x-request-id']).not.toBe(
      second.headers['x-request-id'],
    );
  });

  it('GET /api/products expone los precios del servidor', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/products')
      .expect(200);
    const body = res.body as {
      products: Array<{ id: string; priceCents: number; price: string }>;
    };

    expect(res.headers['cache-control']).toBe('public, max-age=60');
    expect(body.products).toHaveLength(6);
    expect(
      body.products.find((product) => product.id === 'calculator'),
    ).toMatchObject({
      priceCents: 19,
      price: '0.19',
    });
  });

  it('GET / responde 404', async () => {
    await request(app.getHttpServer()).get('/').expect(404);
  });

  it('ruta desconocida responde el error seguro con x-request-id', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/no-existe')
      .expect(404);
    const body = res.body as ErrorResponse;

    expect(body.code).toBe('ROUTE_NOT_FOUND');
    expect(body.requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(res.headers['x-request-id']).toBe(body.requestId);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(JSON.stringify(body)).not.toContain('Cannot GET');
  });

  it('método no permitido responde 404 ROUTE_NOT_FOUND', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/health')
      .expect(404);
    expect((res.body as ErrorResponse).code).toBe('ROUTE_NOT_FOUND');
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await app.close();
  });
});
