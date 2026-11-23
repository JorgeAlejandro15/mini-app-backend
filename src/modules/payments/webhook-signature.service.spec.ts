import { createHmac } from 'node:crypto';
import { AppConfigService } from '../../common/config/app-config.service';
import { loadConfiguration } from '../../common/config/app.config';
import { SystemClock } from '../../common/clock/system-clock';
import { WebhookSignatureService } from './webhook-signature.service';

const secret = 'webhook-secret';
const body = Buffer.from(
  JSON.stringify({ transaction_uuid: 'tx-1', status: 'paid' }),
);
const signature = `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
const config = {
  value: loadConfiguration({
    NODE_ENV: 'test',
    PERMISSION_SECRET: 'x'.repeat(32),
    QVAPAY_APP_SECRET: secret,
  }),
} as AppConfigService;

const expectCode = (fn: () => unknown, code: string): void => {
  try {
    fn();
    throw new Error(`Expected ${code}`);
  } catch (error) {
    expect((error as { code?: string }).code).toBe(code);
  }
};

describe('WebhookSignatureService', () => {
  const service = new WebhookSignatureService(config, new SystemClock());

  it('accepts a valid signature within the timestamp window', () => {
    const now = String(Math.floor(Date.now() / 1000));
    expect(() => service.verify(body, signature, now)).not.toThrow();
  });

  it('rejects invalid, short and altered signatures', () => {
    const now = String(Math.floor(Date.now() / 1000));
    expectCode(
      () => service.verify(body, 'sha256=deadbeef', now),
      'INVALID_WEBHOOK_SIGNATURE',
    );
    expectCode(
      () => service.verify(Buffer.from('alterado'), signature, now),
      'INVALID_WEBHOOK_SIGNATURE',
    );
  });

  it('rejects a stale timestamp', () => {
    const stale = String(Math.floor(Date.now() / 1000) - 301);
    expectCode(() => service.verify(body, signature, stale), 'STALE_WEBHOOK');
  });
});
