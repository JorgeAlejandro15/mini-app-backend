import { Injectable } from '@nestjs/common';
import { AppConfigService } from '../../common/config/app-config.service';
import { Clock } from '../../common/clock/clock';

export interface HealthCheck {
  status: 'ok' | 'degraded' | 'not_configured' | 'configured';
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
    private readonly config: AppConfigService,
    private readonly clock: Clock,
  ) {}

  check(): HealthResponse {
    return {
      status: 'ok',
      timestamp: this.clock.now().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
      checks: {
        redis: { status: 'not_configured' },
        catalogStorage: { status: 'not_configured' },
        payments: {
          status: this.config.value.qvapay.configured
            ? 'configured'
            : 'not_configured',
        },
      },
    };
  }
}
