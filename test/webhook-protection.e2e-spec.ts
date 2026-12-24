import { createHmac } from 'node:crypto';
import request from 'supertest';
import { createTestApp, TestApp } from './test-app';

const sign = (raw: string) => {
  const signature = `sha256=${createHmac('sha256', 'test-app-secret')
    .update(raw)
    .digest('hex')}`;
  return {
    'content-type': 'application/json',
    'x-qvapay-signature': signature,
    'x-qvapay-timestamp': String(Math.floor(Date.now() / 1000)),
  };
};

const pendingBody = (updatedAt: string) =>
  JSON.stringify({
    transaction_uuid: '11111111-1111-4111-8111-111111111111',
    remote_id: '22222222-2222-4222-8222-222222222222',
    status: 'pending',
    amount: '0.99',
    updated_at: updatedAt,
  });

describe('Webhook protection (e2e)', () => {
  let testApp: TestApp;

  afterEach(async () => {
    jest.restoreAllMocks();
    if (testApp) await testApp.app.close();
  });

  it('rechaza 413 por content-length antes de parsear el cuerpo', async () => {
    testApp = await createTestApp();
    const raw = ' '.repeat(16_385);

    const res = await request(testApp.app.getHttpServer())
      .post('/api/payments/webhook')
      .set(sign(raw))
      .send(raw)
      .expect(413);

    expect((res.body as { code?: string }).code).toBe('PAYLOAD_TOO_LARGE');
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('rechaza 415 si el content-type no es JSON y 401 si faltan cabeceras de firma', async () => {
    testApp = await createTestApp();
    const raw = pendingBody('2026-01-01T00:00:00Z');

    const wrongType = await request(testApp.app.getHttpServer())
      .post('/api/payments/webhook')
      .set(sign(raw))
      .set('content-type', 'text/plain')
      .send(raw)
      .expect(415);
    expect((wrongType.body as { code?: string }).code).toBe(
      'UNSUPPORTED_MEDIA_TYPE',
    );

    const missingSignature = await request(testApp.app.getHttpServer())
      .post('/api/payments/webhook')
      .set('content-type', 'application/json')
      .send(raw)
      .expect(401);
    expect((missingSignature.body as { code?: string }).code).toBe(
      'INVALID_WEBHOOK_SIGNATURE',
    );
    expect(
      await testApp.kv.get(
        'payment:order:22222222-2222-4222-8222-222222222222',
      ),
    ).toBeNull();
  });

  it('aplica el rate limit dedicado y devuelve 429 con Retry-After', async () => {
    testApp = await createTestApp({ WEBHOOK_RATE_LIMIT_PER_IP: '2' });
    const raw = pendingBody('2026-01-01T00:00:00Z');

    await request(testApp.app.getHttpServer())
      .post('/api/payments/webhook')
      .set('content-type', 'application/json')
      .send(raw)
      .expect(401);
    await request(testApp.app.getHttpServer())
      .post('/api/payments/webhook')
      .set('content-type', 'application/json')
      .send(raw)
      .expect(401);

    const res = await request(testApp.app.getHttpServer())
      .post('/api/payments/webhook')
      .set('content-type', 'application/json')
      .send(raw)
      .expect(429);
    expect((res.body as { code?: string }).code).toBe('RATE_LIMITED');
    expect(Number(res.headers['retry-after'])).toBeGreaterThanOrEqual(1);
  });

  it('devuelve 503 con Retry-After si el semáforo de concurrencia está lleno', async () => {
    testApp = await createTestApp();
    jest.spyOn(testApp.abuse, 'tryAcquireSlot').mockReturnValueOnce(false);
    const raw = pendingBody('2026-01-01T00:00:00Z');

    const res = await request(testApp.app.getHttpServer())
      .post('/api/payments/webhook')
      .set(sign(raw))
      .send(raw)
      .expect(503);

    expect(res.headers['retry-after']).toBe('5');
    expect((res.body as { code?: string }).code).toBe('SERVICE_UNAVAILABLE');
  });

  it('no aplica los buckets globales al webhook aunque estén en 1', async () => {
    testApp = await createTestApp({
      THROTTLE_LIMIT: '1',
      THROTTLE_CREATE_LIMIT: '1',
      THROTTLE_VERIFY_LIMIT: '1',
      THROTTLE_PUBLISH_LIMIT: '1',
      THROTTLE_DELIVERY_LIMIT: '1',
      THROTTLE_HEALTH_LIMIT: '1',
      WEBHOOK_RATE_LIMIT_PER_IP: '20',
      WEBHOOK_RATE_LIMIT_GLOBAL: '20',
    });

    const first = pendingBody('2026-01-01T00:00:00Z');
    const second = pendingBody('2026-01-01T00:00:01Z');
    await request(testApp.app.getHttpServer())
      .post('/api/payments/webhook')
      .set(sign(first))
      .send(first)
      .expect(200);
    await request(testApp.app.getHttpServer())
      .post('/api/payments/webhook')
      .set(sign(second))
      .send(second)
      .expect(200);
  });
});
