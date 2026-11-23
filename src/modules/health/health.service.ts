import { Inject, Injectable } from '@nestjs/common';
import { KEY_VALUE_STORE } from '../../infrastructure/redis/key-value-store.port';
import type { KeyValueStore } from '../../infrastructure/redis/key-value-store.port';
import * as ConfigNS from '../../common/config/app-config.service';
import * as ClockNS from '../../common/clock/clock';

export interface HealthCheck {
  status: 'ok' | 'degraded' | 'not_configured' | 'configured';
  driver?: string;
}

export interface HealthResponse {
  status: 'ok' | 'degraded';
  timestamp: string;
  uptimeSeconds: number;
  checks: {
    redis: HealthCheck;
    catalogStorage: HealthCheck;
    payments: HealthCheck;
  };
}

@Injectable()
export class HealthService {
  constructor(
    private readonly config: ConfigNS.AppConfigService,
    private readonly clock: ClockNS.Clock,
    @Inject(KEY_VALUE_STORE) private readonly store: KeyValueStore,
  ) {}

  async check(): Promise<HealthResponse> {
    const redisOk = await this.pingWithTimeout();
    const driver = this.config.value.redis.url ? 'redis' : 'memory';

    return {
      status: redisOk ? 'ok' : 'degraded',
      timestamp: this.clock.now().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
      checks: {
        redis: { status: redisOk ? 'ok' : 'degraded', driver },
        catalogStorage: { status: 'not_configured' },
        payments: {
          status: this.config.value.qvapay.configured
            ? 'configured'
            : 'not_configured',
        },
      },
    };
  }

  private async pingWithTimeout(): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        this.store.ping(),
        new Promise<void>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error('timeout')), 2000);
        }),
      ]);
      return true;
    } catch {
      return false;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
