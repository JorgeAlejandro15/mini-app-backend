import { Inject, Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error';
import type { KeyValueStore } from '../../infrastructure/redis/key-value-store.port';
import { KEY_VALUE_STORE } from '../../infrastructure/redis/key-value-store.port';
import { CreatePaymentResponse, PaymentOrder } from './payment-order';

const DAY_SECONDS = 86_400;
const ORDER_TTL = 7 * DAY_SECONDS;
const IDEMPOTENCY_TTL = 15 * 60;
const LOCK_TTL_MS = 30_000;
const UPDATE_LOCK_ATTEMPTS = 3;
const UPDATE_LOCK_RETRY_MS = 25;
const WEBHOOK_CLAIM_TTL_SECONDS = 10;

export interface GrantConsumptionInput {
  jti: string;
  type: string;
  quantity: number;
  ttlSeconds: number;
  requestId: string;
}

export interface GrantConsumptionResult {
  consumed: boolean;
  remaining: number;
  duplicate?: boolean;
}

export interface IdempotencyRecord {
  orderId: string;
  productId: string;
  response: CreatePaymentResponse;
}

export interface PublishedCatalogRecord {
  slug: string;
  publicUrl: string;
  expiresAt: string;
  catalogHash: string;
}

@Injectable()
export class PaymentStore {
  constructor(@Inject(KEY_VALUE_STORE) private readonly kv: KeyValueStore) {}

  getOrder(orderId: string): Promise<PaymentOrder | null> {
    return this.kv.get<PaymentOrder>(`payment:order:${orderId}`);
  }

  saveOrder(order: PaymentOrder): Promise<void> {
    return this.kv.set(`payment:order:${order.orderId}`, order, ORDER_TTL);
  }

  async updateOrder(
    orderId: string,
    update: (order: PaymentOrder) => PaymentOrder,
  ): Promise<PaymentOrder | null> {
    const lockKey = `payment:order-lock:${orderId}`;
    let token: string | null = null;
    for (let attempt = 0; attempt < UPDATE_LOCK_ATTEMPTS; attempt += 1) {
      token = await this.kv.acquireLock(lockKey, LOCK_TTL_MS);
      if (token) break;
      if (attempt < UPDATE_LOCK_ATTEMPTS - 1) {
        await new Promise((resolve) =>
          setTimeout(resolve, UPDATE_LOCK_RETRY_MS),
        );
      }
    }
    if (!token) {
      throw new AppError('SERVICE_UNAVAILABLE', { retryAfterSeconds: 2 });
    }
    try {
      const current = await this.getOrder(orderId);
      if (!current) return null;
      const updated = update(current);
      const result: PaymentOrder =
        current.status === 'paid' && updated.status !== 'paid'
          ? {
              ...current,
              transactionUuid:
                updated.transactionUuid ?? current.transactionUuid,
            }
          : updated;
      await this.saveOrder(result);
      return result;
    } finally {
      await this.kv.releaseLock(lockKey, token);
    }
  }

  async getOrderByTransaction(
    transactionUuid: string,
  ): Promise<PaymentOrder | null> {
    const orderId = await this.kv.get<string>(`payment:tx:${transactionUuid}`);
    return orderId ? this.getOrder(orderId) : null;
  }

  async bindTransaction(
    transactionUuid: string,
    orderId: string,
  ): Promise<void> {
    const txKey = `payment:tx:${transactionUuid}`;
    const existing = await this.kv.setIfAbsent<string>(
      txKey,
      orderId,
      ORDER_TTL,
    );
    if (existing !== null && existing !== orderId) {
      throw new AppError('PAYMENT_REFERENCE_MISMATCH');
    }

    try {
      const updated = await this.updateOrder(orderId, (current) => {
        if (
          current.transactionUuid &&
          current.transactionUuid !== transactionUuid
        ) {
          throw new AppError('PAYMENT_REFERENCE_MISMATCH');
        }
        return { ...current, transactionUuid };
      });
      if (!updated) throw new AppError('PAYMENT_NOT_FOUND');
    } catch (error) {
      if (existing === null) {
        try {
          const current = await this.getOrder(orderId);
          if (current?.transactionUuid !== transactionUuid) {
            await this.kv.deleteIfValue(txKey, orderId);
          }
        } catch {
          // La limpieza no debe enmascarar el error original.
        }
      }
      throw error;
    }
  }

  async markPaid(orderId: string, paidAt: string): Promise<string> {
    const winner =
      (await this.kv.setIfAbsent<string>(
        `payment:paid:${orderId}`,
        paidAt,
        ORDER_TTL,
      )) ?? paidAt;
    await this.updateOrder(orderId, (order) => ({
      ...order,
      status: 'paid',
      paidAt: winner,
    }));
    return winner;
  }

  getPaidAt(orderId: string): Promise<string | null> {
    return this.kv.get<string>(`payment:paid:${orderId}`);
  }

  getPermission(orderId: string): Promise<string | null> {
    return this.kv.get<string>(`payment:permission:${orderId}`);
  }

  async savePermission(
    orderId: string,
    token: string,
    ttlSeconds = ORDER_TTL,
  ): Promise<string> {
    return (
      (await this.kv.setIfAbsent<string>(
        `payment:permission:${orderId}`,
        token,
        ttlSeconds,
      )) ?? token
    );
  }

  getIdempotency(key: string): Promise<IdempotencyRecord | null> {
    return this.kv.get<IdempotencyRecord>(`payment:idem:${key}`);
  }

  saveIdempotency(key: string, record: IdempotencyRecord): Promise<void> {
    return this.kv.set(`payment:idem:${key}`, record, IDEMPOTENCY_TTL);
  }

  acquireLock(key: string, ttlMs: number): Promise<string | null> {
    return this.kv.acquireLock(key, ttlMs);
  }

  releaseLock(key: string, token: string): Promise<void> {
    return this.kv.releaseLock(key, token);
  }

  async hasWebhookEvent(key: string): Promise<boolean> {
    return this.kv.exists(`webhook:${key}`);
  }

  markWebhookEvent(key: string): Promise<void> {
    return this.kv.set(`webhook:${key}`, '1', ORDER_TTL);
  }

  async claimWebhookEvent(key: string, claim: string): Promise<boolean> {
    const existing = await this.kv.setIfAbsent<string>(
      `webhook:claim:${key}`,
      claim,
      WEBHOOK_CLAIM_TTL_SECONDS,
    );
    return existing === null;
  }

  releaseWebhookClaim(key: string, claim: string): Promise<void> {
    return this.kv.deleteIfValue(`webhook:claim:${key}`, claim);
  }

  getPublishedCatalog(jti: string): Promise<PublishedCatalogRecord | null> {
    return this.kv.get<PublishedCatalogRecord>(`permission:${jti}:published`);
  }

  async savePublishedCatalog(
    jti: string,
    record: PublishedCatalogRecord,
    ttlSeconds: number,
  ): Promise<{ record: PublishedCatalogRecord; created: boolean }> {
    const existing = await this.kv.setIfAbsent<PublishedCatalogRecord>(
      `permission:${jti}:published`,
      record,
      ttlSeconds,
    );
    return existing === null
      ? { record, created: true }
      : { record: existing, created: false };
  }

  async consumeGrant(
    input: GrantConsumptionInput,
  ): Promise<GrantConsumptionResult> {
    const idemKey = `grant:consume:${input.jti}:${input.type}:${input.requestId}`;
    const usageKey = `grant:usage:${input.jti}:${input.type}`;
    const lockKey = `grant:lock:${input.jti}:${input.type}`;
    const token = await this.kv.acquireLock(lockKey, LOCK_TTL_MS);
    if (!token)
      throw new AppError('REQUEST_IN_PROGRESS', { retryAfterSeconds: 2 });

    try {
      const previous = await this.kv.get<GrantConsumptionResult>(idemKey);
      if (previous) return { ...previous, duplicate: true };

      const used = (await this.kv.get<number>(usageKey)) ?? 0;
      if (used >= input.quantity) return { consumed: false, remaining: 0 };

      const remaining = input.quantity - used - 1;
      await this.kv.set(usageKey, used + 1, input.ttlSeconds);
      const result: GrantConsumptionResult = { consumed: true, remaining };
      await this.kv.set(idemKey, result, input.ttlSeconds + 60);
      return result;
    } finally {
      await this.kv.releaseLock(lockKey, token);
    }
  }
}
