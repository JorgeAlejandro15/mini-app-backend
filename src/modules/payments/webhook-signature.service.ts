import { createHmac, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import * as ConfigNS from '../../common/config/app-config.service';
import * as ClockNS from '../../common/clock/clock';
import { AppError } from '../../common/errors/app-error';

@Injectable()
export class WebhookSignatureService {
  constructor(
    private readonly config: ConfigNS.AppConfigService,
    private readonly clock: ClockNS.Clock,
  ) {}

  verify(rawBody: Buffer, signature?: string, timestamp?: string): void {
    const secret = this.config.value.qvapay.appSecret;
    if (!secret) throw new AppError('PAYMENTS_NOT_CONFIGURED');
    if (!signature || !/^sha256=[0-9a-f]{64}$/.test(signature)) {
      throw new AppError('INVALID_WEBHOOK_SIGNATURE');
    }
    if (!timestamp || !/^\d+$/.test(timestamp)) {
      throw new AppError('INVALID_WEBHOOK_SIGNATURE');
    }

    const now = Math.floor(this.clock.now().getTime() / 1000);
    const sentAt = Number(timestamp);
    const tolerance = this.config.value.qvapay.webhookToleranceSeconds;
    if (!Number.isFinite(sentAt) || Math.abs(now - sentAt) > tolerance) {
      throw new AppError('STALE_WEBHOOK');
    }

    const expected = createHmac('sha256', secret).update(rawBody).digest();
    const actual = Buffer.from(signature.slice('sha256='.length), 'hex');
    if (
      actual.length !== expected.length ||
      !timingSafeEqual(actual, expected)
    ) {
      throw new AppError('INVALID_WEBHOOK_SIGNATURE');
    }
  }
}
