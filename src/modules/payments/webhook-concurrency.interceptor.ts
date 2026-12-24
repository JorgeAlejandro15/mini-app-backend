import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { finalize, Observable, throwError } from 'rxjs';
import { AppError } from '../../common/errors/app-error';
import { WebhookAbuseService } from './webhook-abuse.service';

@Injectable()
export class WebhookConcurrencyInterceptor implements NestInterceptor {
  constructor(private readonly abuse: WebhookAbuseService) {}

  intercept(
    _context: ExecutionContext,
    next: CallHandler,
  ): Observable<unknown> {
    if (!this.abuse.tryAcquireSlot()) {
      return throwError(
        () => new AppError('SERVICE_UNAVAILABLE', { retryAfterSeconds: 5 }),
      );
    }

    let released = false;
    const release = (): void => {
      if (released) return;
      released = true;
      this.abuse.releaseSlot();
    };

    try {
      return next.handle().pipe(finalize(release));
    } catch (error) {
      release();
      throw error;
    }
  }
}
