import { AppError } from '../../common/errors/app-error';
import { MemoryKeyValueStore } from '../../infrastructure/redis/memory-key-value-store';
import { PaymentOrder } from './payment-order';
import { PaymentStore } from './payment.store';

const clock = { now: () => new Date('2026-01-01T00:00:00.000Z') };

const order: PaymentOrder = {
  orderId: 'order-1',
  productId: 'catalog-30d',
  amountCents: 99,
  currency: 'USD',
  grants: [{ type: 'catalog:publish', days: 30, ttlMinutes: 10080 }],
  status: 'creating',
  createdAt: '2026-01-01T00:00:00.000Z',
  invoiceExpiresAt: '2026-01-01T00:15:00.000Z',
};

describe('PaymentStore', () => {
  it('marks an order paid idempotently with the same paidAt', async () => {
    const store = new PaymentStore(new MemoryKeyValueStore(clock));
    await store.saveOrder(order);

    const first = await store.markPaid('order-1', '2026-01-01T00:05:00.000Z');
    const second = await store.markPaid('order-1', '2026-01-01T00:06:00.000Z');

    expect(first).toBe('2026-01-01T00:05:00.000Z');
    expect(second).toBe('2026-01-01T00:05:00.000Z');
  });

  it('updateOrder never downgrades a paid order', async () => {
    const store = new PaymentStore(new MemoryKeyValueStore(clock));
    await store.saveOrder({
      ...order,
      status: 'paid',
      paidAt: '2026-01-01T00:05:00.000Z',
    });

    await store.updateOrder('order-1', (current) => ({
      ...current,
      status: 'cancelled',
    }));

    expect((await store.getOrder('order-1'))?.status).toBe('paid');
  });

  it('binds a transaction uuid to its order', async () => {
    const store = new PaymentStore(new MemoryKeyValueStore(clock));
    await store.saveOrder(order);

    await store.bindTransaction('tx-1', 'order-1');

    expect((await store.getOrderByTransaction('tx-1'))?.orderId).toBe(
      'order-1',
    );
  });

  it('saves a permission only once', async () => {
    const store = new PaymentStore(new MemoryKeyValueStore(clock));

    expect(await store.savePermission('order-1', 'token-1')).toBe('token-1');
    expect(await store.savePermission('order-1', 'token-2')).toBe('token-1');
  });

  it('deduplicates webhook events', async () => {
    const store = new PaymentStore(new MemoryKeyValueStore(clock));
    const key = 'tx-1:paid:2026-01-01T00:05:00.000Z';

    expect(await store.hasWebhookEvent(key)).toBe(false);
    await store.markWebhookEvent(key);
    expect(await store.hasWebhookEvent(key)).toBe(true);
  });

  it('consumes a grant until its quantity is exhausted', async () => {
    const store = new PaymentStore(new MemoryKeyValueStore(clock));
    const input = {
      jti: 'order-1',
      type: 'quotes',
      quantity: 2,
      ttlSeconds: 3600,
    };

    expect(await store.consumeGrant({ ...input, requestId: 'req-1' })).toEqual({
      consumed: true,
      remaining: 1,
    });
    expect(await store.consumeGrant({ ...input, requestId: 'req-2' })).toEqual({
      consumed: true,
      remaining: 0,
    });
    expect(await store.consumeGrant({ ...input, requestId: 'req-3' })).toEqual({
      consumed: false,
      remaining: 0,
    });
  });

  it('does not consume twice for the same requestId', async () => {
    const store = new PaymentStore(new MemoryKeyValueStore(clock));
    const input = {
      jti: 'order-1',
      type: 'quotes',
      quantity: 2,
      ttlSeconds: 3600,
      requestId: 'req-1',
    };

    expect(await store.consumeGrant(input)).toEqual({
      consumed: true,
      remaining: 1,
    });
    expect(await store.consumeGrant(input)).toEqual({
      consumed: true,
      remaining: 1,
      duplicate: true,
    });
    expect(await store.consumeGrant({ ...input, requestId: 'req-2' })).toEqual({
      consumed: true,
      remaining: 0,
    });
  });

  it('reintenta el lock y aplica updateOrder cuando el lock se libera', async () => {
    const kv = new MemoryKeyValueStore(clock);
    const acquire = jest
      .spyOn(kv, 'acquireLock')
      .mockImplementationOnce(() => Promise.resolve(null));
    const store = new PaymentStore(kv);
    await store.saveOrder(order);

    await store.updateOrder('order-1', (current) => ({
      ...current,
      status: 'pending',
    }));

    expect((await store.getOrder('order-1'))?.status).toBe('pending');
    expect(acquire).toHaveBeenCalledTimes(2);
  });

  it('lanza SERVICE_UNAVAILABLE si el lock sigue ocupado tras los reintentos', async () => {
    const kv = new MemoryKeyValueStore(clock);
    const acquire = jest.spyOn(kv, 'acquireLock').mockResolvedValue(null);
    const store = new PaymentStore(kv);
    await store.saveOrder(order);

    await expect(store.updateOrder('order-1', (o) => o)).rejects.toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
      retryAfterSeconds: 2,
    });
    expect(acquire).toHaveBeenCalledTimes(3);
    expect((await store.getOrder('order-1'))?.status).toBe('creating');
  });

  it('rechaza bindTransaction si la transacción ya pertenece a otro pedido', async () => {
    const store = new PaymentStore(new MemoryKeyValueStore(clock));
    await store.saveOrder(order);
    await store.saveOrder({ ...order, orderId: 'order-2' });

    await store.bindTransaction('tx-1', 'order-1');
    await expect(
      store.bindTransaction('tx-1', 'order-2'),
    ).rejects.toMatchObject({ code: 'PAYMENT_REFERENCE_MISMATCH' });
    expect((await store.getOrder('order-2'))?.transactionUuid).toBeUndefined();
  });

  it('rechaza bindTransaction si el pedido ya está ligado a otra transacción y limpia el mapeo nuevo', async () => {
    const store = new PaymentStore(new MemoryKeyValueStore(clock));
    await store.saveOrder(order);

    await store.bindTransaction('tx-1', 'order-1');
    await expect(
      store.bindTransaction('tx-2', 'order-1'),
    ).rejects.toMatchObject({ code: 'PAYMENT_REFERENCE_MISMATCH' });
    expect(await store.getOrderByTransaction('tx-2')).toBeNull();
    expect((await store.getOrder('order-1'))?.transactionUuid).toBe('tx-1');
  });

  it('limpia el mapeo de transacción si updateOrder falla', async () => {
    const store = new PaymentStore(new MemoryKeyValueStore(clock));
    await store.saveOrder(order);
    jest
      .spyOn(store, 'updateOrder')
      .mockRejectedValueOnce(new AppError('SERVICE_UNAVAILABLE'));

    await expect(
      store.bindTransaction('tx-fail', 'order-1'),
    ).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    expect(await store.getOrderByTransaction('tx-fail')).toBeNull();
  });

  it('es idempotente al ligar la misma transacción al mismo pedido', async () => {
    const store = new PaymentStore(new MemoryKeyValueStore(clock));
    await store.saveOrder(order);

    await store.bindTransaction('tx-1', 'order-1');
    await store.bindTransaction('tx-1', 'order-1');

    expect((await store.getOrder('order-1'))?.transactionUuid).toBe('tx-1');
  });

  it('reclama un evento de webhook una sola vez y solo lo libera su dueño', async () => {
    const store = new PaymentStore(new MemoryKeyValueStore(clock));
    const key = 'tx-1:paid:2026-01-01T00:00:30Z';

    expect(await store.claimWebhookEvent(key, 'claim-1')).toBe(true);
    expect(await store.claimWebhookEvent(key, 'claim-2')).toBe(false);
    await store.releaseWebhookClaim(key, 'claim-2');
    expect(await store.claimWebhookEvent(key, 'claim-3')).toBe(false);
    await store.releaseWebhookClaim(key, 'claim-1');
    expect(await store.claimWebhookEvent(key, 'claim-3')).toBe(true);
  });
});
