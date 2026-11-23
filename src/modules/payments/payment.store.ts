import { Inject, Injectable } from '@nestjs/common';
import { KEY_VALUE_STORE } from '../../infrastructure/redis/key-value-store.port';
import type { KeyValueStore } from '../../infrastructure/redis/key-value-store.port';
import { CreatePaymentResponse, PaymentOrder } from './payment-order';

const DAY_SECONDS = 86_400;
const ORDER_TTL = 7 * DAY_SECONDS;
const IDEMPOTENCY_TTL = 15 * 60;
const LOCK_TTL_MS = 30_000;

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
    const token = await this.kv.acquireLock(lockKey, LOCK_TTL_MS);
    if (!token) return this.getOrder(orderId);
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
    await this.kv.set(`payment:tx:${transactionUuid}`, orderId, ORDER_TTL);
    await this.updateOrder(orderId, (order) => ({ ...order, transactionUuid }));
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
}
