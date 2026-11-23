import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppConfig } from './app.config';

@Injectable()
export class AppConfigService {
  constructor(private readonly config: ConfigService) {}

  get value(): AppConfig {
    return this.config.getOrThrow<AppConfig>('app');
  }
}
