import { Injectable } from '@nestjs/common';
import { Clock } from '../../common/clock/clock';
import { AppConfigService } from '../../common/config/app-config.service';

export interface WebhookRateResult {
  allowed: boolean;
  retryAfterSeconds?: number;
}

@Injectable()
export class WebhookAbuseService {
  private readonly ipWindows = new Map<
    string,
    { windowId: number; count: number }
  >();
  private globalWindowId = 0;
  private globalCount = 0;
  private inFlight = 0;

  constructor(
    private readonly config: AppConfigService,
    private readonly clock: Clock,
  ) {}

  checkRequest(ip: string): WebhookRateResult {
    const http = this.config.value.http;
    const nowMs = this.clock.now().getTime();
    const windowMs = http.webhookRateWindowSeconds * 1000;
    const windowId = Math.floor(nowMs / windowMs);
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil(((windowId + 1) * windowMs - nowMs) / 1000),
    );

    if (this.globalWindowId !== windowId) {
      this.globalWindowId = windowId;
      this.globalCount = 0;
    }

    let entry = this.ipWindows.get(ip);
    if (entry && entry.windowId !== windowId) {
      this.ipWindows.delete(ip);
      entry = undefined;
    }

    if (
      (entry?.count ?? 0) >= http.webhookRateLimitPerIp ||
      this.globalCount >= http.webhookRateLimitGlobal
    ) {
      return { allowed: false, retryAfterSeconds };
    }

    if (!entry) {
      if (this.ipWindows.size >= http.webhookMaxTrackedIps) {
        for (const [key, value] of this.ipWindows) {
          if (value.windowId !== windowId) this.ipWindows.delete(key);
        }
        if (this.ipWindows.size >= http.webhookMaxTrackedIps) {
          const oldest = Array.from(this.ipWindows.keys())[0];
          if (oldest !== undefined) this.ipWindows.delete(oldest);
        }
      }
      entry = { windowId, count: 0 };
      this.ipWindows.set(ip, entry);
    }
    entry.count += 1;
    this.globalCount += 1;
    return { allowed: true };
  }

  tryAcquireSlot(): boolean {
    if (this.inFlight >= this.config.value.http.webhookMaxConcurrent) {
      return false;
    }
    this.inFlight += 1;
    return true;
  }

  releaseSlot(): void {
    if (this.inFlight > 0) this.inFlight -= 1;
  }

  reset(): void {
    this.ipWindows.clear();
    this.globalWindowId = 0;
    this.globalCount = 0;
    this.inFlight = 0;
  }

  trackedIpCount(): number {
    return this.ipWindows.size;
  }
}
