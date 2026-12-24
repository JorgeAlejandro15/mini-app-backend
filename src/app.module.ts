import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { ConfigSetupModule } from './common/config/config.module';
import { AppConfigService } from './common/config/app-config.service';
import { ClockModule } from './common/clock/clock.module';
import { LoggingModule } from './common/logging/logging.module';
import { ErrorsModule } from './common/errors/errors.module';
import { HealthModule } from './modules/health/health.module';
import { ProductsModule } from './modules/products/products.module';
import { RedisModule } from './infrastructure/redis/redis.module';
import { QvaPayModule } from './infrastructure/qvapay/qvapay.module';
import { StorageModule } from './infrastructure/storage/storage.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { CatalogsModule } from './modules/catalogs/catalogs.module';
import { DeliveriesModule } from './modules/deliveries/deliveries.module';

@Module({
  imports: [
    ConfigSetupModule,
    ClockModule,
    LoggingModule,
    ErrorsModule,
    RedisModule,
    QvaPayModule,
    StorageModule,
    PaymentsModule,
    CatalogsModule,
    DeliveriesModule,
    ThrottlerModule.forRootAsync({
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => {
        const http = config.value.http;
        return {
          throttlers: [
            {
              name: 'default',
              ttl: http.throttleTtlSeconds * 1000,
              limit: http.throttleLimit,
            },
            {
              name: 'create',
              ttl: http.throttleTtlSeconds * 1000,
              limit: http.throttleCreateLimit,
            },
            {
              name: 'verify',
              ttl: http.throttleTtlSeconds * 1000,
              limit: http.throttleVerifyLimit,
            },
            {
              name: 'publish',
              ttl: http.throttleTtlSeconds * 1000,
              limit: http.throttlePublishLimit,
            },
            {
              name: 'delivery',
              ttl: http.throttleTtlSeconds * 1000,
              limit: http.throttleDeliveryLimit,
            },
            {
              name: 'health',
              ttl: http.throttleTtlSeconds * 1000,
              limit: http.throttleHealthLimit,
            },
          ],
        };
      },
    }),
    HealthModule,
    ProductsModule,
  ],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
