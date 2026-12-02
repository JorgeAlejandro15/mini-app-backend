import { Injectable } from '@nestjs/common';
import { Clock } from '../../common/clock/clock';
import { AppConfigService } from '../../common/config/app-config.service';
import { AppLogger } from '../../common/logging/app-logger.service';
import { UpstashStatsPort, UpstashUsage } from './upstash-stats.port';

const REQUEST_TIMEOUT_MS = 3000;

const toSafeNonNegativeInt = (value: unknown): number | null => {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
  }
  return null;
};

@Injectable()
export class UpstashStatsClient implements UpstashStatsPort {
  constructor(
    private readonly config: AppConfigService,
    private readonly clock: Clock,
    private readonly logger: AppLogger,
  ) {}

  async fetch(): Promise<UpstashUsage> {
    const quota = this.config.value.redis.quota;
    if (!quota.enabled || !quota.email || !quota.apiKey || !quota.databaseId) {
      throw new Error('Upstash stats are not configured');
    }

    const url = `${quota.apiBaseUrl.replace(/\/+$/, '')}/redis/stats/${encodeURIComponent(quota.databaseId)}`;
    let response: Response;
    try {
      response = await globalThis.fetch(url, {
        method: 'GET',
        headers: {
          Authorization: `Basic ${Buffer.from(
            `${quota.email}:${quota.apiKey}`,
          ).toString('base64')}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      this.logger.event(
        'warn',
        'upstash.stats.failure',
        {
          outcome: 'failure',
          errorName: error instanceof Error ? error.name : 'UnknownError',
        },
        'REDIS',
      );
      throw error;
    }

    if (!response.ok) {
      this.logger.event(
        'warn',
        'upstash.stats.failure',
        { outcome: 'failure', httpStatus: response.status },
        'REDIS',
      );
      throw new Error('Upstash stats request failed');
    }

    let json: Record<string, unknown>;
    try {
      json = (await response.json()) as Record<string, unknown>;
    } catch (error) {
      this.logger.event(
        'warn',
        'upstash.stats.failure',
        {
          outcome: 'failure',
          httpStatus: response.status,
          errorName: error instanceof Error ? error.name : 'UnknownError',
        },
        'REDIS',
      );
      throw new Error('Invalid Upstash stats response');
    }

    const commands = toSafeNonNegativeInt(json.total_monthly_requests);
    const bandwidth = toSafeNonNegativeInt(json.total_monthly_bandwidth);
    const storage = toSafeNonNegativeInt(json.current_storage);
    if (commands === null || bandwidth === null || storage === null) {
      this.logger.event(
        'warn',
        'upstash.stats.failure',
        {
          outcome: 'failure',
          httpStatus: response.status,
          reason: 'invalid_fields',
        },
        'REDIS',
      );
      throw new Error('Invalid Upstash stats response');
    }

    return {
      commandsThisMonth: commands,
      bandwidthBytesThisMonth: bandwidth,
      storageBytes: storage,
      checkedAt: this.clock.now().toISOString(),
    };
  }
}
