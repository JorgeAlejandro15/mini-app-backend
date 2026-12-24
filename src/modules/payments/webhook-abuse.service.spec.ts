import { AppConfigService } from '../../common/config/app-config.service';
import { loadConfiguration } from '../../common/config/app.config';
import { WebhookAbuseService } from './webhook-abuse.service';

class FakeClock {
  constructor(private current: Date) {}

  now(): Date {
    return this.current;
  }

  advanceSeconds(seconds: number): void {
    this.current = new Date(this.current.getTime() + seconds * 1000);
  }
}

const configOf = (overrides: Record<string, unknown> = {}) =>
  ({
    value: loadConfiguration({ NODE_ENV: 'test', ...overrides }),
  }) as AppConfigService;

const serviceOf = (clock: FakeClock, overrides?: Record<string, unknown>) =>
  new WebhookAbuseService(configOf(overrides), {
    now: () => clock.now(),
  });

describe('WebhookAbuseService', () => {
  it('permite ráfagas legítimas mayores de 5 por minuto con los valores por defecto', () => {
    const service = serviceOf(new FakeClock(new Date('2026-01-01T00:00:00Z')));

    const result = Array.from({ length: 6 }, () =>
      service.checkRequest('1.1.1.1'),
    );

    expect(result.every((item) => item.allowed)).toBe(true);
  });

  it('bloquea al superar el límite por IP y calcula Retry-After', () => {
    const clock = new FakeClock(new Date('2026-01-01T00:00:00Z'));
    const service = serviceOf(clock, {
      WEBHOOK_RATE_LIMIT_PER_IP: '2',
      WEBHOOK_RATE_WINDOW_SECONDS: '60',
    });

    expect(service.checkRequest('1.1.1.1').allowed).toBe(true);
    expect(service.checkRequest('1.1.1.1').allowed).toBe(true);
    expect(service.checkRequest('1.1.1.1')).toEqual({
      allowed: false,
      retryAfterSeconds: 60,
    });
    clock.advanceSeconds(60);
    expect(service.checkRequest('1.1.1.1').allowed).toBe(true);
  });

  it('comparte un límite global entre IPs distintas', () => {
    const service = serviceOf(new FakeClock(new Date('2026-01-01T00:00:00Z')), {
      WEBHOOK_RATE_LIMIT_GLOBAL: '2',
    });

    expect(service.checkRequest('1.1.1.1').allowed).toBe(true);
    expect(service.checkRequest('2.2.2.2').allowed).toBe(true);
    expect(service.checkRequest('3.3.3.3').allowed).toBe(false);
  });

  it('acota el mapa de IPs y limpia ventanas vencidas', () => {
    const clock = new FakeClock(new Date('2026-01-01T00:00:00Z'));
    const service = serviceOf(clock, { WEBHOOK_MAX_TRACKED_IPS: '16' });

    for (let i = 0; i < 50; i += 1) {
      service.checkRequest(`10.0.0.${i}`);
    }
    expect(service.trackedIpCount()).toBeLessThanOrEqual(16);

    clock.advanceSeconds(60);
    for (let i = 50; i < 100; i += 1) {
      service.checkRequest(`10.0.0.${i}`);
    }
    expect(service.trackedIpCount()).toBeLessThanOrEqual(16);
  });

  it('limita la concurrencia y libera slots sin bajar de cero', () => {
    const service = serviceOf(new FakeClock(new Date('2026-01-01T00:00:00Z')), {
      WEBHOOK_MAX_CONCURRENT: '2',
    });

    expect(service.tryAcquireSlot()).toBe(true);
    expect(service.tryAcquireSlot()).toBe(true);
    expect(service.tryAcquireSlot()).toBe(false);
    service.releaseSlot();
    service.releaseSlot();
    service.releaseSlot();
    expect(service.tryAcquireSlot()).toBe(true);
    service.releaseSlot();
    expect(service.tryAcquireSlot()).toBe(true);
    service.releaseSlot();
    expect(service.tryAcquireSlot()).toBe(true);
    service.releaseSlot();
  });
});
