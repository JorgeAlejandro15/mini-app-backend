import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AppConfigService } from '../../common/config/app-config.service';
import { PermissionService } from './permission.service';

@Module({
  imports: [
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
  providers: [PermissionService],
  exports: [PermissionService],
})
export class PaymentsModule {}
