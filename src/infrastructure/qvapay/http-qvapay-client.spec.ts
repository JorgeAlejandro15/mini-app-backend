import { AppConfigService } from '../../common/config/app-config.service';
import { loadConfiguration } from '../../common/config/app.config';
import { HttpQvaPayClient } from './http-qvapay-client';

describe('HttpQvaPayClient', () => {
  const config = {
    value: loadConfiguration({
      NODE_ENV: 'test',
      PERMISSION_SECRET: 'x'.repeat(32),
      QVAPAY_APP_ID: 'app-id',
      QVAPAY_APP_SECRET: 'app-secret',
      QVAPAY_TIMEOUT_MS: '1000',
    }),
  } as AppConfigService;
  const logger = { event: jest.fn() } as never;
  const input = {
    amount: '0.99',
    description: 'Catálogo',
    remoteId: 'order-1',
    expireAt: '2026-01-01T00:15:00.000Z',
  };
  let fetchMock: jest.SpyInstance;

  beforeEach(() => {
    fetchMock = jest.spyOn(global, 'fetch');
  });

  afterEach(() => {
    fetchMock.mockRestore();
  });

  it('sends app-id, app-secret, amount and remote_id', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({ transaction_uuid: 'tx-1', pay_url: 'https://pay/1' }),
        { status: 201 },
      ),
    );
    const client = new HttpQvaPayClient(config, logger);

    const result = await client.createInvoice(input);

    expect(result).toEqual({
      transactionUuid: 'tx-1',
      payUrl: 'https://pay/1',
    });
    const calls = fetchMock.mock.calls as unknown[][];
    const init = calls[0][1] as RequestInit;
    const headers = init.headers as Record<string, string>;
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(headers['app-id']).toBe('app-id');
    expect(headers['app-secret']).toBe('app-secret');
    expect(body.remote_id).toBe('order-1');
    expect(body.amount).toBe('0.99');
  });

  it('normalizes a nested transaction response', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          transaction: {
            uuid: 'tx-1',
            remote_id: 'order-1',
            amount: '0.99',
            status: 'paid',
            PaidBy: 'should-not-be-read',
          },
        }),
        { status: 200 },
      ),
    );
    const client = new HttpQvaPayClient(config, logger);

    await expect(client.getTransaction('tx-1')).resolves.toEqual({
      uuid: 'tx-1',
      remoteId: 'order-1',
      amount: '0.99',
      status: 'paid',
    });
  });

  it('translates aborted requests to timeout without the body', async () => {
    fetchMock.mockRejectedValue(
      Object.assign(new Error('aborted'), { name: 'AbortError' }),
    );
    const client = new HttpQvaPayClient(config, logger);

    await expect(client.createInvoice(input)).rejects.toMatchObject({
      kind: 'timeout',
    });
  });

  it('translates 429 to an http error with Retry-After', async () => {
    fetchMock.mockResolvedValue(
      new Response('secret body', {
        status: 429,
        headers: { 'retry-after': '12' },
      }),
    );
    const client = new HttpQvaPayClient(config, logger);

    await expect(client.createInvoice(input)).rejects.toMatchObject({
      kind: 'http',
      httpStatus: 429,
      retryAfterSeconds: 12,
    });
  });
});
