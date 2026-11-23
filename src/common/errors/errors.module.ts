import { Global, Module } from '@nestjs/common';
import { AllExceptionsFilter } from './all-exceptions.filter';
import { ErrorResponseFactory } from './error-response.factory';

@Global()
@Module({
  providers: [ErrorResponseFactory, AllExceptionsFilter],
  exports: [ErrorResponseFactory, AllExceptionsFilter],
})
export class ErrorsModule {}
