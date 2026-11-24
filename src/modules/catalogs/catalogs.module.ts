import { Module } from '@nestjs/common';
import { ClockModule } from '../../common/clock/clock.module';
import { StorageModule } from '../../infrastructure/storage/storage.module';
import { PaymentsModule } from '../payments/payments.module';
import { CatalogPermissionGuard } from './catalog-permission.guard';
import { CatalogsController } from './catalogs.controller';
import { CatalogsService } from './catalogs.service';

@Module({
  imports: [PaymentsModule, StorageModule, ClockModule],
  controllers: [CatalogsController],
  providers: [CatalogsService, CatalogPermissionGuard],
  exports: [CatalogsService],
})
export class CatalogsModule {}
