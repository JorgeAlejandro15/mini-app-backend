import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import * as SignaturesNS from './webhook-signature.service';

type WebhookRequest = FastifyRequest & { rawBody?: Buffer };

@Injectable()
export class WebhookSignatureGuard implements CanActivate {
  constructor(
    private readonly signatures: SignaturesNS.WebhookSignatureService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<WebhookRequest>();
    const signature = request.headers['x-qvapay-signature'];
    const timestamp = request.headers['x-qvapay-timestamp'];
    this.signatures.verify(
      request.rawBody ?? Buffer.alloc(0),
      typeof signature === 'string' ? signature : undefined,
      typeof timestamp === 'string' ? timestamp : undefined,
    );
    return true;
  }
}
