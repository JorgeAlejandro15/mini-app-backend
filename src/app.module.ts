import { Module } from '@nestjs/common';
import { ConfigSetupModule } from './common/config/config.module';
import { AppController } from './app.controller';
import { AppService } from './app.service';

@Module({
  imports: [ConfigSetupModule],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
