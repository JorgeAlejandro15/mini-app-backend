import { Global, Module } from '@nestjs/common';
import { AppLogger } from './app-logger.service';
import { LOG_WRITER, stdoutLogWriter } from './log-writer';
import { RequestContextService } from './request-context.service';

@Global()
@Module({
  providers: [
    RequestContextService,
    AppLogger,
    { provide: LOG_WRITER, useValue: stdoutLogWriter },
  ],
  exports: [RequestContextService, AppLogger, LOG_WRITER],
})
export class LoggingModule {}
