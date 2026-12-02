import { Injectable } from '@nestjs/common';
import type { AppConfigService } from '../../common/config/app-config.service';
import type { AppLogger } from '../../common/logging/app-logger.service';
import { QvaPayClient } from './qvapay-client.port';
import { QvaPayError } from './qvapay.errors';
import {
  CreateInvoiceInput,
  CreatedInvoice,
  QvaPayTransaction,
} from './qvapay.types';

const VALID_STATUSES = ['paid', 'pending', 'cancelled', 'failed'] as const;

@Injectable()
export class HttpQvaPayClient implements QvaPayClient {
  constructor(
    private readonly config: AppConfigService,
    private readonly logger: AppLogger,
  ) {}

  async createInvoice(input: CreateInvoiceInput): Promise<CreatedInvoice> {
    const json = await this.post(
      'create_invoice',
      {
        amount: Number(input.amount),
        description: input.description,
        remote_id: input.remoteId,
        expire_at: input.expireAt,
        ...(input.webhook ? { webhook: input.webhook } : {}),
      },
      'create_invoice',
    );

    const candidate = json as {
      transaction_uuid?: unknown;
      url?: unknown;
      pay_url?: unknown;
      status?: unknown;
    };
    if (typeof candidate.transaction_uuid !== 'string') {
      throw new QvaPayError(
        'invalid_response',
        'Respuesta de QvaPay no válida.',
      );
    }
    const payUrl =
      candidate.url ??
      candidate.pay_url ??
      `https://www.qvapay.com/pay/${candidate.transaction_uuid}`;
    if (typeof payUrl !== 'string') {
      throw new QvaPayError(
        'invalid_response',
        'Respuesta de QvaPay no válida.',
      );
    }
    return {
      transactionUuid: candidate.transaction_uuid,
      payUrl,
      ...(candidate.status === 'paid' || candidate.status === 'pending'
        ? { status: candidate.status }
        : {}),
    };
  }

  async getTransaction(transactionUuid: string): Promise<QvaPayTransaction> {
    const json = await this.post(
      `transactions/${encodeURIComponent(transactionUuid)}`,
      undefined,
      'get_transaction',
    );
    const wrapper = json as { transaction?: unknown };
    const candidate = (wrapper.transaction ?? json) as {
      uuid?: unknown;
      remote_id?: unknown;
      amount?: unknown;
      status?: unknown;
    };
    const status = candidate.status;
    const amount = candidate.amount;
    if (
      typeof candidate.uuid !== 'string' ||
      typeof candidate.remote_id !== 'string' ||
      (typeof amount !== 'string' && typeof amount !== 'number') ||
      typeof status !== 'string' ||
      !VALID_STATUSES.includes(status as (typeof VALID_STATUSES)[number])
    ) {
      throw new QvaPayError(
        'invalid_response',
        'Respuesta de QvaPay no válida.',
      );
    }
    return {
      uuid: candidate.uuid,
      remoteId: candidate.remote_id,
      amount: String(amount),
      status: status as QvaPayTransaction['status'],
    };
  }

  private async post(
    path: string,
    body: Record<string, unknown> | undefined,
    operation: 'create_invoice' | 'get_transaction',
  ): Promise<unknown> {
    const settings = this.config.value.qvapay;
    const startedAt = Date.now();
    try {
      const response = await fetch(
        `${settings.apiBaseUrl.replace(/\/+$/, '')}/v2/${path}`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'app-id': settings.appId ?? '',
            'app-secret': settings.appSecret ?? '',
          },
          body: body ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(settings.timeoutMs),
        },
      );

      if (!response.ok) {
        const retryAfter = response.headers.get('retry-after');
        const parsed = retryAfter ? Number(retryAfter) : undefined;
        throw new QvaPayError(
          'http',
          `QvaPay respondió ${response.status}.`,
          response.status,
          parsed !== undefined && Number.isFinite(parsed) ? parsed : undefined,
        );
      }

      this.logger.event('debug', `qvapay.${operation}.success`, {
        outcome: 'success',
        durationMs: Date.now() - startedAt,
      });
      const text = await response.text();
      try {
        return JSON.parse(text) as unknown;
      } catch {
        this.logger.event('warn', `qvapay.${operation}.response`, {
          httpStatus: response.status,
          contentType: response.headers.get('content-type'),
          prefix: text.slice(0, 120),
        });
        throw new QvaPayError(
          'invalid_response',
          'Respuesta de QvaPay no válida.',
        );
      }
    } catch (error) {
      if (error instanceof QvaPayError) {
        this.logger.event('warn', `qvapay.${operation}.failure`, {
          outcome: 'failure',
          errorCode: error.kind,
          httpStatus: error.httpStatus,
          durationMs: Date.now() - startedAt,
        });
        throw error;
      }
      const timeout =
        error instanceof Error &&
        (error.name === 'AbortError' || error.name === 'TimeoutError');
      const wrapped = new QvaPayError(
        timeout ? 'timeout' : 'invalid_response',
        timeout
          ? 'QvaPay no respondió a tiempo.'
          : 'No se pudo contactar con QvaPay.',
      );
      this.logger.event('warn', `qvapay.${operation}.failure`, {
        outcome: 'failure',
        errorCode: wrapped.kind,
        durationMs: Date.now() - startedAt,
      });
      throw wrapped;
    }
  }
}
