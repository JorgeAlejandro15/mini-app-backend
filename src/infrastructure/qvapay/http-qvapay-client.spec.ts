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

  it('sends a numeric amount and reads the real url field', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          transaction_uuid: 'tx-1',
          url: 'https://pay/1',
          status: 'pending',
        }),
        { status: 201 },
      ),
    );
    const client = new HttpQvaPayClient(config, logger);

    const result = await client.createInvoice(input);

    expect(result).toEqual({
      transactionUuid: 'tx-1',
      payUrl: 'https://pay/1',
      status: 'pending',
    });
    const calls = fetchMock.mock.calls as unknown[][];
    const init = calls[0][1] as RequestInit;
    const headers = init.headers as Record<string, string>;
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(headers['app-id']).toBe('app-id');
    expect(headers['app-secret']).toBe('app-secret');
    expect(body.remote_id).toBe('order-1');
    expect(body.amount).toBe(0.99);
  });

  it('acepta la respuesta real de create_invoice que solo trae transaction_uuid', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ transaction_uuid: 'tx-real' }), {
        status: 201,
      }),
    );
    const client = new HttpQvaPayClient(config, logger);

    const result = await client.createInvoice(input);

    expect(result).toEqual({
      transactionUuid: 'tx-real',
      payUrl: 'https://www.qvapay.com/pay/tx-real',
    });
    expect(result).not.toHaveProperty('status');
  });

  it('still accepts the legacy pay_url field', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({ transaction_uuid: 'tx-2', pay_url: 'https://pay/2' }),
        { status: 201 },
      ),
    );
    const client = new HttpQvaPayClient(config, logger);

    await expect(client.createInvoice(input)).resolves.toEqual({
      transactionUuid: 'tx-2',
      payUrl: 'https://pay/2',
    });
  });

  it('accepts test-mode invoices without a url and derives the pay URL', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          transaction_uuid: 'tx-test',
          status: 'paid',
          test: true,
          reference: 'TEST-abc',
        }),
        { status: 200 },
      ),
    );
    const client = new HttpQvaPayClient(config, logger);

    await expect(client.createInvoice(input)).resolves.toEqual({
      transactionUuid: 'tx-test',
      payUrl: 'https://www.qvapay.com/pay/tx-test',
      status: 'paid',
    });
  });

  it('normalizes a nested transaction response with numeric amount', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          transaction: {
            uuid: 'tx-1',
            remote_id: 'order-1',
            amount: 25,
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
      amount: '25',
      status: 'paid',
    });
  });

  it('normalizes a decimal numeric amount without losing cents', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          transaction: {
            uuid: 'tx-3',
            remote_id: 'order-3',
            amount: 0.15,
            status: 'pending',
          },
        }),
        { status: 200 },
      ),
    );
    const client = new HttpQvaPayClient(config, logger);

    await expect(client.getTransaction('tx-3')).resolves.toMatchObject({
      amount: '0.15',
      status: 'pending',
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

  it('does not log provider body fragments when the JSON is invalid', async () => {
    fetchMock.mockResolvedValue(
      new Response('SENTINEL-SECRET', { status: 200 }),
    );
    const event = jest.fn();
    const client = new HttpQvaPayClient(config, { event } as never);

    await expect(client.getTransaction('tx-1')).rejects.toMatchObject({
      kind: 'invalid_response',
    });

    const calls = event.mock.calls as Array<
      [string, string, Record<string, unknown>?]
    >;
    const responseCall = calls.find(
      (call) => call[1] === 'qvapay.get_transaction.response',
    );
    expect(responseCall).toBeDefined();
    expect(responseCall?.[2]).not.toHaveProperty('prefix');
    expect(JSON.stringify(calls)).not.toContain('SENTINEL-SECRET');
  });
});
