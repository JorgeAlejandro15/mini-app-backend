import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppError } from '../src/common/errors/app-error';
import { AppConfigService } from '../src/common/config/app-config.service';
import type { PaymentOrder } from '../src/modules/payments/payment-order';
import { createTestApp, TestApp } from './test-app';

interface ErrorBody {
  code?: string;
  message?: string;
  statusCode?: number;
  requestId?: string;
  retryAfterSeconds?: number;
}

interface CreateBody {
  orderId: string;
  transactionUuid: string;
  amount: string;
}

interface PublishBody {
  slug: string;
  publicUrl: string;
  expiresAt: string;
}

interface CatalogBody {
  schemaVersion: number;
  slug: string;
  publishedAt: string;
  expiresAt: string;
  catalog: {
    businessName: string;
    products: Array<{ price: string; image?: string }>;
  };
}

const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const CONTACT = '+5355555555';
const IMAGE = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
const APP_SECRET = 'test-app-secret';

const validCatalog = {
  businessName: 'Panadería La Espiga',
  description: 'Pan fresco todos los días',
  currency: 'USD',
  contactWhatsapp: CONTACT,
  categories: ['Panes'],
  products: [{ name: 'Pan de masa madre', price: '3.50', category: 'Panes' }],
};

const reorderedCatalog = {
  products: [{ category: 'Panes', price: '3.5', name: 'Pan de masa madre' }],
  categories: ['Panes'],
  contactWhatsapp: CONTACT,
  currency: 'USD',
  description: 'Pan fresco todos los días',
  businessName: 'Panadería La Espiga',
};

describe('Catalogs (e2e)', () => {
  let testApp: TestApp;
  let capacity: TestApp['capacity'];
  let storage: TestApp['storage'];
  let permissionService: TestApp['permissionService'];
  const logLines: string[] = [];
  const sentinels = new Set<string>([
    CONTACT,
    APP_SECRET,
    'PaidBy',
    'transaction_uuid',
    'data:image',
  ]);

  beforeEach(async () => {
    testApp = await createTestApp();
    capacity = testApp.capacity;
    storage = testApp.storage;
    permissionService = testApp.permissionService;
  });

  afterEach(async () => {
    logLines.push(...testApp.logs.lines);
    jest.restoreAllMocks();
    await testApp.app.close();
  });

  afterAll(() => {
    const joined = logLines.join('\n');
    for (const sentinel of sentinels) {
      expect(joined).not.toContain(sentinel);
    }
  });

  const expectRequestId = (response: {
    headers: Record<string, string>;
  }): void => {
    expect(response.headers['x-request-id']).toMatch(UUID_V4);
  };

  const buyCatalog = async (
    productId = 'catalog-30d',
  ): Promise<{ token: string; orderId: string }> => {
    const created = (
      await request(testApp.app.getHttpServer())
        .post('/api/payments/create')
        .send({ productId })
        .expect(201)
    ).body as CreateBody;
    sentinels.add(created.transactionUuid);
    testApp.qvapay.setNextTransaction({
      uuid: created.transactionUuid,
      remoteId: created.orderId,
      amount: created.amount,
      status: 'paid',
    });
    const verified = (
      await request(testApp.app.getHttpServer())
        .post('/api/payments/verify')
        .send({
          orderId: created.orderId,
          transactionUuid: created.transactionUuid,
        })
        .expect(201)
    ).body as { permission: string };
    sentinels.add(verified.permission);
    return {
      token: verified.permission,
      orderId: created.orderId,
    };
  };

  it('publish → 201, GET → 200 con contrato schemaVersion 1', async () => {
    const { token } = await buyCatalog();
    const publishResponse = await request(testApp.app.getHttpServer())
      .post('/api/catalogs/publish')
      .set('authorization', `Bearer ${token}`)
      .send(validCatalog)
      .expect(201);
    const published = publishResponse.body as PublishBody;

    expectRequestId(publishResponse);
    expect(publishResponse.headers['cache-control']).toBe('no-store');
    expect(published.slug).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(published.publicUrl).toBe(
      `http://localhost:5173/catalogo/${published.slug}`,
    );

    const response = await request(testApp.app.getHttpServer())
      .get(`/api/catalogs/${published.slug}`)
      .expect(200);

    expectRequestId(response);
    expect(response.headers['cache-control']).toBe('public, max-age=300');
    const body = response.body as CatalogBody;
    expect(body.schemaVersion).toBe(1);
    expect(body.slug).toBe(published.slug);
    expect(body.publishedAt).toEqual(expect.any(String));
    expect(body.expiresAt).toBe(published.expiresAt);
    expect(body.catalog.businessName).toBe('Panadería La Espiga');
    expect(body.catalog.products[0].price).toBe('3.50');
    expect(JSON.stringify(body)).not.toContain('undefined');
  });

  it('reintento con el mismo catálogo → 200; otro catálogo → 409', async () => {
    const { token } = await buyCatalog();
    const publish = (body: unknown) =>
      request(testApp.app.getHttpServer())
        .post('/api/catalogs/publish')
        .set('authorization', `Bearer ${token}`)
        .send(body);

    const firstResponse = await publish(validCatalog).expect(201);
    expectRequestId(firstResponse);
    const first = firstResponse.body as PublishBody;
    const retryResponse = await publish(validCatalog).expect(200);
    expectRequestId(retryResponse);
    const retry = retryResponse.body as PublishBody;
    expect(retry.slug).toBe(first.slug);

    const other = await publish({
      ...validCatalog,
      businessName: 'Otro negocio',
    }).expect(409);
    expectRequestId(other);
    expect((other.body as ErrorBody).code).toBe('PERMISSION_ALREADY_USED');
  });

  it('rechaza con 400 una categoría de producto que no existe en categories', async () => {
    const { token } = await buyCatalog();
    const jti = permissionService.verify(token).jti;
    const put = jest.spyOn(storage, 'put');

    const res = await request(testApp.app.getHttpServer())
      .post('/api/catalogs/publish')
      .set('authorization', `Bearer ${token}`)
      .send({
        businessName: 'Taller',
        currency: 'USD',
        categories: ['Ropa'],
        products: [{ name: 'Camisa', price: '10.00', category: 'Calzado' }],
      })
      .expect(400);

    expect((res.body as ErrorBody).code).toBe('VALIDATION_ERROR');
    expect((res.body as { details?: unknown[] }).details).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: 'products.0.category' }),
      ]),
    );
    expect(put).not.toHaveBeenCalled();
    expect(await testApp.store.getPublishedCatalog(jti)).toBeNull();
  });

  it('rechaza con 400 un catálogo de más de 20 productos', async () => {
    const { token } = await buyCatalog();
    const put = jest.spyOn(storage, 'put');

    const res = await request(testApp.app.getHttpServer())
      .post('/api/catalogs/publish')
      .set('authorization', `Bearer ${token}`)
      .send({
        businessName: 'Taller',
        currency: 'USD',
        categories: ['Ropa'],
        products: Array.from({ length: 21 }, (_, index) => ({
          name: `Camisa ${index}`,
          price: '10.00',
          category: 'Ropa',
        })),
      })
      .expect(400);

    expect((res.body as ErrorBody).code).toBe('VALIDATION_ERROR');
    expect(put).not.toHaveBeenCalled();
  });

  it('responde 400 VALIDATION_ERROR ante un cuerpo con products malformado', async () => {
    const { token } = await buyCatalog();
    const put = jest.spyOn(storage, 'put');

    for (const products of [undefined, 'x', [null]]) {
      const res = await request(testApp.app.getHttpServer())
        .post('/api/catalogs/publish')
        .set('authorization', `Bearer ${token}`)
        .send({
          businessName: 'Taller',
          currency: 'USD',
          categories: ['Ropa'],
          products,
        })
        .expect(400);
      expect((res.body as ErrorBody).code).toBe('VALIDATION_ERROR');
    }
    expect(put).not.toHaveBeenCalled();
  });

  it('no consume el permiso si la capacidad se llena antes de publicar', async () => {
    const { token } = await buyCatalog();
    const spy = jest
      .spyOn(capacity, 'assertCanStore')
      .mockRejectedValueOnce(
        new AppError('STORAGE_CAPACITY_EXCEEDED', { retryAfterSeconds: 3600 }),
      );

    const blocked = await request(testApp.app.getHttpServer())
      .post('/api/catalogs/publish')
      .set('authorization', `Bearer ${token}`)
      .send(validCatalog)
      .expect(503);

    expectRequestId(blocked);
    const blockedBody = blocked.body as ErrorBody;
    expect(blockedBody).toMatchObject({
      code: 'STORAGE_CAPACITY_EXCEEDED',
      statusCode: 503,
      retryAfterSeconds: 3600,
    });
    expect(blockedBody.message).toMatch(/ningún cobro/);
    expect(blocked.headers['retry-after']).toBe('3600');
    const serialized = JSON.stringify(blocked.body);
    for (const forbidden of ['bucket', 'endpoint', 'accessKey', 'secret']) {
      expect(serialized).not.toContain(forbidden);
    }
    spy.mockRestore();

    await request(testApp.app.getHttpServer())
      .post('/api/catalogs/publish')
      .set('authorization', `Bearer ${token}`)
      .send(validCatalog)
      .expect(201);
  });

  it('sin token → 401; token expirado → 410', async () => {
    const missing = await request(testApp.app.getHttpServer())
      .post('/api/catalogs/publish')
      .send(validCatalog)
      .expect(401);
    expectRequestId(missing);
    expect((missing.body as ErrorBody).code).toBe('PERMISSION_REQUIRED');

    const paidAt = new Date(Date.now() - 8 * 86_400_000);
    const order: PaymentOrder = {
      orderId: randomUUID(),
      productId: 'catalog-30d',
      amountCents: 99,
      currency: 'USD',
      grants: [
        {
          type: 'catalog:publish',
          days: 30,
          ttlMinutes: 10080,
          publishBeforeDays: 7,
        },
      ],
      status: 'paid',
      createdAt: paidAt.toISOString(),
      invoiceExpiresAt: paidAt.toISOString(),
      paidAt: paidAt.toISOString(),
    };
    const expired = permissionService.issue(order, paidAt).token;

    const gone = await request(testApp.app.getHttpServer())
      .post('/api/catalogs/publish')
      .set('authorization', `Bearer ${expired}`)
      .send(validCatalog)
      .expect(410);
    expectRequestId(gone);
    expect((gone.body as ErrorBody).code).toBe('PERMISSION_EXPIRED');
  });

  it('slug inexistente o inválido → 404', async () => {
    const missing = await request(testApp.app.getHttpServer())
      .get('/api/catalogs/AAAAAAAAAAAAAAAAAAAAAA')
      .expect(404);
    expectRequestId(missing);
    expect(missing.headers['cache-control']).toBe('no-store');
    expect((missing.body as ErrorBody).code).toBe('CATALOG_NOT_FOUND');

    const invalidPath = await request(testApp.app.getHttpServer())
      .get('/api/catalogs/../../etc/passwd')
      .expect(404);
    expectRequestId(invalidPath);
  });

  it('catálogo caducado → 410', async () => {
    const slug = 'B'.repeat(22);
    await storage.put(
      `catalogs/${slug}.json`,
      Buffer.from(
        JSON.stringify({
          schemaVersion: 1,
          slug,
          publishedAt: '2026-01-01T00:00:00.000Z',
          expiresAt: '2026-01-02T00:00:00.000Z',
          catalog: {
            businessName: 'Viejo',
            currency: 'USD',
            products: [{ name: 'P', price: '1.00' }],
          },
        }),
      ),
      'application/json; charset=utf-8',
    );

    const expired = await request(testApp.app.getHttpServer())
      .get(`/api/catalogs/${slug}`)
      .expect(410);
    expectRequestId(expired);
    expect(expired.headers['cache-control']).toBe('no-store');
    expect((expired.body as ErrorBody).code).toBe('CATALOG_EXPIRED');
  });

  it('21 productos → 400 y cuerpo > 5 MiB → 413', async () => {
    const { token } = await buyCatalog();
    const publish = (body: unknown) =>
      request(testApp.app.getHttpServer())
        .post('/api/catalogs/publish')
        .set('authorization', `Bearer ${token}`)
        .send(body);

    const tooMany = await publish({
      ...validCatalog,
      products: Array.from({ length: 21 }, () => validCatalog.products[0]),
    }).expect(400);
    expectRequestId(tooMany);
    expect((tooMany.body as ErrorBody).code).toBe('VALIDATION_ERROR');

    // Fastify rejects from the declared Content-Length before reading the
    // body. Sending only a small payload with an oversized Content-Length
    // exercises the same 413 path without resetting the upload socket.
    expect(
      testApp.app.getHttpAdapter().getInstance().initialConfig.bodyLimit,
    ).toBe(5 * 1024 * 1024);
    const tooLarge = await request(testApp.app.getHttpServer())
      .post('/api/catalogs/publish')
      .set('authorization', `Bearer ${token}`)
      .set('content-type', 'application/json')
      .set('content-length', String(5 * 1024 * 1024 + 1))
      .send('{}')
      .expect(413);
    expectRequestId(tooLarge);
    expect(tooLarge.headers['cache-control']).toBe('no-store');
    expect((tooLarge.body as ErrorBody).code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('rechaza imágenes SVG y publica una imagen JPEG válida', async () => {
    const { token } = await buyCatalog();
    const publish = (body: unknown) =>
      request(testApp.app.getHttpServer())
        .post('/api/catalogs/publish')
        .set('authorization', `Bearer ${token}`)
        .send(body);

    const invalid = await publish({
      ...validCatalog,
      products: [
        {
          ...validCatalog.products[0],
          image: 'data:image/svg+xml;base64,AAAA',
        },
      ],
    }).expect(400);
    expectRequestId(invalid);
    expect((invalid.body as ErrorBody).code).toBe('VALIDATION_ERROR');

    sentinels.add(IMAGE);
    const published = (
      await publish({
        ...validCatalog,
        products: [{ ...validCatalog.products[0], image: IMAGE }],
      }).expect(201)
    ).body as PublishBody;

    const res = await request(testApp.app.getHttpServer())
      .get(`/api/catalogs/${published.slug}`)
      .expect(200);
    expectRequestId(res);
    expect((res.body as CatalogBody).catalog.products[0].image).toBe(IMAGE);
  });

  it('el mismo catálogo con claves en otro orden conserva el slug', async () => {
    const { token } = await buyCatalog();
    const publish = (body: unknown) =>
      request(testApp.app.getHttpServer())
        .post('/api/catalogs/publish')
        .set('authorization', `Bearer ${token}`)
        .send(body);

    const first = (await publish(validCatalog).expect(201)).body as PublishBody;
    const reorderedResponse = await publish(reorderedCatalog).expect(200);
    expectRequestId(reorderedResponse);
    expect((reorderedResponse.body as PublishBody).slug).toBe(first.slug);
  });

  it('fallos de storage devuelven 503 sin el mensaje del driver', async () => {
    const { token } = await buyCatalog();
    const publish = () =>
      request(testApp.app.getHttpServer())
        .post('/api/catalogs/publish')
        .set('authorization', `Bearer ${token}`)
        .send(validCatalog);

    const putSpy = jest
      .spyOn(storage, 'put')
      .mockRejectedValueOnce(new Error('R2 down'));
    const putFailure = await publish().expect(503);
    expectRequestId(putFailure);
    expect((putFailure.body as ErrorBody).code).toBe('SERVICE_UNAVAILABLE');
    expect(JSON.stringify(putFailure.body)).not.toContain('R2 down');
    putSpy.mockRestore();

    const published = (await publish().expect(201)).body as PublishBody;

    const getSpy = jest
      .spyOn(storage, 'get')
      .mockRejectedValueOnce(new Error('S3 timeout'));
    const getFailure = await request(testApp.app.getHttpServer())
      .get(`/api/catalogs/${published.slug}`)
      .expect(503);
    expectRequestId(getFailure);
    expect((getFailure.body as ErrorBody).code).toBe('SERVICE_UNAVAILABLE');
    expect(JSON.stringify(getFailure.body)).not.toContain('S3 timeout');
    getSpy.mockRestore();
  });

  it('los logs y errores no filtran sentinelas', async () => {
    testApp.app.get(AppConfigService).value.logLevel = 'debug';
    const { token } = await buyCatalog();
    const published = (
      await request(testApp.app.getHttpServer())
        .post('/api/catalogs/publish')
        .set('authorization', `Bearer ${token}`)
        .send(validCatalog)
        .expect(201)
    ).body as PublishBody;
    await request(testApp.app.getHttpServer())
      .get(`/api/catalogs/${published.slug}`)
      .expect(200);
    const missing = await request(testApp.app.getHttpServer())
      .get('/api/catalogs/AAAAAAAAAAAAAAAAAAAAAA')
      .expect(404);

    const serializedError = JSON.stringify(missing.body);
    expect(serializedError).not.toContain(APP_SECRET);
    expect(serializedError).not.toContain(CONTACT);
    expect(serializedError).not.toContain('data:image');
    expect(serializedError).not.toContain('PaidBy');
  });
});
