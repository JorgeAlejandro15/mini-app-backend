import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error';
import { PermissionPayload } from '../payments/permission.types';
import { PermissionService } from '../payments/permission.service';

interface PermissionRequest {
  headers: { authorization?: string };
  permission?: PermissionPayload;
}

@Injectable()
export class CatalogPermissionGuard implements CanActivate {
  constructor(private readonly permissions: PermissionService) {}

  canActivate(context: ExecutionContext): Promise<boolean> {
    return Promise.resolve().then(() => {
      const request = context.switchToHttp().getRequest<PermissionRequest>();
      const header = request.headers.authorization;
      if (typeof header !== 'string') {
        throw new AppError('PERMISSION_REQUIRED');
      }
      const parts = header.split(' ');
      if (
        parts.length !== 2 ||
        parts[0].toLowerCase() !== 'bearer' ||
        parts[1].length === 0
      ) {
        throw new AppError('PERMISSION_REQUIRED');
      }
      request.permission = this.permissions.requireGrant(
        parts[1],
        'catalog:publish',
      );
      return true;
    });
  }
}
