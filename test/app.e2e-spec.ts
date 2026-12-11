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
    expect(body.checks.redis).toEqual({ status: 'ok', driver: 'memory' });
    expect(body.checks.catalogStorage).toMatchObject({
      status: 'ok',
      driver: 'memory',
      capacity: {
        status: 'ok',
        usedBytes: 0,
        limitBytes: 10_000_000_000,
        usableBytes: 9_000_000_000,
      },
    });
    expect(['configured', 'not_configured']).toContain(
      body.checks.payments.status,
    );
    expect(res.headers['cache-control']).toBe('no-store');

    const serialized = JSON.stringify(body);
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

  it('GET /api/health/live no aplica ningún throttler', async () => {
    const responses = await Promise.all(
      Array.from({ length: 8 }, () =>
        request(app.getHttpServer()).get('/api/health/live'),
      ),
    );

    for (const res of responses) {
      expect(res.status).toBe(200);
      expect(res.headers['retry-after']).toBeUndefined();
    }
  });

  it('GET /api/health incluye la capacidad de Redis cuando el gate está activo', async () => {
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

    expect(body.checks.redis).toMatchObject({
      status: 'ok',
      driver: 'memory',
      capacity: {
        status: 'warning',
        usedCommands: 400_000,
        usableCommands: 450_000,
      },
    });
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
