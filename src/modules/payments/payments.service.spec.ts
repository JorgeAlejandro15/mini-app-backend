import { AppConfigService } from '../../common/config/app-config.service';
import { loadConfiguration } from '../../common/config/app.config';
import { AppLogger } from '../../common/logging/app-logger.service';
import { MemoryKeyValueStore } from '../../infrastructure/redis/memory-key-value-store';
import { FakeQvaPayClient } from '../../../test/fakes/fake-qvapay-client';
import { ProductsService } from '../products/products.service';
import { PaymentStore } from './payment.store';
import { PaymentsService } from './payments.service';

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

describe('PaymentsService.create', () => {
  const config = {
    value: loadConfiguration({
      NODE_ENV: 'test',
      PERMISSION_SECRET: 'x'.repeat(32),
      QVAPAY_APP_ID: 'app-id',
      QVAPAY_APP_SECRET: 'app-secret',
    }),
  } as AppConfigService;
  const clock = { now: () => new Date('2026-01-01T00:00:00.000Z') };
  const logger = { event: jest.fn() } as unknown as AppLogger;

  const setup = () => {
    const store = new PaymentStore(new MemoryKeyValueStore(clock));
    const qvapay = new FakeQvaPayClient();
    const service = new PaymentsService(
      store,
      new ProductsService(config),
      qvapay,
      config,
      clock,
      logger,
    );
    return { store, qvapay, service };
  };

  it('uses the server price and saves the order before calling QvaPay', async () => {
    const { store, qvapay, service } = setup();
    let savedBefore = false;
    qvapay.onCreate = async (input) => {
      savedBefore = Boolean(await store.getOrder(input.remoteId));
    };

    const result = await service.create({ productId: 'catalog-30d' });

    expect(qvapay.calls[0].amount).toBe('0.99');
    expect(qvapay.calls[0].remoteId).toBe(result.orderId);
    expect(savedBefore).toBe(true);
  });

  it('reuses the response for the same idempotency key and product', async () => {
    const { qvapay, service } = setup();

    const first = await service.create({ productId: 'calculator' }, 'idem-1');
    const second = await service.create({ productId: 'calculator' }, 'idem-1');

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

    const result = await service.create({ productId: 'calculator' });

    expect((await store.getOrder(result.orderId))?.status).toBe('paid');
  });
});
