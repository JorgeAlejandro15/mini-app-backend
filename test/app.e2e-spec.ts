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
    expect(body.checks.redis.status).toBe('not_configured');
    expect(body.checks.catalogStorage.status).toBe('not_configured');
    expect(body.checks.payments.status).toBe('not_configured');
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

  it('GET / responde 404', async () => {
    await request(app.getHttpServer()).get('/').expect(404);
  });

  afterEach(async () => {
    await app.close();
  });
});
