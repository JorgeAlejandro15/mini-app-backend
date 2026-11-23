import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as ConfigNS from '../../common/config/app-config.service';
import * as ClockNS from '../../common/clock/clock';
import { AppError } from '../../common/errors/app-error';
import { GrantSpec } from '../products/product.types';
import { PaymentOrder } from './payment-order';
import {
  GrantType,
  PermissionGrant,
  PermissionPayload,
} from './permission.types';

const GRANT_TYPES: GrantType[] = [
  'calculator:session',
  'quotes',
  'catalog:publish',
];

@Injectable()
export class PermissionService {
  constructor(
    private readonly config: ConfigNS.AppConfigService,
    private readonly jwt: JwtService,
    private readonly clock: ClockNS.Clock,
  ) {}

  issue(
    order: PaymentOrder,
    paidAt: Date,
  ): { token: string; grants: PermissionGrant[] } {
    const grants = order.grants.map((grant) => this.buildGrant(grant, paidAt));
    const iat = Math.floor(this.clock.now().getTime() / 1000);
    const exp = Math.max(
      ...grants.map((grant) => Math.floor(Date.parse(grant.expiresAt) / 1000)),
    );
    const { issuer, audience } = this.config.value.permission;
    const payload = {
      sub: order.orderId,
      jti: order.orderId,
      productId: order.productId,
      grants,
      iat,
      iss: issuer,
      aud: audience,
    };

    const token = this.jwt.sign(payload, {
      algorithm: 'HS256',
      expiresIn: exp - iat,
    });
    return { token, grants };
  }

  verify(token: string): PermissionPayload {
    const { issuer, audience } = this.config.value.permission;
    let payload: PermissionPayload;
    try {
      payload = this.jwt.verify<PermissionPayload>(token, {
        algorithms: ['HS256'],
        issuer,
        audience,
      });
    } catch (error) {
      const expired =
        error instanceof Error && error.name === 'TokenExpiredError';
      throw new AppError(expired ? 'PERMISSION_EXPIRED' : 'PERMISSION_INVALID');
    }
    this.assertShape(payload);
    return payload;
  }

  requireGrant(token: string, type: GrantType): PermissionPayload {
    const payload = this.verify(token);
    const grant = payload.grants.find((candidate) => candidate.type === type);
    if (!grant) throw new AppError('PERMISSION_REQUIRED');
    if (Date.parse(grant.expiresAt) <= this.clock.now().getTime()) {
      throw new AppError('PERMISSION_EXPIRED');
    }
    return payload;
  }

  private buildGrant(grant: GrantSpec, paidAt: Date): PermissionGrant {
    return {
      type: grant.type,
      expiresAt: new Date(
        paidAt.getTime() + grant.ttlMinutes * 60_000,
      ).toISOString(),
      ...(grant.quantity !== undefined ? { quantity: grant.quantity } : {}),
      ...(grant.days !== undefined ? { days: grant.days } : {}),
      ...(grant.publishBeforeDays !== undefined
        ? { publishBeforeDays: grant.publishBeforeDays }
        : {}),
    };
  }

  private assertShape(payload: PermissionPayload): void {
    const valid =
      typeof payload?.sub === 'string' &&
      typeof payload.jti === 'string' &&
      typeof payload.productId === 'string' &&
      typeof payload.iat === 'number' &&
      typeof payload.exp === 'number' &&
      Array.isArray(payload.grants) &&
      payload.grants.length > 0 &&
      payload.grants.every(
        (grant) =>
          GRANT_TYPES.includes(grant.type) &&
          typeof grant.expiresAt === 'string' &&
          !Number.isNaN(Date.parse(grant.expiresAt)),
      );
    if (!valid) throw new AppError('PERMISSION_INVALID');
  }
}
