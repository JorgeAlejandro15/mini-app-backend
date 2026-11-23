import { Global, Injectable, Module } from '@nestjs/common';
import { AppConfigService } from '../../common/config/app-config.service';
import { AppError } from '../../common/errors/app-error';
import { AppLogger } from '../../common/logging/app-logger.service';
import { HttpQvaPayClient } from './http-qvapay-client';
import { QVAPAY_CLIENT } from './qvapay-client.port';
import type { QvaPayClient } from './qvapay-client.port';
import { CreatedInvoice, QvaPayTransaction } from './qvapay.types';

@Injectable()
class UnconfiguredQvaPayClient implements QvaPayClient {
  createInvoice(): Promise<CreatedInvoice> {
    throw new AppError('PAYMENTS_NOT_CONFIGURED');
  }

  getTransaction(): Promise<QvaPayTransaction> {
    throw new AppError('PAYMENTS_NOT_CONFIGURED');
  }
}

@Global()
@Module({
  providers: [
    {
      provide: QVAPAY_CLIENT,
      inject: [AppConfigService, AppLogger],
      useFactory: (
        config: AppConfigService,
        logger: AppLogger,
      ): QvaPayClient => {
        const configured = config.value.qvapay.configured;
        logger.event('info', 'qvapay.driver', { configured });
        return configured
          ? new HttpQvaPayClient(config, logger)
          : new UnconfiguredQvaPayClient();
      },
    },
  ],
  exports: [QVAPAY_CLIENT],
})
export class QvaPayModule {}
