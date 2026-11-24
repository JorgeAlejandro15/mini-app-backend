import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { PermissionPayload } from '../payments/permission.types';

export const CurrentPermission = createParamDecorator(
  (_data: unknown, context: ExecutionContext): PermissionPayload =>
    context.switchToHttp().getRequest<{ permission: PermissionPayload }>()
      .permission,
);
