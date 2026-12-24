import { ExecutionContext } from '@nestjs/common';
import { firstValueFrom, of, Subject, throwError } from 'rxjs';
import { AppConfigService } from '../../common/config/app-config.service';
import { loadConfiguration } from '../../common/config/app.config';
import { WebhookAbuseService } from './webhook-abuse.service';
import { WebhookConcurrencyInterceptor } from './webhook-concurrency.interceptor';

const config = (maxConcurrent: number) =>
  ({
    value: loadConfiguration({
      NODE_ENV: 'test',
      WEBHOOK_MAX_CONCURRENT: String(maxConcurrent),
    }),
  }) as AppConfigService;

const clock = { now: () => new Date('2026-01-01T00:00:00Z') };
const ctx = {} as ExecutionContext;

describe('WebhookConcurrencyInterceptor', () => {
  it('rechaza con SERVICE_UNAVAILABLE y Retry-After 5 cuando el semáforo está lleno', async () => {
    const abuse = new WebhookAbuseService(config(1), clock);
    const interceptor = new WebhookConcurrencyInterceptor(abuse);
    expect(abuse.tryAcquireSlot()).toBe(true);

    await expect(
      firstValueFrom(interceptor.intercept(ctx, { handle: () => of('ok') })),
    ).rejects.toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
      retryAfterSeconds: 5,
    });
    abuse.releaseSlot();
  });

  it('libera el slot al completar y al fallar el handler', async () => {
    const abuse = new WebhookAbuseService(config(1), clock);
    const interceptor = new WebhookConcurrencyInterceptor(abuse);
    const pending = new Subject<string>();
    const firstResult = firstValueFrom(
      interceptor.intercept(ctx, { handle: () => pending }),
    );

    await expect(
      firstValueFrom(
        interceptor.intercept(ctx, { handle: () => of('second') }),
      ),
    ).rejects.toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
      retryAfterSeconds: 5,
    });

    pending.next('ok');
    pending.complete();
    await expect(firstResult).resolves.toBe('ok');

    await expect(
      firstValueFrom(interceptor.intercept(ctx, { handle: () => of('after') })),
    ).resolves.toBe('after');

    await expect(
      firstValueFrom(
        interceptor.intercept(ctx, {
          handle: () => throwError(() => new Error('boom')),
        }),
      ),
    ).rejects.toThrow('boom');

    await expect(
      firstValueFrom(interceptor.intercept(ctx, { handle: () => of('final') })),
    ).resolves.toBe('final');
  });
});
