import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import * as ConfigNS from '../../common/config/app-config.service';
import * as ClockNS from '../../common/clock/clock';
import * as LoggerNS from '../../common/logging/app-logger.service';
import { AppError } from '../../common/errors/app-error';
import { formatCents } from '../../common/utils/money';
import { QVAPAY_CLIENT } from '../../infrastructure/qvapay/qvapay-client.port';
import type { QvaPayClient } from '../../infrastructure/qvapay/qvapay-client.port';
import { QvaPayError } from '../../infrastructure/qvapay/qvapay.errors';
import * as ProductsNS from '../products/products.service';
import * as StoreNS from './payment.store';
import { CreatePaymentResponse, PaymentOrder } from './payment-order';
import { CreatePaymentDto } from './dto/create-payment.dto';

export type { CreatePaymentResponse } from './payment-order';

@Injectable()
export class PaymentsService {
  constructor(
    private readonly store: StoreNS.PaymentStore,
    private readonly products: ProductsNS.ProductsService,
    @Inject(QVAPAY_CLIENT) private readonly qvapay: QvaPayClient,
    private readonly config: ConfigNS.AppConfigService,
    private readonly clock: ClockNS.Clock,
    private readonly logger: LoggerNS.AppLogger,
  ) {}

  async create(
    dto: CreatePaymentDto,
    idempotencyKey?: string,
  ): Promise<CreatePaymentResponse> {
    const product = this.products.getById(dto.productId);
    let lockToken: string | null = null;

    try {
      if (idempotencyKey) {
        lockToken = await this.store.acquireLock(
          `payment:idem-lock:${idempotencyKey}`,
          30_000,
        );
        if (!lockToken) {
          throw new AppError('REQUEST_IN_PROGRESS', { retryAfterSeconds: 2 });
        }
        const cached = await this.store.getIdempotency(idempotencyKey);
        if (cached) {
          if (cached.productId !== dto.productId) {
            throw new AppError('IDEMPOTENCY_KEY_REUSED');
          }
          return cached.response;
        }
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
      } catch (error) {
        if (error instanceof AppError) throw error;
        await this.markFailed(orderId);
        throw this.mapQvaPayError(error);
      }

      try {
        await this.store.bindTransaction(transactionUuid, orderId);
        await this.store.updateOrder(orderId, (current) =>
          current.status === 'creating' && !current.paidAt
            ? { ...current, status: 'pending' }
            : current,
        );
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
        await this.store.releaseLock(
          `payment:idem-lock:${idempotencyKey}`,
          lockToken,
        );
      }
    }
  }

  private async markFailed(orderId: string): Promise<void> {
    if (await this.store.getPaidAt(orderId)) return;
    await this.store.updateOrder(orderId, (order) =>
      order.status === 'paid' ? order : { ...order, status: 'failed' },
    );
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
