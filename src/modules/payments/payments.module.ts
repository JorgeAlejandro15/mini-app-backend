import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AppConfigService } from '../../common/config/app-config.service';
import { ProductsModule } from '../products/products.module';
import { PaymentsController } from './payments.controller';
import { PaymentStore } from './payment.store';
import { PaymentsService } from './payments.service';
import { PermissionService } from './permission.service';
import { WebhookAbuseService } from './webhook-abuse.service';
import { WebhookConcurrencyInterceptor } from './webhook-concurrency.interceptor';
import { WebhookSignatureGuard } from './webhook-signature.guard';
import { WebhookSignatureService } from './webhook-signature.service';

@Module({
  imports: [
    ProductsModule,
    JwtModule.registerAsync({
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => ({
        secret: config.value.permission.secret,
        signOptions: {
          algorithm: 'HS256' as const,
        },
      }),
    }),
  ],
  controllers: [PaymentsController],
  providers: [
    PaymentStore,
    PermissionService,
    PaymentsService,
    WebhookSignatureService,
    WebhookSignatureGuard,
    WebhookAbuseService,
    WebhookConcurrencyInterceptor,
  ],
  exports: [
    PaymentStore,
    PermissionService,
    PaymentsService,
    WebhookSignatureService,
    WebhookSignatureGuard,
    WebhookAbuseService,
    WebhookConcurrencyInterceptor,
  ],
})
export class PaymentsModule {}
