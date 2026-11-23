import { Injectable } from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';

export interface RequestContext {
  requestId: string;
  method?: string;
  route?: string;
  startedAt: number;
  errorCode?: string;
}

@Injectable()
export class RequestContextService {
  private readonly storage = new AsyncLocalStorage<RequestContext>();

  get(): RequestContext | undefined {
    return this.storage.getStore();
  }

  run<T>(context: RequestContext, fn: () => T): T {
    return this.storage.run(context, fn);
  }

  setErrorCode(code: string): void {
    const context = this.get();
    if (context) context.errorCode = code;
  }
}
