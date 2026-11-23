import { JwtService } from '@nestjs/jwt';
import { AppConfigService } from '../../common/config/app-config.service';
import { loadConfiguration } from '../../common/config/app.config';
import { AppError } from '../../common/errors/app-error';
import { PaymentOrder } from './payment-order';
import { PermissionService } from './permission.service';

class FakeClock {
  constructor(private current: Date) {}

  now(): Date {
    return this.current;
  }

  setNow(value: Date): void {
    this.current = value;
  }
}

const expectCode = (fn: () => unknown, code: string): void => {
  try {
    fn();
    throw new Error(`Expected ${code}`);
  } catch (error) {
    expect((error as AppError).code).toBe(code);
  }
};

describe('PermissionService', () => {
  const secret = 'x'.repeat(32);
  const baseOrder: PaymentOrder = {
    orderId: '11111111-1111-4111-8111-111111111111',
    productId: 'calculator',
    amountCents: 19,
    currency: 'USD',
    grants: [{ type: 'calculator:session', ttlMinutes: 60 }],
    status: 'paid',
    createdAt: '2026-01-01T00:00:00.000Z',
    invoiceExpiresAt: '2026-01-01T00:15:00.000Z',
    paidAt: '2026-01-01T00:00:00.000Z',
  };

  const makeService = (overrides: Record<string, unknown> = {}) => {
    const values = loadConfiguration({
      NODE_ENV: 'test',
      PERMISSION_SECRET: secret,
      ...overrides,
    });
    const config = { value: values } as AppConfigService;
    const clock = new FakeClock(new Date('2026-01-01T00:00:00.000Z'));
    const jwt = new JwtService({
      secret,
      signOptions: { algorithm: 'HS256' },
    });
    return {
      service: new PermissionService(config, jwt, clock),
      clock,
    };
  };

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('issues a calculator grant valid for 60 minutes from paidAt', () => {
    const { service } = makeService();
    const { token, grants } = service.issue(
      baseOrder,
      new Date('2026-01-01T00:00:00.000Z'),
    );

    expect(grants[0].expiresAt).toBe('2026-01-01T01:00:00.000Z');
    expect(service.verify(token).jti).toBe(baseOrder.orderId);
    expect(service.verify(token).aud).toBe('qvatools-permission');
  });

  it('rejects a malformed token and an expired token', () => {
    const { service } = makeService();
    const { token } = service.issue(
      baseOrder,
      new Date('2026-01-01T00:00:00.000Z'),
    );

    expectCode(() => service.verify('a.b.c'), 'PERMISSION_INVALID');
    jest.setSystemTime(new Date('2026-01-01T02:00:00.000Z'));
    expectCode(() => service.verify(token), 'PERMISSION_EXPIRED');
  });

  it('requireGrant rejects a missing grant', () => {
    const { service } = makeService();
    const { token } = service.issue(
      baseOrder,
      new Date('2026-01-01T00:00:00.000Z'),
    );

    expectCode(
      () => service.requireGrant(token, 'catalog:publish'),
      'PERMISSION_REQUIRED',
    );
  });

  it('requireGrant rejects an expired grant while the JWT is still valid', () => {
    const { service, clock } = makeService({
      PERMISSION_CATALOG_TTL_MINUTES: '60',
      PERMISSION_QUOTES_TTL_MINUTES: '10080',
    });
    const order: PaymentOrder = {
      ...baseOrder,
      productId: 'entrepreneur-pack',
      grants: [
        {
          type: 'catalog:publish',
          days: 30,
          ttlMinutes: 60,
          publishBeforeDays: 1,
        },
        { type: 'quotes', quantity: 5, ttlMinutes: 10080 },
      ],
    };
    const { token } = service.issue(
      order,
      new Date('2026-01-01T00:00:00.000Z'),
    );
    clock.setNow(new Date('2026-01-01T02:00:00.000Z'));

    expectCode(
      () => service.requireGrant(token, 'catalog:publish'),
      'PERMISSION_EXPIRED',
    );
  });
});
