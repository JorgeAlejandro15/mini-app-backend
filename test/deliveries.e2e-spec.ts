import request from 'supertest';
import { createTestApp, TestApp } from './test-app';

interface ErrorBody {
  code?: string;
  message?: string;
  statusCode?: number;
  requestId?: string;
}

interface ReceiptBody {
  id: string;
  token: string;
  expiresAt: string;
}

const BINARY = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x00, 0xff, 0x10]);

describe('Deliveries (e2e)', () => {
  let testApp: TestApp;

  beforeEach(async () => {
    testApp = await createTestApp();
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await testApp.app.close();
  });

  const createDelivery = async (body: Buffer = BINARY): Promise<ReceiptBody> =>
    (
      await request(testApp.app.getHttpServer())
        .post('/api/deliveries')
        .set('Content-Type', 'application/octet-stream')
        .send(body)
        .expect(201)
    ).body as ReceiptBody;

  it('crea una entrega y la sirve una sola vez con el token', async () => {
    const receipt = await createDelivery();

    expect(receipt.id).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(receipt.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Date.parse(receipt.expiresAt)).toBeGreaterThan(Date.now());

    const first = await request(testApp.app.getHttpServer())
      .get(`/api/deliveries/${receipt.id}`)
      .set('x-delivery-token', receipt.token)
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(200)
      .expect('Cache-Control', 'no-store')
      .expect('Content-Type', /application\/octet-stream/);

    expect(Buffer.compare(first.body as Buffer, BINARY)).toBe(0);

    const second = await request(testApp.app.getHttpServer())
      .get(`/api/deliveries/${receipt.id}`)
      .set('x-delivery-token', receipt.token)
      .expect(410);

    expect((second.body as ErrorBody).code).toBe('DELIVERY_EXPIRED');
  });

  it('responde 404 con un token incorrecto o un id inválido', async () => {
    const receipt = await createDelivery();

    const wrongToken = await request(testApp.app.getHttpServer())
      .get(`/api/deliveries/${receipt.id}`)
      .set('x-delivery-token', 'x'.repeat(43))
      .expect(404);
    expect((wrongToken.body as ErrorBody).code).toBe('DELIVERY_NOT_FOUND');

    const missingToken = await request(testApp.app.getHttpServer())
      .get(`/api/deliveries/${receipt.id}`)
      .expect(404);
    expect((missingToken.body as ErrorBody).code).toBe('DELIVERY_NOT_FOUND');

    const invalidId = await request(testApp.app.getHttpServer())
      .get('/api/deliveries/corto')
      .set('x-delivery-token', receipt.token)
      .expect(404);
    expect((invalidId.body as ErrorBody).code).toBe('DELIVERY_NOT_FOUND');
  });

  it('rechaza cuerpos no binarios, vacíos o demasiado grandes', async () => {
    const wrongType = await request(testApp.app.getHttpServer())
      .post('/api/deliveries')
      .send({ hola: 'mundo' })
      .expect(415);
    expect((wrongType.body as ErrorBody).code).toBe('UNSUPPORTED_MEDIA_TYPE');

    const empty = await request(testApp.app.getHttpServer())
      .post('/api/deliveries')
      .set('Content-Type', 'application/octet-stream')
      .send(Buffer.alloc(0))
      .expect(400);
    expect((empty.body as ErrorBody).code).toBe('BAD_REQUEST');

    // Fastify rechaza por el Content-Length declarado antes de leer el cuerpo;
    // enviar 5 MiB reales haría que el servidor cierre el socket (ECONNRESET).
    expect(
      testApp.app.getHttpAdapter().getInstance().initialConfig.bodyLimit,
    ).toBe(5 * 1024 * 1024);
    const tooLarge = await request(testApp.app.getHttpServer())
      .post('/api/deliveries')
      .set('Content-Type', 'application/octet-stream')
      .set('content-length', String(5 * 1024 * 1024 + 1))
      .send(Buffer.from([0x00]))
      .expect(413);
    expect((tooLarge.body as ErrorBody).code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('permite x-delivery-token en el preflight CORS', async () => {
    const response = await request(testApp.app.getHttpServer())
      .options('/api/deliveries')
      .set('Origin', 'http://localhost:5173')
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'content-type,x-delivery-token')
      .expect(204);

    expect(
      String(response.headers['access-control-allow-headers']).toLowerCase(),
    ).toContain('x-delivery-token');
  });

  it('falla cerrado si Redis está caído y entrega una sola vez cuando se recupera', async () => {
    const receipt = await createDelivery();
    const spy = jest
      .spyOn(testApp.kv, 'setIfAbsent')
      .mockRejectedValue(
        Object.assign(new Error('connection reset'), { code: 'ECONNRESET' }),
      );

    const failed = await request(testApp.app.getHttpServer())
      .get(`/api/deliveries/${receipt.id}`)
      .set('x-delivery-token', receipt.token)
      .expect(503);
    expect((failed.body as ErrorBody).code).toBe('SERVICE_UNAVAILABLE');
    expect(failed.headers['retry-after']).toBe('300');
    await expect(
      testApp.storage.get(`deliveries/${receipt.id}`),
    ).resolves.not.toBeNull();

    spy.mockRestore();
    const response = await request(testApp.app.getHttpServer())
      .get(`/api/deliveries/${receipt.id}`)
      .set('x-delivery-token', receipt.token)
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(200)
      .expect('Cache-Control', 'no-store');

    expect(Buffer.compare(response.body as Buffer, BINARY)).toBe(0);
    await expect(
      testApp.storage.get(`deliveries/${receipt.id}`),
    ).resolves.toBeNull();

    const second = await request(testApp.app.getHttpServer())
      .get(`/api/deliveries/${receipt.id}`)
      .set('x-delivery-token', receipt.token)
      .expect(410);
    expect((second.body as ErrorBody).code).toBe('DELIVERY_EXPIRED');
  });

  it('un HEAD no consume la entrega de un solo uso', async () => {
    const receipt = await createDelivery();

    await request(testApp.app.getHttpServer())
      .head(`/api/deliveries/${receipt.id}`)
      .set('x-delivery-token', receipt.token)
      .expect(405)
      .expect('Allow', 'GET');

    const first = await request(testApp.app.getHttpServer())
      .get(`/api/deliveries/${receipt.id}`)
      .set('x-delivery-token', receipt.token)
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(200);

    expect(Buffer.compare(first.body as Buffer, BINARY)).toBe(0);

    await request(testApp.app.getHttpServer())
      .get(`/api/deliveries/${receipt.id}`)
      .set('x-delivery-token', receipt.token)
      .expect(410);
  });
});
