import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AppConfigService } from '../../common/config/app-config.service';
import { ProductsModule } from '../products/products.module';
import { PaymentStore } from './payment.store';
import { PaymentsService } from './payments.service';
import { PermissionService } from './permission.service';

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
  providers: [PaymentStore, PermissionService, PaymentsService],
  exports: [PaymentStore, PermissionService, PaymentsService],
})
export class PaymentsModule {}
