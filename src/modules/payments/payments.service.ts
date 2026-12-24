import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import * as ConfigNS from '../../common/config/app-config.service';
import * as ClockNS from '../../common/clock/clock';
import * as LoggerNS from '../../common/logging/app-logger.service';
import { AppError } from '../../common/errors/app-error';
import { formatCents, parseMoneyToCents } from '../../common/utils/money';
import { QVAPAY_CLIENT } from '../../infrastructure/qvapay/qvapay-client.port';
import type { QvaPayClient } from '../../infrastructure/qvapay/qvapay-client.port';
import type { QvaPayTransaction } from '../../infrastructure/qvapay/qvapay.types';
import { QvaPayError } from '../../infrastructure/qvapay/qvapay.errors';
import {
  STORAGE_CAPACITY,
  type StorageCapacityPort,
} from '../../infrastructure/storage/storage-capacity.port';
import {
  REDIS_CAPACITY,
  type RedisCapacityPort,
} from '../../infrastructure/redis/redis-capacity.port';
import { CATALOG_MAX_BYTES } from '../../common/constants/limits';
import { requiresCatalogStorage } from '../products/product.types';
import * as ProductsNS from '../products/products.service';
import * as PermissionNS from './permission.service';
import * as StoreNS from './payment.store';
import { CreatePaymentResponse, PaymentOrder } from './payment-order';
import { ProductId } from '../products/product.types';
import { PermissionGrant } from './permission.types';
import { ConsumeGrantDto } from './dto/consume-grant.dto';
import { CreatePaymentDto } from './dto/create-payment.dto';
import { VerifyPaymentDto } from './dto/verify-payment.dto';
import { WebhookDto } from './dto/webhook.dto';

export type { CreatePaymentResponse } from './payment-order';

export interface WebhookResponse {
  received: true;
  duplicate?: true;
  ignored?: true;
}

export interface VerifyPaymentResponse {
  orderId: string;
  productId: ProductId;
  status: 'paid';
  permission: string;
  permissionExpiresAt: string;
  grants: PermissionGrant[];
}

export interface VerifiedPermissionResponse {
  orderId: string;
  productId: ProductId;
  permissionExpiresAt: string;
  grants: PermissionGrant[];
}

export interface ConsumeGrantResponse {
  orderId: string;
  productId: ProductId;
  grantType: 'quotes';
  consumed: true;
  remaining: number;
  expiresAt: string;
  duplicate?: boolean;
}

@Injectable()
export class PaymentsService {
  constructor(
    private readonly store: StoreNS.PaymentStore,
    private readonly products: ProductsNS.ProductsService,
    @Inject(QVAPAY_CLIENT) private readonly qvapay: QvaPayClient,
    private readonly config: ConfigNS.AppConfigService,
    private readonly clock: ClockNS.Clock,
    private readonly logger: LoggerNS.AppLogger,
    private readonly permissions: PermissionNS.PermissionService,
    @Inject(STORAGE_CAPACITY) private readonly capacity: StorageCapacityPort,
    @Inject(REDIS_CAPACITY)
    private readonly redisCapacity: RedisCapacityPort,
  ) {}

  async create(
    dto: CreatePaymentDto,
    idempotencyKey?: string,
  ): Promise<CreatePaymentResponse> {
    const product = this.products.getById(dto.productId);
    let lockToken: string | null = null;

    try {
      if (idempotencyKey) {
        try {
          lockToken = await this.store.acquireLock(
            `payment:idem-lock:${idempotencyKey}`,
            30_000,
          );
        } catch {
          throw this.redisUnavailable();
        }
        if (!lockToken) {
          throw new AppError('REQUEST_IN_PROGRESS', { retryAfterSeconds: 2 });
        }
        let cached: StoreNS.IdempotencyRecord | null = null;
        try {
          cached = await this.store.getIdempotency(idempotencyKey);
        } catch {
          throw this.redisUnavailable();
        }
        if (cached) {
          if (cached.productId !== dto.productId) {
            throw new AppError('IDEMPOTENCY_KEY_REUSED');
          }
          let refreshed: PaymentOrder | null;
          try {
            refreshed = await this.store.getOrder(cached.orderId);
          } catch {
            throw this.redisUnavailable();
          }
          return {
            ...cached.response,
            status:
              refreshed?.status === 'paid' || refreshed?.paidAt !== undefined
                ? 'paid'
                : cached.response.status,
          };
        }
      }

      await this.redisCapacity.assertCanRun(
        this.config.value.redis.quota.orderCommandReserve,
      );

      if (requiresCatalogStorage(product)) {
        await this.capacity.assertCanStore(CATALOG_MAX_BYTES);
      }

      const now = this.clock.now();
      const orderId = randomUUID();
      const invoiceExpiresAt = new Date(
        now.getTime() + this.config.value.qvapay.invoiceTtlMinutes * 60_000,
      ).toISOString();
      const order: PaymentOrder = {
        orderId,
        productId: product.id,
        amountCents: product.priceCents,
        currency: 'USD',
        grants: product.grants,
        status: 'creating',
        createdAt: now.toISOString(),
        invoiceExpiresAt,
      };

      try {
        await this.store.saveOrder(order);
      } catch {
        throw new AppError('SERVICE_UNAVAILABLE', {
          message: 'No pudimos iniciar el pago. Inténtalo de nuevo.',
        });
      }

      let transactionUuid: string;
      let payUrl: string;
      let invoiceStatus: 'paid' | 'pending' = 'pending';
      try {
        const invoice = await this.qvapay.createInvoice({
          amount: formatCents(order.amountCents),
          description: product.name,
          remoteId: orderId,
          expireAt: invoiceExpiresAt,
          webhook: this.config.value.qvapay.webhookUrl,
        });
        transactionUuid = invoice.transactionUuid;
        payUrl = invoice.payUrl;
        invoiceStatus = invoice.status === 'paid' ? 'paid' : 'pending';
      } catch (error) {
        if (error instanceof AppError) throw error;
        await this.markFailed(orderId);
        throw this.mapQvaPayError(error);
      }

      let stored: PaymentOrder | null;
      try {
        await this.store.bindTransaction(transactionUuid, orderId);
        await this.store.updateOrder(orderId, (current) =>
          current.status === 'creating' && !current.paidAt
            ? { ...current, status: 'pending' }
            : current,
        );
        stored = await this.store.getOrder(orderId);
      } catch {
        throw new AppError('SERVICE_UNAVAILABLE', {
          message: 'No pudimos registrar la factura. Inténtalo de nuevo.',
        });
      }

      const response: CreatePaymentResponse = {
        orderId,
        transactionUuid,
        amount: formatCents(order.amountCents),
        amountCents: order.amountCents,
        currency: 'USD',
        expiresAt: invoiceExpiresAt,
        payUrl,
        status:
          stored?.status === 'paid' ||
          stored?.paidAt !== undefined ||
          invoiceStatus === 'paid'
            ? 'paid'
            : 'pending',
      };

      if (idempotencyKey) {
        try {
          await this.store.saveIdempotency(idempotencyKey, {
            orderId,
            productId: product.id,
            response,
          });
        } catch {
          throw new AppError('SERVICE_UNAVAILABLE');
        }
      }

      this.logger.event('info', 'payment.create.success', {
        orderId,
        productId: product.id,
        amountCents: order.amountCents,
        currency: 'USD',
      });
      return response;
    } catch (error) {
      this.logger.event('error', 'payment.create.failure', {
        productId: dto.productId,
        errorCode: error instanceof AppError ? error.code : 'INTERNAL_ERROR',
      });
      throw error;
    } finally {
      if (lockToken) {
        try {
          await this.store.releaseLock(
            `payment:idem-lock:${idempotencyKey}`,
            lockToken,
          );
        } catch {
          this.logger.event(
            'warn',
            'payment.idempotency.lock_release_failure',
            {
              errorCode: 'SERVICE_UNAVAILABLE',
            },
          );
        }
      }
    }
  }

  async verify(dto: VerifyPaymentDto): Promise<VerifyPaymentResponse> {
    try {
      return await this.verifyInner(dto);
    } catch (error) {
      if (error instanceof AppError) throw error;
      this.logger.event('error', 'payment.verify.redis_failure', {
        errorName: error instanceof Error ? error.name : 'UnknownError',
      });
      throw new AppError('SERVICE_UNAVAILABLE', {
        retryAfterSeconds: 300,
      });
    }
  }

  private async verifyInner(
    dto: VerifyPaymentDto,
  ): Promise<VerifyPaymentResponse> {
    const order = await this.store.getOrder(dto.orderId);
    if (!order) throw new AppError('PAYMENT_NOT_FOUND');
    if (order.transactionUuid !== dto.transactionUuid) {
      throw new AppError('PAYMENT_REFERENCE_MISMATCH');
    }

    if (order.paidAt) {
      if (
        order.permissionExpiresAt &&
        Date.parse(order.permissionExpiresAt) <= this.clock.now().getTime()
      ) {
        throw new AppError('PERMISSION_EXPIRED');
      }
      const issued = this.permissions.issue(order, new Date(order.paidAt));
      const saved = await this.store.getPermission(order.orderId);
      const permission =
        saved ?? (await this.store.savePermission(order.orderId, issued.token));
      return this.toVerifyResponse(order, permission, issued.grants);
    }

    let transaction: QvaPayTransaction;
    try {
      transaction = await this.qvapay.getTransaction(order.transactionUuid);
    } catch (error) {
      throw this.mapVerifyError(error);
    }

    if (
      transaction.uuid !== order.transactionUuid ||
      transaction.remoteId !== order.orderId
    ) {
      throw new AppError('PAYMENT_REFERENCE_MISMATCH');
    }

    let amountCents: number;
    try {
      amountCents = parseMoneyToCents(transaction.amount);
    } catch {
      throw new AppError('PAYMENT_AMOUNT_MISMATCH');
    }
    if (amountCents !== order.amountCents)
      throw new AppError('PAYMENT_AMOUNT_MISMATCH');

    if (transaction.status === 'paid') {
      const paidAt = await this.store.markPaid(
        order.orderId,
        this.clock.now().toISOString(),
      );
      const issued = this.permissions.issue(order, new Date(paidAt));
      const permission = await this.store.savePermission(
        order.orderId,
        issued.token,
      );
      await this.store.updateOrder(order.orderId, (current) => ({
        ...current,
        status: 'paid',
        paidAt,
        permissionExpiresAt: this.maxExpiry(issued.grants),
      }));
      this.logger.event('info', 'payment.verify.success', {
        orderId: order.orderId,
        productId: order.productId,
      });
      return this.toVerifyResponse(order, permission, issued.grants);
    }

    if (transaction.status === 'pending') {
      if (Date.parse(order.invoiceExpiresAt) <= this.clock.now().getTime()) {
        throw new AppError('PAYMENT_EXPIRED');
      }
      throw new AppError('PAYMENT_PENDING', { retryAfterSeconds: 5 });
    }
    if (transaction.status === 'cancelled')
      throw new AppError('PAYMENT_CANCELLED');
    if (transaction.status === 'failed') throw new AppError('PAYMENT_FAILED');
    throw new AppError('PAYMENT_PROVIDER_ERROR');
  }

  verifyPermission(token: string): VerifiedPermissionResponse {
    const payload = this.permissions.verify(token);
    return {
      orderId: payload.jti,
      productId: payload.productId,
      permissionExpiresAt: new Date(payload.exp * 1000).toISOString(),
      grants: payload.grants,
    };
  }

  async consume(dto: ConsumeGrantDto): Promise<ConsumeGrantResponse> {
    try {
      return await this.consumeInner(dto);
    } catch (error) {
      if (error instanceof AppError) throw error;
      this.logger.event('error', 'payment.consume.redis_failure', {
        errorName: error instanceof Error ? error.name : 'UnknownError',
      });
      throw new AppError('SERVICE_UNAVAILABLE', {
        retryAfterSeconds: 300,
      });
    }
  }

  private async consumeInner(
    dto: ConsumeGrantDto,
  ): Promise<ConsumeGrantResponse> {
    const payload = this.permissions.verify(dto.permission);
    const grant = payload.grants.find(
      (candidate) => candidate.type === dto.grantType,
    );
    if (!grant || grant.quantity === undefined) {
      throw new AppError('PERMISSION_REQUIRED');
    }

    const now = this.clock.now();
    const expiresAtMs = Date.parse(grant.expiresAt);
    if (expiresAtMs <= now.getTime()) {
      throw new AppError('PERMISSION_EXPIRED');
    }
    const ttlSeconds = Math.max(
      1,
      Math.ceil((expiresAtMs - now.getTime()) / 1000),
    );

    const result = await this.store.consumeGrant({
      jti: payload.jti,
      type: dto.grantType,
      quantity: grant.quantity,
      ttlSeconds,
      requestId: dto.requestId,
    });
    if (!result.consumed) throw new AppError('GRANT_EXHAUSTED');

    return {
      orderId: payload.jti,
      productId: payload.productId,
      grantType: dto.grantType,
      consumed: true,
      remaining: result.remaining,
      expiresAt: grant.expiresAt,
      ...(result.duplicate ? { duplicate: true } : {}),
    };
  }

  async handleWebhook(dto: WebhookDto): Promise<WebhookResponse> {
    try {
      let order = await this.store.getOrderByTransaction(dto.transaction_uuid);
      const foundByRemote = !order && Boolean(dto.remote_id);
      if (!order && dto.remote_id)
        order = await this.store.getOrder(dto.remote_id);
      if (!order) return { received: true, ignored: true };

      if (foundByRemote) {
        if (
          order.transactionUuid &&
          order.transactionUuid !== dto.transaction_uuid
        ) {
          throw new AppError('PAYMENT_REFERENCE_MISMATCH');
        }
        await this.store.bindTransaction(dto.transaction_uuid, order.orderId);
      }
      if (dto.remote_id && dto.remote_id !== order.orderId) {
        throw new AppError('PAYMENT_REFERENCE_MISMATCH');
      }

      let amountCents: number;
      try {
        amountCents = parseMoneyToCents(dto.amount);
      } catch {
        throw new AppError('PAYMENT_AMOUNT_MISMATCH');
      }
      if (amountCents !== order.amountCents)
        throw new AppError('PAYMENT_AMOUNT_MISMATCH');

      const key = `${dto.transaction_uuid}:${dto.status}:${dto.updated_at}`;
      if (await this.store.hasWebhookEvent(key)) {
        return { received: true, duplicate: true };
      }

      const claim = randomUUID();
      if (!(await this.store.claimWebhookEvent(key, claim))) {
        if (await this.store.hasWebhookEvent(key)) {
          return { received: true, duplicate: true };
        }
        throw new AppError('SERVICE_UNAVAILABLE', { retryAfterSeconds: 5 });
      }

      try {
        if (dto.status === 'paid') {
          // updated_at is provider-controlled; expiry starts at server time, as in verifyInner.
          const paidAt = await this.store.markPaid(
            order.orderId,
            this.clock.now().toISOString(),
          );
          const issued = this.permissions.issue(order, new Date(paidAt));
          try {
            await this.store.savePermission(order.orderId, issued.token);
          } catch {
            throw new AppError('SERVICE_UNAVAILABLE', {
              retryAfterSeconds: 5,
            });
          }
          await this.store.updateOrder(order.orderId, (current) => ({
            ...current,
            status: 'paid',
            paidAt,
            permissionExpiresAt: this.maxExpiry(issued.grants),
          }));
          await this.store.markWebhookEvent(key);
          this.logger.event('info', 'payment.webhook.processed', {
            orderId: order.orderId,
            productId: order.productId,
          });
          return { received: true };
        }

        if (dto.status === 'cancelled' || dto.status === 'failed') {
          await this.store.updateOrder(order.orderId, (current) =>
            current.status === 'paid'
              ? current
              : { ...current, status: dto.status as 'cancelled' | 'failed' },
          );
        } else if (dto.status === 'pending') {
          await this.store.updateOrder(order.orderId, (current) =>
            current.status === 'paid' ? current : current,
          );
        } else {
          return { received: true, ignored: true };
        }

        await this.store.markWebhookEvent(key);
        return { received: true };
      } catch (error) {
        if (error instanceof AppError) {
          if (error.code === 'SERVICE_UNAVAILABLE') {
            throw new AppError('SERVICE_UNAVAILABLE', {
              retryAfterSeconds: 5,
            });
          }
          throw error;
        }
        throw new AppError('SERVICE_UNAVAILABLE', { retryAfterSeconds: 5 });
      } finally {
        try {
          await this.store.releaseWebhookClaim(key, claim);
        } catch {
          // El TTL del claim (10 s) limpia cualquier fallo de liberación.
        }
      }
    } catch (error) {
      if (error instanceof AppError) {
        if (
          error.code === 'SERVICE_UNAVAILABLE' &&
          error.retryAfterSeconds === undefined
        ) {
          throw new AppError('SERVICE_UNAVAILABLE', {
            retryAfterSeconds: 5,
          });
        }
        throw error;
      }
      throw new AppError('SERVICE_UNAVAILABLE', { retryAfterSeconds: 5 });
    }
  }

  private toVerifyResponse(
    order: PaymentOrder,
    permission: string,
    grants: PermissionGrant[],
  ): VerifyPaymentResponse {
    return {
      orderId: order.orderId,
      productId: order.productId,
      status: 'paid',
      permission,
      permissionExpiresAt: this.maxExpiry(grants),
      grants,
    };
  }

  private maxExpiry(grants: PermissionGrant[]): string {
    return grants.reduce(
      (max, grant) => (grant.expiresAt > max ? grant.expiresAt : max),
      grants[0].expiresAt,
    );
  }

  private mapVerifyError(error: unknown): AppError {
    if (error instanceof AppError) return error;
    if (error instanceof QvaPayError && error.httpStatus === 404) {
      return new AppError('PAYMENT_NOT_FOUND');
    }
    return new AppError('PAYMENT_PROVIDER_ERROR');
  }

  private async markFailed(orderId: string): Promise<void> {
    if (await this.store.getPaidAt(orderId)) return;
    await this.store.updateOrder(orderId, (order) =>
      order.status === 'paid' ? order : { ...order, status: 'failed' },
    );
  }

  private redisUnavailable(): AppError {
    return new AppError('REDIS_CAPACITY_UNAVAILABLE', {
      retryAfterSeconds: 300,
    });
  }

  private mapQvaPayError(error: unknown): AppError {
    const message =
      'No pudimos crear la factura con QvaPay. Inténtalo de nuevo.';
    if (error instanceof QvaPayError) {
      if (error.kind === 'timeout') {
        return new AppError('PAYMENT_PROVIDER_ERROR', {
          statusCode: 504,
          message,
        });
      }
      if (error.httpStatus === 429) {
        return new AppError('PAYMENT_PROVIDER_ERROR', {
          statusCode: 503,
          message,
          retryAfterSeconds: error.retryAfterSeconds ?? 60,
        });
      }
    }
    return new AppError('PAYMENT_PROVIDER_ERROR', { statusCode: 502, message });
  }
}
