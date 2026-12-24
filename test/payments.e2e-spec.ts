import { createHmac } from 'node:crypto';
import request from 'supertest';
import { AppError } from '../src/common/errors/app-error';
import { PermissionService } from '../src/modules/payments/permission.service';
import { createTestApp, TestApp } from './test-app';

interface CreateBody {
  orderId: string;
  transactionUuid: string;
  amount: string;
  amountCents: number;
  currency: string;
  expiresAt: string;
  payUrl: string;
}

interface ApiBody {
  code?: string;
  status?: string;
  message?: string;
  statusCode?: number;
  permission?: string;
  productId?: string;
  grants?: Array<{ type: string }>;
  remaining?: number;
  grantType?: string;
  duplicate?: boolean;
  ignored?: boolean;
  requestId?: string;
}

describe('Payments (e2e)', () => {
  let testApp: TestApp;
  let capacity: TestApp['capacity'];

  beforeEach(async () => {
    testApp = await createTestApp();
    capacity = testApp.capacity;
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await testApp.app.close();
  });

  const create = (productId = 'catalog-30d', idempotencyKey?: string) => {
    let req = request(testApp.app.getHttpServer())
      .post('/api/payments/create')
      .send({ productId });
    if (idempotencyKey) req = req.set('Idempotency-Key', idempotencyKey);
    return req;
  };

  const webhook = (body: Record<string, string>) => {
    const raw = JSON.stringify(body);
    const signature = `sha256=${createHmac('sha256', 'test-app-secret').update(raw).digest('hex')}`;
    return request(testApp.app.getHttpServer())
      .post('/api/payments/webhook')
      .set('content-type', 'application/json')
      .set('x-qvapay-signature', signature)
      .set('x-qvapay-timestamp', String(Math.floor(Date.now() / 1000)))
      .send(raw);
  };

  const createOrder = async () =>
    (await create().expect(201)).body as CreateBody;

  const paidPermission = async (productId = 'quote') => {
    const created = (await create(productId).expect(201)).body as CreateBody;
    testApp.qvapay.setNextTransaction({
      uuid: created.transactionUuid,
      remoteId: created.orderId,
      amount: created.amount,
      status: 'paid',
    });
    const verified = await request(testApp.app.getHttpServer())
      .post('/api/payments/verify')
      .send({
        orderId: created.orderId,
        transactionUuid: created.transactionUuid,
      })
      .expect(201);
    return (verified.body as ApiBody).permission as string;
  };

  const consume = (
    permission: string,
    requestId: string,
    grantType = 'quotes',
  ) =>
    request(testApp.app.getHttpServer())
      .post('/api/payments/consume')
      .send({ permission, grantType, requestId });

  it('create → verify paid → permission', async () => {
    const created = await createOrder();
    testApp.qvapay.setNextTransaction({
      uuid: created.transactionUuid,
      remoteId: created.orderId,
      amount: created.amount,
      status: 'paid',
    });

    const verified = await request(testApp.app.getHttpServer())
      .post('/api/payments/verify')
      .send({
        orderId: created.orderId,
        transactionUuid: created.transactionUuid,
      })
      .expect(201);
    const body = verified.body as ApiBody;

    expect(body.permission).toMatch(/^eyJ/);
    expect(body.status).toBe('paid');
  });

  it('validates a permission and returns only server-verified grants', async () => {
    const created = (await create('quote').expect(201)).body as CreateBody;
    testApp.qvapay.setNextTransaction({
      uuid: created.transactionUuid,
      remoteId: created.orderId,
      amount: created.amount,
      status: 'paid',
    });
    const verified = await request(testApp.app.getHttpServer())
      .post('/api/payments/verify')
      .send({
        orderId: created.orderId,
        transactionUuid: created.transactionUuid,
      })
      .expect(201);
    const token = (verified.body as ApiBody).permission;

    const response = await request(testApp.app.getHttpServer())
      .post('/api/payments/permission')
      .send({ permission: token })
      .expect(200);
    const body = response.body as ApiBody;

    expect(body.orderId).toBe(created.orderId);
    expect(body.productId).toBe('quote');
    expect(body.grants?.[0].type).toBe('quotes');
    expect(JSON.stringify(body)).not.toContain('app-secret');
  });

  it('rejects an injected permission token', async () => {
    const res = await request(testApp.app.getHttpServer())
      .post('/api/payments/permission')
      .send({ permission: 'token-inventado' })
      .expect(401);
    expect((res.body as ApiBody).code).toBe('PERMISSION_INVALID');
  });

  it('consumes quote downloads once and rejects a second purchase run', async () => {
    const permission = await paidPermission('quote');
    const firstId = '11111111-1111-4111-8111-111111111111';
    const secondId = '22222222-2222-4222-8222-222222222222';

    const first = await consume(permission, firstId).expect(200);
    expect(first.body).toMatchObject({ consumed: true, remaining: 0 });

    const duplicate = await consume(permission, firstId).expect(200);
    expect((duplicate.body as ApiBody).remaining).toBe(0);

    const exhausted = await consume(permission, secondId).expect(409);
    expect((exhausted.body as ApiBody).code).toBe('GRANT_EXHAUSTED');
  });

  it('rejects an injected permission and a grant of another type', async () => {
    const injected = await consume(
      'token-inventado',
      '33333333-3333-4333-8333-333333333333',
    ).expect(401);
    expect((injected.body as ApiBody).code).toBe('PERMISSION_INVALID');

    const permission = await paidPermission('calculator');
    const wrong = await consume(
      permission,
      '44444444-4444-4444-8444-444444444444',
    ).expect(401);
    expect(wrong.body).toMatchObject({
      code: 'PERMISSION_REQUIRED',
    });
  });

  it('does not consume an expired quote grant', async () => {
    jest.spyOn(PermissionService.prototype, 'verify').mockReturnValue({
      sub: 'order-1',
      jti: 'order-1',
      productId: 'quote',
      grants: [
        { type: 'quotes', expiresAt: '2020-01-01T00:00:00.000Z', quantity: 1 },
      ],
      iat: 0,
      exp: 0,
      iss: 'qvatools',
      aud: 'qvatools-permission',
    });

    const res = await consume(
      'token-caducado',
      '55555555-5555-4555-8555-555555555555',
    ).expect(410);
    expect((res.body as ApiBody).code).toBe('PERMISSION_EXPIRED');
  });

  it('ignores an amount sent by the client', async () => {
    await request(testApp.app.getHttpServer())
      .post('/api/payments/create')
      .send({ productId: 'calculator', amount: 1 })
      .expect(201);
    expect(testApp.qvapay.calls[0].amount).toBe('0.19');
  });

  it('unknown product responds 404 PRODUCT_NOT_FOUND', async () => {
    const res = await create('nope').expect(404);
    expect((res.body as ApiBody).code).toBe('PRODUCT_NOT_FOUND');
  });

  it('idempotency key reuses the same order and rejects another product', async () => {
    const first = (await create('calculator', 'idem-1').expect(201))
      .body as CreateBody;
    const second = (await create('calculator', 'idem-1').expect(201))
      .body as CreateBody;
    expect(second.orderId).toBe(first.orderId);

    const other = await create('quote', 'idem-1').expect(409);
    expect((other.body as ApiBody).code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('maps pending, cancelled, failed and wrong amount on verify', async () => {
    const created = await createOrder();
    const dto = {
      orderId: created.orderId,
      transactionUuid: created.transactionUuid,
    };
    const verify = () =>
      request(testApp.app.getHttpServer())
        .post('/api/payments/verify')
        .send(dto);
    const expectCode = async (status: number, code: string) => {
      const res = await verify().expect(status);
      expect((res.body as ApiBody).code).toBe(code);
    };

    testApp.qvapay.setNextTransaction({
      ...dto,
      uuid: dto.transactionUuid,
      remoteId: dto.orderId,
      amount: '0.99',
      status: 'pending',
    });
    await expectCode(409, 'PAYMENT_PENDING');
    testApp.qvapay.setNextTransaction({
      uuid: dto.transactionUuid,
      remoteId: dto.orderId,
      amount: '0.99',
      status: 'cancelled',
    });
    await expectCode(409, 'PAYMENT_CANCELLED');
    testApp.qvapay.setNextTransaction({
      uuid: dto.transactionUuid,
      remoteId: dto.orderId,
      amount: '0.99',
      status: 'failed',
    });
    await expectCode(409, 'PAYMENT_FAILED');
    testApp.qvapay.setNextTransaction({
      uuid: dto.transactionUuid,
      remoteId: dto.orderId,
      amount: '9.99',
      status: 'paid',
    });
    await expectCode(409, 'PAYMENT_AMOUNT_MISMATCH');
  });

  it('rejects an invalid webhook signature before validating the body', async () => {
    const res = await request(testApp.app.getHttpServer())
      .post('/api/payments/webhook')
      .set('content-type', 'application/json')
      .set('x-qvapay-signature', 'sha256=00')
      .set('x-qvapay-timestamp', String(Math.floor(Date.now() / 1000)))
      .send(JSON.stringify({ status: 'paid' }))
      .expect(401);
    expect((res.body as ApiBody).code).toBe('INVALID_WEBHOOK_SIGNATURE');
  });

  it('processes a valid webhook, a duplicate and an unknown event', async () => {
    const created = await createOrder();
    const dto = {
      transaction_uuid: created.transactionUuid,
      remote_id: created.orderId,
      status: 'paid',
      amount: created.amount,
      updated_at: '2026-01-01T00:00:30Z',
    };

    expect((await webhook(dto).expect(200)).body).toEqual({ received: true });
    expect(((await webhook(dto).expect(200)).body as ApiBody).duplicate).toBe(
      true,
    );
    const ignored = await webhook({
      transaction_uuid: '11111111-1111-4111-8111-111111111111',
      remote_id: '22222222-2222-4222-8222-222222222222',
      status: 'paid',
      amount: '0.99',
      updated_at: '2026-01-01T00:00:31Z',
    }).expect(200);
    expect((ignored.body as ApiBody).ignored).toBe(true);
  });

  it('rejects an empty updated_at before writing paid state', async () => {
    const created = await createOrder();

    const res = await webhook({
      transaction_uuid: created.transactionUuid,
      remote_id: created.orderId,
      status: 'paid',
      amount: created.amount,
      updated_at: '',
    }).expect(400);

    expect((res.body as ApiBody).code).toBe('VALIDATION_ERROR');
    expect(await testApp.store.getPaidAt(created.orderId)).toBeNull();
  });

  it('responde 503 con Retry-After si falla el guardado y procesa el reintento', async () => {
    const created = await createOrder();
    const dto = {
      transaction_uuid: created.transactionUuid,
      remote_id: created.orderId,
      status: 'paid',
      amount: created.amount,
      updated_at: '2026-01-01T00:00:30Z',
    };
    jest
      .spyOn(testApp.store, 'updateOrder')
      .mockRejectedValueOnce(new Error('lock busy'));

    const failed = await webhook(dto).expect(503);
    expect(failed.headers['retry-after']).toBe('5');
    expect((failed.body as ApiBody).code).toBe('SERVICE_UNAVAILABLE');

    const retry = await webhook(dto).expect(200);
    expect(retry.body).toEqual({ received: true });
    expect((await testApp.store.getOrder(created.orderId))?.status).toBe(
      'paid',
    );
  });

  it('no responde 200 si otra entrega mantiene el claim', async () => {
    const created = await createOrder();
    jest.spyOn(testApp.store, 'claimWebhookEvent').mockResolvedValueOnce(false);
    jest.spyOn(testApp.store, 'hasWebhookEvent').mockResolvedValue(false);

    const res = await webhook({
      transaction_uuid: created.transactionUuid,
      remote_id: created.orderId,
      status: 'paid',
      amount: created.amount,
      updated_at: '2026-01-01T00:00:30Z',
    }).expect(503);

    expect(res.headers['retry-after']).toBe('5');
    expect((res.body as ApiBody).code).toBe('SERVICE_UNAVAILABLE');
    expect((await testApp.store.getOrder(created.orderId))?.status).toBe(
      'pending',
    );
  });

  it('invalid JSON responds 400 BAD_REQUEST', async () => {
    const res = await request(testApp.app.getHttpServer())
      .post('/api/payments/create')
      .set('content-type', 'application/json')
      .send('{')
      .expect(400);
    expect((res.body as ApiBody).code).toBe('BAD_REQUEST');
  });

  it('all responses carry x-request-id and errors leak no secrets', async () => {
    const res = await create('nope').expect(404);
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    const text = JSON.stringify(res.body);
    expect(text).not.toContain('app-secret');
    expect(text).not.toContain('redis://');
    expect(text).not.toContain('stack');
  });

  it('no crea factura de catálogo si la capacidad está bloqueada', async () => {
    const spy = jest
      .spyOn(capacity, 'assertCanStore')
      .mockRejectedValueOnce(
        new AppError('STORAGE_CAPACITY_EXCEEDED', { retryAfterSeconds: 3600 }),
      );

    const response = await request(testApp.app.getHttpServer())
      .post('/api/payments/create')
      .send({ productId: 'catalog-30d' })
      .expect(503);

    expect(response.body).toMatchObject({
      code: 'STORAGE_CAPACITY_EXCEEDED',
      statusCode: 503,
    });
    expect((response.body as ApiBody).message).toMatch(/ningún cobro/);
    expect(response.headers['retry-after']).toBe('3600');
    expect(testApp.qvapay.calls).toHaveLength(0);
    spy.mockRestore();
  });

  it('no crea factura si el gate de Redis está bloqueado', async () => {
    const spy = jest
      .spyOn(testApp.redisCapacity, 'assertCanRun')
      .mockRejectedValueOnce(
        new AppError('REDIS_CAPACITY_EXCEEDED', { retryAfterSeconds: 3600 }),
      );

    const response = await create('calculator').expect(503);

    expect(response.body).toMatchObject({
      code: 'REDIS_CAPACITY_EXCEEDED',
      statusCode: 503,
    });
    expect(response.headers['retry-after']).toBe('3600');
    expect(testApp.qvapay.calls).toHaveLength(0);
    spy.mockRestore();
  });

  it('responde 503 REDIS_CAPACITY_UNAVAILABLE si no puede comprobar Redis', async () => {
    const spy = jest
      .spyOn(testApp.redisCapacity, 'assertCanRun')
      .mockRejectedValueOnce(
        new AppError('REDIS_CAPACITY_UNAVAILABLE', { retryAfterSeconds: 300 }),
      );

    const response = await create('calculator').expect(503);

    expect(response.body).toMatchObject({
      code: 'REDIS_CAPACITY_UNAVAILABLE',
      statusCode: 503,
    });
    expect(response.headers['retry-after']).toBe('300');
    expect(testApp.qvapay.calls).toHaveLength(0);
    spy.mockRestore();
  });

  it('un replay idempotente devuelve la factura aunque el gate esté bloqueado', async () => {
    const first = await create('calculator', 'idem-e2e').expect(201);
    const spy = jest
      .spyOn(testApp.redisCapacity, 'assertCanRun')
      .mockRejectedValue(
        new AppError('REDIS_CAPACITY_EXCEEDED', { retryAfterSeconds: 3600 }),
      );

    const second = await create('calculator', 'idem-e2e').expect(201);

    expect((second.body as CreateBody).orderId).toBe(
      (first.body as CreateBody).orderId,
    );
    expect(testApp.qvapay.calls).toHaveLength(1);
    spy.mockRestore();
  });
});
