import { JwtService } from '@nestjs/jwt';
import { AppConfigService } from '../../common/config/app-config.service';
import { loadConfiguration } from '../../common/config/app.config';
import { AppError } from '../../common/errors/app-error';
import { AppLogger } from '../../common/logging/app-logger.service';
import { StorageCapacityPort } from '../../infrastructure/storage/storage-capacity.port';
import { MemoryKeyValueStore } from '../../infrastructure/redis/memory-key-value-store';
import type { RedisCapacityPort } from '../../infrastructure/redis/redis-capacity.port';
import { QvaPayError } from '../../infrastructure/qvapay/qvapay.errors';
import { FakeQvaPayClient } from '../../../test/fakes/fake-qvapay-client';
import { ProductsService } from '../products/products.service';
import { PaymentStore } from './payment.store';
import { PaymentsService } from './payments.service';
import { PermissionService } from './permission.service';

class FakeClock {
  constructor(private current: Date) {}

  now(): Date {
    return this.current;
  }

  advanceMinutes(minutes: number): void {
    this.current = new Date(this.current.getTime() + minutes * 60_000);
  }
}

const expectCode = async (
  promise: Promise<unknown>,
  code: string,
): Promise<void> => {
  try {
    await promise;
    throw new Error(`Expected ${code}`);
  } catch (error) {
    expect((error as { code?: string }).code).toBe(code);
  }
};

describe('PaymentsService', () => {
  const secret = 'x'.repeat(32);
  const config = {
    value: loadConfiguration({
      NODE_ENV: 'test',
      PERMISSION_SECRET: secret,
      QVAPAY_APP_ID: 'app-id',
      QVAPAY_APP_SECRET: 'app-secret',
    }),
  } as AppConfigService;
  const logger = { event: jest.fn() } as unknown as AppLogger;

  const setup = () => {
    const clock = new FakeClock(new Date('2026-01-01T00:00:00.000Z'));
    const store = new PaymentStore(new MemoryKeyValueStore(clock));
    const qvapay = new FakeQvaPayClient();
    const products = new ProductsService(config);
    const permissions = new PermissionService(
      config,
      new JwtService({ secret, signOptions: { algorithm: 'HS256' } }),
      clock,
    );
    const capacityAssert = jest.fn();
    const capacity: StorageCapacityPort = { assertCanStore: capacityAssert };
    const redisAssert = jest.fn().mockResolvedValue({ status: 'ok' });
    const redisCapacity = {
      enabled: true,
      inspect: jest.fn(),
      assertCanRun: redisAssert,
    } as unknown as RedisCapacityPort;
    const service = new PaymentsService(
      store,
      products,
      qvapay,
      config,
      clock,
      logger,
      permissions,
      capacity,
      redisCapacity,
    );
    return {
      store,
      qvapay,
      products,
      service,
      clock,
      capacity,
      capacityAssert,
      redisAssert,
      releaseLock: jest.spyOn(store, 'releaseLock'),
    };
  };

  const createOrder = async (service: PaymentsService) =>
    service.create({ productId: 'catalog-30d' });

  describe('create', () => {
    it('uses the server price and saves the order before calling QvaPay', async () => {
      const { store, qvapay, service } = setup();
      let savedBefore = false;
      qvapay.onCreate = async (input) => {
        savedBefore = Boolean(await store.getOrder(input.remoteId));
      };

      const result = await createOrder(service);

      expect(qvapay.calls[0].amount).toBe('0.99');
      expect(qvapay.calls[0].remoteId).toBe(result.orderId);
      expect(savedBefore).toBe(true);
    });

    it('expone el estado paid de las facturas de prueba en la respuesta', async () => {
      const { qvapay, service } = setup();
      jest.spyOn(qvapay, 'createInvoice').mockResolvedValueOnce({
        transactionUuid: 'tx-paid',
        payUrl: 'https://pay.test/paid',
        status: 'paid',
      });

      const result = await createOrder(service);

      expect(result.status).toBe('paid');
    });

    it('reuses the response for the same idempotency key and product', async () => {
      const { qvapay, service } = setup();
      const first = await service.create({ productId: 'calculator' }, 'idem-1');
      const second = await service.create(
        { productId: 'calculator' },
        'idem-1',
      );
      expect(second.orderId).toBe(first.orderId);
      expect(qvapay.calls).toHaveLength(1);
    });

    it('rejects the same key with a different product', async () => {
      const { service } = setup();
      await service.create({ productId: 'calculator' }, 'idem-1');
      await expectCode(
        service.create({ productId: 'quote' }, 'idem-1'),
        'IDEMPOTENCY_KEY_REUSED',
      );
    });

    it('does not call QvaPay when the store fails first', async () => {
      const { store, qvapay, service } = setup();
      jest
        .spyOn(store, 'saveOrder')
        .mockRejectedValueOnce(new Error('redis down'));
      await expectCode(
        service.create({ productId: 'calculator' }),
        'SERVICE_UNAVAILABLE',
      );
      expect(qvapay.calls).toHaveLength(0);
    });

    it('an early webhook leaves the order paid', async () => {
      const { store, qvapay, service } = setup();
      qvapay.onCreate = async (input) => {
        await store.markPaid(input.remoteId, new Date().toISOString());
      };
      const result = await createOrder(service);
      expect((await store.getOrder(result.orderId))?.status).toBe('paid');
    });

    it('devuelve status paid si el webhook ya marcó pagado el pedido durante create', async () => {
      const { store, qvapay, service } = setup();
      qvapay.onCreate = async (input) => {
        await store.markPaid(input.remoteId, '2026-01-01T00:00:01.000Z');
      };

      const result = await createOrder(service);

      expect(result.status).toBe('paid');
      expect((await store.getOrder(result.orderId))?.status).toBe('paid');
    });

    it('devuelve status paid si el webhook marca pagado mientras se liga la transacción', async () => {
      const { store, service } = setup();
      const bind = jest.spyOn(store, 'bindTransaction');
      const originalBind = bind.getMockImplementation();
      expect(originalBind).toBeDefined();
      bind.mockImplementation(async (transactionUuid, orderId) => {
        await originalBind!.call(store, transactionUuid, orderId);
        await store.markPaid(orderId, '2026-01-01T00:00:02.000Z');
      });

      const result = await createOrder(service);

      expect(result.status).toBe('paid');
    });

    it('refresca a paid la respuesta idempotente cacheada cuando el pedido ya se pagó', async () => {
      const { store, qvapay, service } = setup();
      const first = await service.create({ productId: 'quote' }, 'idem-paid');
      expect(first.status).toBe('pending');
      await store.markPaid(first.orderId, '2026-01-01T00:05:00.000Z');

      const second = await service.create({ productId: 'quote' }, 'idem-paid');

      expect(second.status).toBe('paid');
      expect(qvapay.calls).toHaveLength(1);
    });

    it('mantiene pending en la respuesta idempotente si el pedido sigue pendiente', async () => {
      const { qvapay, service } = setup();
      const first = await service.create(
        { productId: 'quote' },
        'idem-pending',
      );
      expect(first.status).toBe('pending');

      const second = await service.create(
        { productId: 'quote' },
        'idem-pending',
      );

      expect(second.status).toBe('pending');
      expect(qvapay.calls).toHaveLength(1);
    });

    it('no guarda orden ni llama a QvaPay si no hay capacidad para catálogo', async () => {
      const { store, qvapay, service, capacityAssert } = setup();
      capacityAssert.mockRejectedValueOnce(
        new AppError('STORAGE_CAPACITY_EXCEEDED'),
      );
      const saveOrder = jest.spyOn(store, 'saveOrder');

      await expect(
        service.create({ productId: 'catalog-30d' }),
      ).rejects.toMatchObject({ code: 'STORAGE_CAPACITY_EXCEEDED' });

      expect(capacityAssert).toHaveBeenCalledWith(5 * 1024 * 1024);
      expect(saveOrder).not.toHaveBeenCalled();
      expect(qvapay.calls).toHaveLength(0);
    });

    it('falla cerrado si la capacidad no se puede verificar', async () => {
      const { qvapay, service, capacityAssert } = setup();
      capacityAssert.mockRejectedValueOnce(
        new AppError('STORAGE_CAPACITY_UNAVAILABLE'),
      );

      await expect(
        service.create({ productId: 'entrepreneur-pack' }),
      ).rejects.toMatchObject({ code: 'STORAGE_CAPACITY_UNAVAILABLE' });

      expect(qvapay.calls).toHaveLength(0);
    });

    it('no comprueba capacidad para calculadora ni cotizaciones', async () => {
      const { service, capacityAssert } = setup();
      capacityAssert.mockRejectedValueOnce(
        new AppError('STORAGE_CAPACITY_EXCEEDED'),
      );

      await expect(
        service.create({ productId: 'calculator' }),
      ).resolves.toMatchObject({ amountCents: 19 });
      expect(capacityAssert).not.toHaveBeenCalled();
    });

    it('un reintento idempotente devuelve la factura existente aunque la capacidad esté llena', async () => {
      const { service, capacityAssert } = setup();
      const first = await service.create(
        { productId: 'catalog-30d' },
        'idem-1',
      );
      capacityAssert.mockRejectedValueOnce(
        new AppError('STORAGE_CAPACITY_EXCEEDED'),
      );

      const second = await service.create(
        { productId: 'catalog-30d' },
        'idem-1',
      );
      expect(second.orderId).toBe(first.orderId);
      expect(capacityAssert).toHaveBeenCalledTimes(1);
    });

    it('libera el lock de idempotencia si la capacidad bloquea', async () => {
      const { service, capacityAssert, releaseLock } = setup();
      capacityAssert.mockRejectedValueOnce(
        new AppError('STORAGE_CAPACITY_EXCEEDED'),
      );

      await expect(
        service.create({ productId: 'catalog-30d' }, 'idem-lock'),
      ).rejects.toMatchObject({ code: 'STORAGE_CAPACITY_EXCEEDED' });

      expect(releaseLock).toHaveBeenCalledWith(
        'payment:idem-lock:idem-lock',
        expect.any(String),
      );
      await expect(
        service.create({ productId: 'catalog-30d' }, 'idem-lock'),
      ).resolves.toMatchObject({ amountCents: 99 });
    });

    it('no crea orden ni factura si el gate de Redis está bloqueado', async () => {
      const { service, redisAssert, store, qvapay } = setup();
      redisAssert.mockRejectedValueOnce(
        new AppError('REDIS_CAPACITY_EXCEEDED', { retryAfterSeconds: 3600 }),
      );
      const saveOrder = jest.spyOn(store, 'saveOrder');

      await expect(
        service.create({ productId: 'calculator' }),
      ).rejects.toMatchObject({
        code: 'REDIS_CAPACITY_EXCEEDED',
        retryAfterSeconds: 3600,
      });

      expect(redisAssert).toHaveBeenCalledWith(60);
      expect(saveOrder).not.toHaveBeenCalled();
      expect(qvapay.calls).toHaveLength(0);
    });

    it('falla cerrado antes de QvaPay si no puede comprobar Redis', async () => {
      const { service, redisAssert, qvapay } = setup();
      redisAssert.mockRejectedValueOnce(
        new AppError('REDIS_CAPACITY_UNAVAILABLE', { retryAfterSeconds: 300 }),
      );

      await expect(
        service.create({ productId: 'calculator' }),
      ).rejects.toMatchObject({
        code: 'REDIS_CAPACITY_UNAVAILABLE',
        retryAfterSeconds: 300,
      });
      expect(qvapay.calls).toHaveLength(0);
    });

    it('un replay idempotente devuelve la respuesta cacheada aunque el gate esté bloqueado', async () => {
      const { service, redisAssert } = setup();
      const first = await service.create({ productId: 'calculator' }, 'idem-1');
      redisAssert.mockRejectedValueOnce(
        new AppError('REDIS_CAPACITY_EXCEEDED'),
      );

      const second = await service.create(
        { productId: 'calculator' },
        'idem-1',
      );

      expect(second.orderId).toBe(first.orderId);
      expect(redisAssert).toHaveBeenCalledTimes(1);
    });

    it('mapea un fallo de Redis al adquirir el lock a REDIS_CAPACITY_UNAVAILABLE', async () => {
      const { service, store, qvapay } = setup();
      jest
        .spyOn(store, 'acquireLock')
        .mockRejectedValueOnce(
          Object.assign(new Error('connection reset'), { code: 'ECONNRESET' }),
        );

      await expect(
        service.create({ productId: 'calculator' }, 'idem-down'),
      ).rejects.toMatchObject({
        code: 'REDIS_CAPACITY_UNAVAILABLE',
        retryAfterSeconds: 300,
      });
      expect(qvapay.calls).toHaveLength(0);
    });

    it('mapea un fallo de Redis al leer la idempotencia a REDIS_CAPACITY_UNAVAILABLE', async () => {
      const { service, store, qvapay } = setup();
      jest
        .spyOn(store, 'getIdempotency')
        .mockRejectedValueOnce(
          Object.assign(new Error('connection reset'), { code: 'ECONNRESET' }),
        );

      await expect(
        service.create({ productId: 'calculator' }, 'idem-read-down'),
      ).rejects.toMatchObject({ code: 'REDIS_CAPACITY_UNAVAILABLE' });
      expect(qvapay.calls).toHaveLength(0);
    });

    it('no convierte una factura creada en error si falla liberar el lock', async () => {
      const { service, releaseLock } = setup();
      releaseLock.mockRejectedValueOnce(new Error('redis down'));

      await expect(
        service.create({ productId: 'calculator' }, 'idem-lock-release'),
      ).resolves.toMatchObject({ amountCents: 19 });
    });
  });

  describe('verify', () => {
    const paid = (orderId: string, uuid: string, amount = '0.99') => ({
      uuid,
      remoteId: orderId,
      amount,
      status: 'paid' as const,
    });

    it('issues a permission when QvaPay confirms paid', async () => {
      const { store, qvapay, service } = setup();
      const created = await createOrder(service);
      qvapay.setNextTransaction(paid(created.orderId, created.transactionUuid));

      const result = await service.verify({
        orderId: created.orderId,
        transactionUuid: created.transactionUuid,
      });

      expect(result.permission).toMatch(/^eyJ/);
      expect(result.grants[0].type).toBe('catalog:publish');
      expect((await store.getOrder(created.orderId))?.status).toBe('paid');
    });

    it('repeating verify does not extend the expiration', async () => {
      const { qvapay, service, clock } = setup();
      const created = await createOrder(service);
      qvapay.setNextTransaction(paid(created.orderId, created.transactionUuid));
      const dto = {
        orderId: created.orderId,
        transactionUuid: created.transactionUuid,
      };

      const first = await service.verify(dto);
      clock.advanceMinutes(10);
      const second = await service.verify(dto);

      expect(second.permissionExpiresAt).toBe(first.permissionExpiresAt);
      expect(second.permission).toBe(first.permission);
    });

    it('a late paid confirmation beats cancelled, failed or expired', async () => {
      const { store, qvapay, service } = setup();
      const created = await createOrder(service);
      await store.updateOrder(created.orderId, (order) => ({
        ...order,
        status: 'cancelled',
      }));
      qvapay.setNextTransaction(paid(created.orderId, created.transactionUuid));

      const result = await service.verify({
        orderId: created.orderId,
        transactionUuid: created.transactionUuid,
      });

      expect(result.status).toBe('paid');
    });

    it('a product price change does not alter the order snapshot', async () => {
      const { products, qvapay, service, store } = setup();
      const created = await createOrder(service);
      const catalog30d = products.getById('catalog-30d');
      jest.spyOn(products, 'getById').mockReturnValue({
        ...catalog30d,
        priceCents: 999,
      });
      qvapay.setNextTransaction(paid(created.orderId, created.transactionUuid));

      await service.verify({
        orderId: created.orderId,
        transactionUuid: created.transactionUuid,
      });

      expect((await store.getOrder(created.orderId))?.amountCents).toBe(99);
    });

    it('an incorrect amount or remote_id issues no permission', async () => {
      const { store, qvapay, service } = setup();
      const created = await createOrder(service);
      qvapay.setNextTransaction(
        paid(created.orderId, created.transactionUuid, '9.99'),
      );

      await expectCode(
        service.verify({
          orderId: created.orderId,
          transactionUuid: created.transactionUuid,
        }),
        'PAYMENT_AMOUNT_MISMATCH',
      );
      expect(await store.getPermission(created.orderId)).toBeNull();
    });

    it('maps pending, cancelled, failed, expired and not found', async () => {
      const { qvapay, service, store } = setup();
      const created = await createOrder(service);
      const dto = {
        orderId: created.orderId,
        transactionUuid: created.transactionUuid,
      };

      qvapay.setNextTransaction({
        ...paid(created.orderId, created.transactionUuid),
        status: 'pending',
      });
      await expectCode(service.verify(dto), 'PAYMENT_PENDING');

      qvapay.setNextTransaction({
        ...paid(created.orderId, created.transactionUuid),
        status: 'cancelled',
      });
      await expectCode(service.verify(dto), 'PAYMENT_CANCELLED');

      qvapay.setNextTransaction({
        ...paid(created.orderId, created.transactionUuid),
        status: 'failed',
      });
      await expectCode(service.verify(dto), 'PAYMENT_FAILED');

      await store.updateOrder(created.orderId, (order) => ({
        ...order,
        invoiceExpiresAt: '2025-01-01T00:00:00.000Z',
      }));
      qvapay.setNextTransaction({
        ...paid(created.orderId, created.transactionUuid),
        status: 'pending',
      });
      await expectCode(service.verify(dto), 'PAYMENT_EXPIRED');

      qvapay.setNextError(new QvaPayError('http', 'Not found', 404));
      await expectCode(service.verify(dto), 'PAYMENT_NOT_FOUND');
    });
  });

  describe('handleWebhook', () => {
    const paidDto = (orderId: string, uuid: string) => ({
      transaction_uuid: uuid,
      remote_id: orderId,
      status: 'paid',
      amount: '0.99',
      updated_at: '2026-01-01T00:00:30Z',
    });
    const dedupeKey = (uuid: string) => `${uuid}:paid:2026-01-01T00:00:30Z`;

    it('processes paid, saves the permission and marks dedupe afterwards', async () => {
      const { store, service } = setup();
      const created = await createOrder(service);

      await expect(
        service.handleWebhook(
          paidDto(created.orderId, created.transactionUuid),
        ),
      ).resolves.toEqual({
        received: true,
      });
      expect(
        await store.hasWebhookEvent(dedupeKey(created.transactionUuid)),
      ).toBe(true);
      expect(await store.getPermission(created.orderId)).toMatch(/^eyJ/);
    });

    it('a duplicate responds duplicate without reissuing', async () => {
      const { service } = setup();
      const created = await createOrder(service);

      await service.handleWebhook(
        paidDto(created.orderId, created.transactionUuid),
      );
      await expect(
        service.handleWebhook(
          paidDto(created.orderId, created.transactionUuid),
        ),
      ).resolves.toEqual({
        received: true,
        duplicate: true,
      });
    });

    it('resolves an early webhook by remote_id', async () => {
      const { store, service } = setup();
      const created = await createOrder(service);
      await store.saveOrder({
        ...(await store.getOrder(created.orderId))!,
        transactionUuid: undefined,
      });

      await service.handleWebhook(
        paidDto(created.orderId, created.transactionUuid),
      );

      expect((await store.getOrder(created.orderId))?.status).toBe('paid');
      expect(
        (await store.getOrderByTransaction(created.transactionUuid))?.orderId,
      ).toBe(created.orderId);
    });

    it('paid wins over cancelled and cancelled never degrades paid', async () => {
      const { store, service } = setup();
      const created = await createOrder(service);
      await store.updateOrder(created.orderId, (order) => ({
        ...order,
        status: 'cancelled',
      }));

      await expect(
        service.handleWebhook(
          paidDto(created.orderId, created.transactionUuid),
        ),
      ).resolves.toEqual({
        received: true,
      });
      await expect(
        service.handleWebhook({
          ...paidDto(created.orderId, created.transactionUuid),
          status: 'cancelled',
          updated_at: '2026-01-01T00:01:00Z',
        }),
      ).resolves.toEqual({ received: true });
      expect((await store.getOrder(created.orderId))?.status).toBe('paid');
    });

    it('a permission save failure responds 5xx and writes no dedupe', async () => {
      const { store, service } = setup();
      const created = await createOrder(service);
      jest
        .spyOn(store, 'savePermission')
        .mockRejectedValue(new Error('redis down'));

      await expectCode(
        service.handleWebhook(
          paidDto(created.orderId, created.transactionUuid),
        ),
        'SERVICE_UNAVAILABLE',
      );
      expect(
        await store.hasWebhookEvent(dedupeKey(created.transactionUuid)),
      ).toBe(false);
    });

    it('uses the server clock when updated_at is not a valid date', async () => {
      const { store, service, clock } = setup();
      const created = await createOrder(service);

      await service.handleWebhook({
        ...paidDto(created.orderId, created.transactionUuid),
        updated_at: 'not-a-date',
      });

      expect(await store.getPaidAt(created.orderId)).toBe(
        clock.now().toISOString(),
      );
      expect((await store.getOrder(created.orderId))?.status).toBe('paid');
      expect(await store.getPermission(created.orderId)).toMatch(/^eyJ/);
    });

    it('does not let a future updated_at extend the permission', async () => {
      const { store, service, clock } = setup();
      const created = await createOrder(service);
      const future = new Date(clock.now().getTime() + 3_600_000).toISOString();

      await service.handleWebhook({
        ...paidDto(created.orderId, created.transactionUuid),
        updated_at: future,
      });

      expect(await store.getPaidAt(created.orderId)).toBe(
        clock.now().toISOString(),
      );
      expect((await store.getOrder(created.orderId))?.status).toBe('paid');
      expect(await store.getPermission(created.orderId)).toMatch(/^eyJ/);
    });

    it('devuelve 503 reintentable si otra entrega del webhook sigue en curso', async () => {
      const { store, service } = setup();
      const created = await createOrder(service);
      jest.spyOn(store, 'claimWebhookEvent').mockResolvedValueOnce(false);
      jest.spyOn(store, 'hasWebhookEvent').mockResolvedValue(false);
      const markPaid = jest.spyOn(store, 'markPaid');
      const markWebhookEvent = jest.spyOn(store, 'markWebhookEvent');

      await expect(
        service.handleWebhook(
          paidDto(created.orderId, created.transactionUuid),
        ),
      ).rejects.toMatchObject({
        code: 'SERVICE_UNAVAILABLE',
        retryAfterSeconds: 5,
      });
      expect(markPaid).not.toHaveBeenCalled();
      expect(markWebhookEvent).not.toHaveBeenCalled();
    });

    it('libera el claim y no marca el evento si falla el procesamiento', async () => {
      const { store, service } = setup();
      const created = await createOrder(service);
      const dto = paidDto(created.orderId, created.transactionUuid);
      jest
        .spyOn(store, 'updateOrder')
        .mockRejectedValueOnce(new AppError('SERVICE_UNAVAILABLE'));
      const markWebhookEvent = jest.spyOn(store, 'markWebhookEvent');

      await expect(service.handleWebhook(dto)).rejects.toMatchObject({
        code: 'SERVICE_UNAVAILABLE',
        retryAfterSeconds: 5,
      });
      expect(markWebhookEvent).not.toHaveBeenCalled();
      await expect(service.handleWebhook(dto)).resolves.toEqual({
        received: true,
      });
      expect((await store.getOrder(created.orderId))?.status).toBe('paid');
    });

    it('responde duplicate en la segunda entrega ya procesada', async () => {
      const { store, service } = setup();
      const created = await createOrder(service);
      const dto = paidDto(created.orderId, created.transactionUuid);
      const markPaid = jest.spyOn(store, 'markPaid');
      const markWebhookEvent = jest.spyOn(store, 'markWebhookEvent');

      await service.handleWebhook(dto);
      await expect(service.handleWebhook(dto)).resolves.toEqual({
        received: true,
        duplicate: true,
      });
      expect(markPaid).toHaveBeenCalledTimes(1);
      expect(markWebhookEvent).toHaveBeenCalledTimes(1);
      expect(await store.getPermission(created.orderId)).toMatch(/^eyJ/);
    });

    it('propaga Retry-After 5 en cualquier 503 del webhook', async () => {
      const { store, service } = setup();
      const created = await createOrder(service);
      jest
        .spyOn(store, 'savePermission')
        .mockRejectedValue(new Error('redis down'));

      await expect(
        service.handleWebhook(
          paidDto(created.orderId, created.transactionUuid),
        ),
      ).rejects.toMatchObject({
        code: 'SERVICE_UNAVAILABLE',
        retryAfterSeconds: 5,
      });
    });
  });

  describe('post-payment Redis failures', () => {
    it('maps a Redis failure in verify to 503 SERVICE_UNAVAILABLE', async () => {
      const { service, store } = setup();
      jest
        .spyOn(store, 'getOrder')
        .mockRejectedValueOnce(
          Object.assign(new Error('connection reset'), { code: 'ECONNRESET' }),
        );

      await expect(
        service.verify({
          orderId: '00000000-0000-4000-8000-000000000000',
          transactionUuid: '00000000-0000-4000-8000-000000000001',
        }),
      ).rejects.toMatchObject({
        code: 'SERVICE_UNAVAILABLE',
        statusCode: 503,
        retryAfterSeconds: 300,
      });
    });

    it('maps a Redis failure in consume to 503 SERVICE_UNAVAILABLE', async () => {
      const { service, store, qvapay, clock } = setup();
      clock.advanceMinutes(400 * 24 * 60);
      const created = await service.create({ productId: 'quote' });
      qvapay.setNextTransaction({
        uuid: created.transactionUuid,
        remoteId: created.orderId,
        amount: created.amount,
        status: 'paid',
      });
      const verified = await service.verify({
        orderId: created.orderId,
        transactionUuid: created.transactionUuid,
      });
      jest
        .spyOn(store, 'consumeGrant')
        .mockRejectedValueOnce(
          Object.assign(new Error('connection reset'), { code: 'ECONNRESET' }),
        );

      await expect(
        service.consume({
          permission: verified.permission,
          grantType: 'quotes',
          requestId: '00000000-0000-4000-8000-000000000000',
        }),
      ).rejects.toMatchObject({
        code: 'SERVICE_UNAVAILABLE',
        statusCode: 503,
        retryAfterSeconds: 300,
      });
    });
  });
});
